<script lang="ts">
  import { onMount, tick } from "svelte";
  import { slide } from "svelte/transition";
  import { supabase, getSignedInUser } from "$lib/services/supabase";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import {
    fetchMonth,
    mergeMonth,
    readMonth,
    type MonthRow,
  } from "$lib/services/monthData";
  import { listPendingTransactions } from "$lib/services/sync";
  import { readPageCache, writePageCache } from "$lib/stores/pageCache";
  import { toast } from "$lib/stores/toast";
  import BigFigure from "$lib/components/BigFigure.svelte";
  import { displayFontReady, fitStyle, shapeFor } from "$lib/utils/elasticType";
  import { localMonthString } from "$lib/utils/localDate";

  type Category = { id: string; name: string; archived?: boolean };
  type Budget = {
    category_id: string;
    monthly_limit: number;
    alert_threshold: number;
    categories: { name: string } | null;
  };
  type Stored = { categories: Category[]; budgets: Budget[] };

  // Limits have no history, so the page is always about this month
  const now = new Date();
  const month = localMonthString(now);
  const today = now.getDate();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = lastDay - today + 1;
  const monthName = now.toLocaleDateString("en-US", { month: "long" });
  const MAX_DIGITS = 9;
  const SEND_TIMEOUT_MS = 15000;

  let user: { id: string } | null = null;
  let categories: Category[] = [];
  /** What the page shows */
  let budgets: Budget[] = [];
  /** What the server has */
  let saved: Budget[] = [];
  let rows: MonthRow[] = [];
  // False until the server or this device gave an answer, so the page never says
  // that there are no limits when it could not load them
  let loaded = false;
  let monthKnown = false;
  let loading = true;
  // Nothing before this device was read: it takes a moment, "Loading" would only flash
  let deviceRead = false;
  let offline = false;
  // Changes made on this page, and whether one is on its way to the server
  let edits = 0;
  let sending = false;

  // The budget being changed. It shows on the page while a finger moves it.
  let open = "";
  let draft = { limit: 0, alert: 80 };
  let scale = { max: 0, step: 1 };
  let dragging = false;

  let heading: HTMLElement;
  let width = 0;
  let height = 0;
  let fontReady = false;

  const digits = (amount: number) =>
    new Intl.NumberFormat("id-ID").format(Math.round(amount));

  $: expenses = rows.filter((row) => row.type === "expense");
  $: spentIn = totals(expenses);
  function totals(expenses: MonthRow[]) {
    const sums: Record<string, number | undefined> = {};
    for (const { category_id, amount } of expenses)
      if (category_id)
        sums[category_id] = (sums[category_id] ?? 0) + Number(amount);
    return sums;
  }

  // Most spent first. Changing a limit does not move a row.
  $: list = budgets
    .map((budget) => {
      const id = budget.category_id;
      const limit = (open === id && draft.limit) || budget.monthly_limit;
      const alert = (open === id && draft.alert) || budget.alert_threshold;
      const spent = spentIn[id] ?? 0;
      const used = limit > 0 ? (spent / limit) * 100 : 100;
      const over = spent > limit;
      return {
        id,
        name: budget.categories?.name ?? "No category",
        limit,
        spent,
        used,
        over,
        near: !over && used >= alert,
      };
    })
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));

  $: left = list.reduce((sum, b) => sum + b.limit - b.spent, 0);
  $: view = !loaded
    ? { caption: "", amount: null, note: "" }
    : list.length === 0
      ? {
          caption: `Spent in ${monthName}, in Rp`,
          amount: expenses.reduce((sum, row) => sum + Number(row.amount), 0),
          note: "No category has a limit yet",
        }
      : {
          caption: `${left < 0 ? "Over" : "Left in"} all budgets, in Rp`,
          amount: Math.abs(left),
          note:
            left <= 0
              ? "Every rupiah of the limits is spent"
              : daysLeft === 1
                ? `Rp ${digits(left)} for the last day of ${monthName}`
                : `Rp ${digits(left / daysLeft)} a day for the next ${daysLeft} days`,
        };

  $: unlimited = categories
    .filter((c) => !c.archived && !budgets.some((b) => b.category_id === c.id))
    .map((c) => ({ ...c, spent: spentIn[c.id] ?? 0 }))
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));

  $: words =
    fontReady && width && height
      ? setWords(
          list.map((b) => b.name),
          width,
          height,
        )
      : {};
  function setWords(names: string[], width: number, height: number) {
    if (names.length === 0) return {};
    // Every letter in one layout pass, not one pass per name
    shapeFor(names.join("").toUpperCase(), 800, width, height);
    return Object.fromEntries(
      names.map((name) => [
        name,
        fitStyle(name.toUpperCase(), 800, width, height, Infinity),
      ]),
    );
  }

  onMount(() => {
    let disposed = false;
    const online = () => {
      offline = false;
      void load();
    };
    const goneOffline = () => (offline = true);
    const refresh = () => void load();
    const queueChanged = () => void showStoredMonth();

    async function initialize() {
      offline = !navigator.onLine;
      const signedIn = await getSignedInUser();
      if (disposed) return;
      user = signedIn;
      if (!user) {
        goto(resolve("/auth/login"));
        return;
      }

      const [stored] = await Promise.all([
        readPageCache<Stored>(user.id, "budgets"),
        showStoredMonth(),
      ]);
      if (disposed) return;
      if (stored) {
        categories = stored.categories;
        saved = budgets = stored.budgets;
        loaded = monthKnown;
      }
      deviceRead = true;
      await load();
      loading = false;
    }

    void displayFontReady().then(() => (fontReady = true));
    window.addEventListener("online", online);
    window.addEventListener("offline", goneOffline);
    window.addEventListener("transactionUpdated", refresh);
    window.addEventListener("syncStatusChanged", queueChanged);
    void initialize();
    return () => {
      disposed = true;
      window.removeEventListener("online", online);
      window.removeEventListener("offline", goneOffline);
      window.removeEventListener("transactionUpdated", refresh);
      window.removeEventListener("syncStatusChanged", queueChanged);
    };
  });

  // Same rows as on Month: the server's, with what is not synced yet on top
  async function showMonth(serverRows: MonthRow[] | null | undefined) {
    if (!user || !serverRows) return;
    const queue = await listPendingTransactions();
    rows = mergeMonth(month, user.id, serverRows, queue, []);
    monthKnown = true;
  }

  async function showStoredMonth() {
    if (user) await showMonth(await readMonth(user.id, month));
  }

  async function load() {
    if (!user || !navigator.onLine) return;
    const editsBefore = edits;
    const [categoryAnswer, budgetAnswer, monthRows] = await Promise.all([
      supabase
        .from("categories")
        .select("id, name, archived")
        .eq("user_id", user.id)
        .eq("type", "expense")
        .order("name"),
      supabase
        .from("budgets")
        .select("category_id, monthly_limit, alert_threshold, categories(name)")
        .eq("user_id", user.id),
      fetchMonth(user.id, month),
    ]);
    await showMonth(monthRows);
    if (!categoryAnswer.data || !budgetAnswer.data) return;
    categories = categoryAnswer.data;
    // An answer from before a change does not undo it
    if (edits === editsBefore && !sending) {
      saved = budgets = budgetAnswer.data as unknown as Budget[];
    }
    loaded = monthKnown;
    store();
  }

  function store() {
    if (user)
      writePageCache<Stored>(user.id, "budgets", {
        categories,
        budgets: saved,
      });
  }

  function change(next: Budget[]) {
    budgets = next;
    edits++;
    void send();
  }

  /** The first difference between the page and the server */
  function difference() {
    const gone = saved.find(
      (s) => !budgets.some((b) => b.category_id === s.category_id),
    );
    if (gone) return { budget: gone, remove: true };
    const changed = budgets.find((b) => {
      const s = saved.find((s) => s.category_id === b.category_id);
      return (
        s?.monthly_limit !== b.monthly_limit ||
        s.alert_threshold !== b.alert_threshold
      );
    });
    return changed && { budget: changed, remove: false };
  }

  // One request at a time, always with the latest values, so an older one never
  // lands last
  async function send() {
    if (sending || !user) return;
    sending = true;
    for (let next = difference(); next; next = difference()) {
      const { budget, remove } = next;
      const { category_id, monthly_limit, alert_threshold } = budget;
      const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
      const { error } = remove
        ? await supabase
            .from("budgets")
            .delete()
            .eq("user_id", user.id)
            .eq("category_id", category_id)
            .abortSignal(signal)
        : await supabase
            .from("budgets")
            .upsert(
              {
                user_id: user.id,
                category_id,
                monthly_limit,
                alert_threshold,
              },
              { onConflict: "user_id,category_id" },
            )
            .abortSignal(signal);
      if (error) {
        budgets = saved;
        if (budgets.some((b) => b.category_id === open)) edit(open);
        else open = "";
        toast.error(`Failed to ${remove ? "remove" : "save"} the limit`);
        break;
      }
      const others = saved.filter((s) => s.category_id !== category_id);
      saved = remove ? others : [...others, budget];
    }
    sending = false;
    store();
  }

  // Room to go up to twice the limit, or twice what is spent
  function scaleFor(limit: number, spent: number) {
    const top = Math.max(limit, spent, 100_000) * 2;
    const step =
      top <= 1_000_000 ? 10_000 : top <= 10_000_000 ? 50_000 : 500_000;
    return { max: Math.ceil(top / step) * step, step };
  }

  function edit(id: string) {
    const budget = budgets.find((b) => b.category_id === id);
    if (!budget) return;
    draft = { limit: budget.monthly_limit, alert: budget.alert_threshold };
    scale = scaleFor(draft.limit, spentIn[id] ?? 0);
    open = id;
  }

  type FieldEvent = Event & { currentTarget: HTMLInputElement };

  function drag(e: FieldEvent) {
    dragging = true;
    draft.limit = Number(e.currentTarget.value);
  }

  // Sets the dots while typing and keeps the cursor before the same digit
  function typeLimit(e: FieldEvent) {
    const field = e.currentTarget;
    let after = field.value
      .slice(field.selectionEnd ?? field.value.length)
      .replace(/\D/g, "").length;
    draft.limit = Number(field.value.replace(/\D/g, "").slice(0, MAX_DIGITS));
    const text = draft.limit ? digits(draft.limit) : "";
    let at = text.length;
    while (after > 0 && at > 0) if (/\d/.test(text[--at])) after--;
    field.value = text;
    field.setSelectionRange(at, at);
  }

  function typeAlert(e: FieldEvent) {
    const field = e.currentTarget;
    draft.alert = Math.min(100, Number(field.value.replace(/\D/g, "")));
    field.value = draft.alert ? String(draft.alert) : "";
  }

  function commit(rescale = false) {
    dragging = false;
    const budget = budgets.find((b) => b.category_id === open);
    if (!budget) return;
    // An emptied field goes back to what it was
    draft = {
      limit: draft.limit || budget.monthly_limit,
      alert: draft.alert || budget.alert_threshold,
    };
    if (rescale) scale = scaleFor(draft.limit, spentIn[open] ?? 0);
    change(
      budgets.map((b) =>
        b === budget
          ? { ...b, monthly_limit: draft.limit, alert_threshold: draft.alert }
          : b,
      ),
    );
  }

  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The tab bar can lie over a row that opens, and a row that closes above moves it
  function showWhole(editor: HTMLElement) {
    editor.parentElement?.scrollIntoView({
      block: "nearest",
      behavior: calm() ? "auto" : "smooth",
    });
  }

  // Starts at one and a half times what is spent, and opens to be changed
  async function setLimit(category: Category) {
    const spent = spentIn[category.id] ?? 0;
    change([
      ...budgets,
      {
        category_id: category.id,
        monthly_limit: Math.max(
          200_000,
          Math.ceil((spent * 1.5) / 50_000) * 50_000,
        ),
        alert_threshold: 80,
        categories: { name: category.name },
      },
    ]);
    edit(category.id);
    await tick();
    const row = document.getElementById(`budget-${category.id}`);
    row?.scrollIntoView({
      block: "center",
      behavior: calm() ? "auto" : "smooth",
    });
    row?.focus({ preventScroll: true });
  }

  async function removeLimit(id: string, name: string) {
    const removed = budgets.find((b) => b.category_id === id);
    if (!removed) return;
    open = "";
    change(budgets.filter((b) => b !== removed));
    toast.info(`${name} limit removed`, undefined, {
      label: "Undo",
      callback: () =>
        change([...budgets.filter((b) => b.category_id !== id), removed]),
    });
    await tick();
    heading.focus({ preventScroll: true });
  }
</script>

<svelte:head>
  <title>Budgets - CZmoneY</title>
</svelte:head>

<div
  class="mx-auto max-w-[1040px] wide:grid wide:grid-cols-[7fr_5fr] wide:gap-x-16"
>
  <section class="min-w-0" aria-labelledby="h-budgets">
    <div class="flex min-h-11 items-center justify-between gap-4">
      <h1 id="h-budgets" bind:this={heading} tabindex="-1">Budgets</h1>
      <p class="text-[15px] text-ink-2">{monthName} {now.getFullYear()}</p>
    </div>

    {#if !loaded && !loading}
      <p class="max-w-prose py-10 text-ink-2">
        Couldn't load your budgets. Check your connection.
      </p>
    {:else if deviceRead}
      <p class="caption">{view.caption}</p>
      <BigFigure
        class="mt-1 mb-2 h-[clamp(72px,12.3dvh,104px)] md:h-36"
        value={view.amount === null ? "" : digits(view.amount)}
        spoken={view.amount === null ? "Loading" : `Rp ${digits(view.amount)}`}
        instant={dragging}
      />
      <p class="caption">{view.note}</p>
    {/if}

    {#if loaded && list.length > 0}
      <!-- Letters past the line are what is left if the month were even -->
      <div
        class="budgets"
        class:dragging
        style:--today="{(today / lastDay) * 100}%"
        bind:clientWidth={width}
      >
        <p class="day" class:early={today * 2 < lastDay}>
          Day {today} of {lastDay}
        </p>
        <ul>
          {#each list as b (b.id)}
            <li>
              <button
                type="button"
                id="budget-{b.id}"
                class="budget"
                aria-expanded={open === b.id}
                aria-label="{b.name}, {Math.round(b.used)}% used, Rp {digits(
                  Math.abs(b.limit - b.spent),
                )} {b.over ? 'over' : 'left of'} Rp {digits(b.limit)}{b.near
                  ? ', past your alert'
                  : ''}"
                on:click={() => (open === b.id ? (open = "") : edit(b.id))}
              >
                <span class="word" bind:clientHeight={height}>
                  <b style={words[b.name]}>{b.name.toUpperCase()}</b>
                  <span
                    class="fill"
                    class:over={b.over}
                    style:--used="{Math.min(100, b.used)}%"
                    ><b style={words[b.name]}>{b.name.toUpperCase()}</b></span
                  >
                  <i></i>
                </span>
                <span class="line">
                  <span class="left" class:over={b.over} class:near={b.near}>
                    {#if b.over}
                      Over by {digits(b.spent - b.limit)}
                    {:else}
                      {digits(b.limit - b.spent)} left
                    {/if}
                  </span>
                  <span>{Math.round(b.used)}% of {digits(b.limit)}</span>
                </span>
              </button>

              {#if open === b.id}
                <div
                  class="editor"
                  transition:slide={{ duration: calm() ? 0 : 200 }}
                  on:introend={(e) => showWhole(e.currentTarget)}
                >
                  <input
                    type="range"
                    min={scale.step}
                    max={scale.max}
                    step={scale.step}
                    value={draft.limit}
                    disabled={offline}
                    aria-label="Monthly limit for {b.name}"
                    aria-valuetext="Rp {digits(draft.limit)}"
                    on:input={drag}
                    on:change={() => commit()}
                  />
                  <div class="fields">
                    <label class="min-w-0 flex-1"
                      >Monthly limit<input
                        id="budget-limit"
                        type="text"
                        inputmode="numeric"
                        autocomplete="off"
                        value={draft.limit ? digits(draft.limit) : ""}
                        disabled={offline}
                        on:input={typeLimit}
                        on:change={() => commit(true)}
                      /></label
                    >
                    <label class="w-[72px] flex-none"
                      >Alert at %<input
                        id="budget-alert"
                        type="text"
                        inputmode="numeric"
                        autocomplete="off"
                        maxlength="3"
                        value={draft.alert || ""}
                        disabled={offline}
                        on:input={typeAlert}
                        on:change={() => commit()}
                      /></label
                    >
                    <button
                      type="button"
                      class="action"
                      disabled={offline}
                      aria-label="Remove the limit for {b.name}"
                      on:click={() => removeLimit(b.id, b.name)}>Remove</button
                    >
                  </div>
                  {#if offline}
                    <p class="pt-3 text-sm text-ink-2">
                      Changing a limit needs a connection.
                    </p>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
        <p class="pt-2 text-sm text-ink-2">
          Open a budget to change its limit.
        </p>
      </div>
    {/if}
  </section>

  {#if loaded && unlimited.length > 0}
    <section class="min-w-0 pt-12 wide:pt-0" aria-labelledby="h-unlimited">
      <h2
        id="h-unlimited"
        class="flex min-h-11 items-center text-xl font-semibold"
      >
        No limit yet
      </h2>
      {#if offline}
        <p class="pb-2 text-sm text-ink-2">
          Setting a limit needs a connection.
        </p>
      {/if}
      <ul>
        {#each unlimited as category (category.id)}
          <li class="flex min-h-15 items-center justify-between gap-4">
            <p class="min-w-0">
              <span class="block truncate">{category.name}</span>
              <span class="block text-sm text-ink-2"
                >{category.spent > 0
                  ? `Rp ${digits(category.spent)} spent`
                  : "Nothing spent"}</span
              >
            </p>
            <button
              type="button"
              class="action"
              disabled={offline}
              aria-label="Set a limit for {category.name}"
              on:click={() => setLimit(category)}>Set a limit</button
            >
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  h1 {
    outline: none;
    font-size: 20px;
    font-weight: 600;
    line-height: 1.2;
  }

  .caption {
    min-height: 24px;
    color: var(--color-ink-2);
    font-size: 15px;
  }

  .budgets {
    padding-top: 12px;
  }

  .day {
    width: max-content;
    margin-left: var(--today);
    padding: 0 0 4px 0;
    font-size: 14px;
    transform: translateX(-100%);
  }

  .day.early {
    transform: none;
  }

  .budgets li {
    scroll-margin: 24px 0 calc(84px + env(safe-area-inset-bottom, 0px));
  }

  .budget {
    display: block;
    width: 100%;
    padding: 8px 0 12px;
    text-align: left;
  }

  /* The name as wide as the page, filled up to the share that is spent */
  .word {
    position: relative;
    display: block;
    height: 56px;
    color: var(--color-spent);
  }

  .word b {
    position: absolute;
    top: 0;
    left: 0;
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
  }

  .word b:not([style]) {
    visibility: hidden;
  }

  .fill {
    position: absolute;
    inset: 0;
    clip-path: inset(-20% calc(100% - var(--used)) -20% 0);
    color: var(--color-primary);
    transition: clip-path 0.3s cubic-bezier(0.2, 0.9, 0.2, 1);
    animation: fill 0.7s cubic-bezier(0.16, 1, 0.3, 1) backwards;
  }

  .dragging .fill {
    transition: none;
  }

  .fill.over {
    color: var(--color-serious);
  }

  @keyframes fill {
    from {
      clip-path: inset(-20% 100% -20% 0);
    }
  }

  /* Today, on every word */
  .word i {
    position: absolute;
    top: -8px;
    bottom: -4px;
    left: var(--today);
    width: 2px;
    margin-left: -2px;
    background: var(--color-foreground);
    box-shadow: 0 0 0 2px var(--color-background);
  }

  .line {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding-top: 8px;
    color: var(--color-ink-2);
    font-size: 15px;
    white-space: nowrap;
  }

  .left {
    color: var(--color-foreground);
  }

  /* A shape next to the color: a triangle over the limit, a dot past the alert */
  .left.over::before,
  .left.near::before {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 7px;
    background: currentColor;
    content: "";
  }

  .left.over {
    color: var(--color-serious);
  }

  .left.over::before {
    clip-path: polygon(50% 4%, 100% 96%, 0 96%);
  }

  .left.near {
    color: var(--color-warning);
  }

  .left.near::before {
    border-radius: 50%;
  }

  .editor {
    padding-bottom: 20px;
  }

  input[type="range"] {
    display: block;
    width: 100%;
    height: 48px;
    appearance: none;
    background: linear-gradient(var(--color-ink-3), var(--color-ink-3)) center /
      100% 2px no-repeat;
    cursor: pointer;
  }

  input[type="range"]::-webkit-slider-thumb {
    width: 14px;
    height: 36px;
    appearance: none;
    background: var(--color-foreground);
  }

  input[type="range"]::-moz-range-thumb {
    width: 14px;
    height: 36px;
    border: 0;
    border-radius: 0;
    background: var(--color-foreground);
  }

  .fields {
    display: flex;
    align-items: flex-end;
    gap: 16px;
  }

  label {
    color: var(--color-ink-2);
    font-size: 14px;
    white-space: nowrap;
  }

  .fields input {
    display: block;
    width: 100%;
    height: 44px;
    border-bottom: 1px solid var(--color-rule-strong);
    border-radius: 0;
    background: var(--color-background);
    color: var(--color-foreground);
    font-size: 16px;
  }

  .action {
    min-height: 44px;
    flex: none;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  input:disabled,
  .action:disabled {
    opacity: 0.4;
    cursor: default;
  }

  @media (width >= 48rem) {
    .word {
      height: 80px;
    }
  }

  /* Galaxy Fold cover (280px) */
  @media (width <= 20rem) {
    .caption,
    .line {
      font-size: 12px;
    }

    .fields {
      gap: 12px;
    }
  }
</style>
