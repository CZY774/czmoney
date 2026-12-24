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
  import {
    fetchBudgets,
    type Budget,
    type BudgetCategory,
    type Budgets,
  } from "$lib/services/pageData";
  import { listPendingTransactions } from "$lib/services/sync";
  import { readPageCache, writePageCache } from "$lib/stores/pageCache";
  import { toast } from "$lib/stores/toast";
  import BigFigure from "$lib/components/BigFigure.svelte";
  import PageFrame from "$lib/components/PageFrame.svelte";
  import { digits, typedAmount } from "$lib/utils/amount";
  import { displayFontReady, fitStyle, shapeFor } from "$lib/utils/elasticType";
  import { localMonthString } from "$lib/utils/localDate";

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
  let categories: BudgetCategory[] = [];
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

  // From 1024px the budget being changed stands beside the names, and the
  // figure is about the one under the mouse
  let innerWidth = 0;
  let pointed = "";
  let quiet = false;
  $: wide = innerWidth >= 1024;

  let heading: HTMLElement;
  let width = 0;
  let height = 0;
  let room = 0;

  // From 1024px the names share the height. Two columns before they get flat.
  const LOWEST = 76;
  const GAP = 32;
  $: two = wide && room > 0 && room / list.length < LOWEST;
  $: column = two ? (width - GAP) / 2 : width;
  let fontReady = false;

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

  $: opened = list.find((b) => b.id === open);
  $: seen = wide ? (list.find((b) => b.id === pointed) ?? opened) : undefined;
  $: view = !loaded
    ? { caption: "", amount: null, note: "" }
    : list.length === 0
      ? {
          caption: `Spent in ${monthName}, in Rp`,
          amount: expenses.reduce((sum, row) => sum + Number(row.amount), 0),
          note: "No category has a limit yet",
        }
      : seen
        ? describe(seen.limit - seen.spent, seen)
        : describe(list.reduce((sum, b) => sum + b.limit - b.spent, 0));

  /** What is left in all budgets, or in one of them */
  function describe(left: number, one?: (typeof list)[number]) {
    const over = left < 0;
    const caption = one
      ? `${over ? "Over on" : "Left for"} ${one.name}, in Rp`
      : `${over ? "Over" : "Left in"} all budgets, in Rp`;
    let note = `Rp ${digits(left / daysLeft)} a day for the next ${daysLeft} days`;
    if (one && over)
      note = `Rp ${digits(one.spent)} spent of Rp ${digits(one.limit)}`;
    else if (left <= 0)
      note = `Every rupiah of the ${one ? "limit" : "limits"} is spent`;
    else if (daysLeft === 1)
      note = `Rp ${digits(left)} for the last day of ${monthName}`;
    return { caption, amount: Math.abs(left), note };
  }

  async function pointAt(id: string) {
    if (id === pointed || (id && !wide)) return;
    pointed = id;
    // The figure changes at once, then rolls again for a change of a limit
    quiet = true;
    await tick();
    quiet = pointed !== "";
  }

  $: unlimited = categories
    .filter((c) => !c.archived && !budgets.some((b) => b.category_id === c.id))
    .map((c) => ({ ...c, spent: spentIn[c.id] ?? 0 }))
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));

  $: words =
    fontReady && column > 0 && height
      ? setWords(
          list.map((b) => b.name),
          column,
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
        readPageCache<Budgets>(user.id, "budgets"),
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
    const [answer, monthRows] = await Promise.all([
      fetchBudgets(user.id),
      fetchMonth(user.id, month),
    ]);
    await showMonth(monthRows);
    if (!answer) return;
    categories = answer.categories;
    // An answer from before a change does not undo it
    if (edits === editsBefore && !sending) {
      saved = budgets = answer.budgets;
    }
    loaded = monthKnown;
    store();
  }

  function store() {
    if (user)
      writePageCache<Budgets>(user.id, "budgets", {
        categories,
        budgets: saved,
      });
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !wide || !open) return;
    const word = document.getElementById(`budget-${open}`);
    open = "";
    word?.focus({ preventScroll: true });
  }

  /** Typing goes on at the end: the figure over the field has no cursor */
  function toEnd(event: Event) {
    const field = event.currentTarget as HTMLInputElement;
    field.setSelectionRange(field.value.length, field.value.length);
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

  const dayName = (key: string) =>
    new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
    });

  type FieldEvent = Event & { currentTarget: HTMLInputElement };

  function drag(e: FieldEvent) {
    dragging = true;
    draft.limit = Number(e.currentTarget.value);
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
  async function setLimit(category: BudgetCategory) {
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

<svelte:window bind:innerWidth on:keydown={onKeydown} />

{#snippet limitField()}
  <input
    id="budget-limit"
    type="text"
    inputmode="numeric"
    autocomplete="off"
    value={draft.limit ? digits(draft.limit) : ""}
    disabled={offline}
    on:focus={(e) => wide && toEnd(e)}
    on:click={(e) => wide && toEnd(e)}
    on:input={(e) => (draft.limit = typedAmount(e.currentTarget, MAX_DIGITS))}
    on:change={() => commit(true)}
  />
{/snippet}

{#snippet editor(b: { id: string; name: string })}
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
    {#if !wide}
      <label class="min-w-0 flex-1">Monthly limit{@render limitField()}</label>
    {/if}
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
    <p class="pt-3 text-sm text-ink-2">Changing a limit needs a connection.</p>
  {/if}
{/snippet}

<PageFrame labelledby="h-budgets">
  <div
    class="flex min-h-11 items-center justify-between gap-4 wide:justify-start"
  >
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
      class="mt-1 mb-2 h-[clamp(72px,12.3dvh,104px)] md:h-36 wide:h-[clamp(104px,21.5dvh,270px)]"
      value={view.amount === null ? "" : digits(view.amount)}
      spoken={view.amount === null ? "Loading" : `Rp ${digits(view.amount)}`}
      instant={dragging || quiet}
    />
    <p class="caption">{view.note}</p>
  {/if}

  {#if loaded && list.length > 0}
    <!-- Letters past the line are what is left if the month were even -->
    <div
      class="budgets"
      class:dragging
      class:two
      style:--today="{(today / lastDay) * 100}%"
      style:--lowest="{LOWEST}px"
      style:--gap="{GAP}px"
    >
      <div class="above">
        <p class="day" class:early={today * 2 < lastDay}>
          Day {today} of {lastDay}
        </p>
      </div>
      <ul
        bind:clientWidth={width}
        bind:clientHeight={room}
        on:pointerleave={() => pointAt("")}
      >
        {#each list as b (b.id)}
          <li class:dim={seen && seen.id !== b.id}>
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
              on:pointerenter={(e) =>
                e.pointerType === "mouse" && pointAt(b.id)}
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

            {#if open === b.id && !wide}
              <div
                class="editor"
                transition:slide={{ duration: calm() ? 0 : 200 }}
                on:introend={(e) => showWhole(e.currentTarget)}
              >
                {@render editor(b)}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="pt-2 text-sm text-ink-2 wide:hidden">
        Open a budget to change its limit.
      </p>
    </div>
  {/if}

  <svelte:fragment slot="side">
    {#if wide && opened}
      <section class="pt-2" aria-labelledby="h-open">
        <div class="flex min-h-11 items-center justify-between gap-4">
          <h2 id="h-open" class="min-w-0 truncate text-xl font-semibold">
            {opened.name}
          </h2>
          <button type="button" class="action" on:click={() => (open = "")}
            >Close</button
          >
        </div>
        <label class="limit"
          >Limit each month, in Rp
          <BigFigure
            class="h-[76px]"
            value={digits(draft.limit)}
            spoken=""
            instant
          />
          {@render limitField()}
        </label>
        {@render editor(opened)}
        <h3 class="caption flex justify-between pt-8">
          Spent in {monthName} <span>{digits(opened.spent)}</span>
        </h3>
        <ul>
          {#each expenses.filter((row) => row.category_id === open) as row (row.id)}
            <li class="flex gap-4 py-2.5">
              <span class="min-w-0 flex-1 break-words"
                >{row.description || "No description"}
                <span class="pl-2 text-sm whitespace-nowrap text-ink-3"
                  >{dayName(row.txn_date)}</span
                ></span
              >
              <span class="flex-none">{digits(Number(row.amount))}</span>
            </li>
          {/each}
        </ul>
      </section>
    {:else if loaded && unlimited.length > 0}
      <section class="pt-12 wide:pt-2" aria-labelledby="h-unlimited">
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
    {#if !opened && loaded && list.length > 0}
      <p class="hidden pt-4 text-sm text-ink-2 wide:block">
        Open a budget to change its limit and see what is in it.
      </p>
    {/if}
  </svelte:fragment>
</PageFrame>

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
    justify-content: space-between;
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

  /* The names share the height of the screen */
  @media (width >= 64rem) {
    .budgets {
      display: flex;
      min-height: 0;
      flex-direction: column;
    }

    .budgets ul {
      display: grid;
      min-height: 0;
      flex: 1;
      grid-auto-rows: minmax(var(--lowest), 240px);
      overflow: hidden auto;
      scrollbar-color: var(--color-rule-strong) transparent;
      scrollbar-width: thin;
    }

    .two ul {
      grid-template-columns: 1fr 1fr;
      column-gap: var(--gap);
    }

    /* The line for today of the first column */
    .two .above {
      width: calc((100% - var(--gap)) / 2);
    }

    .budgets li {
      transition: opacity 0.15s;
    }

    .budgets li.dim {
      opacity: 0.35;
    }

    .budget {
      display: flex;
      height: 100%;
      flex-direction: column;
      padding: 4px 0 8px;
      outline-offset: -2px;
    }

    .word {
      height: auto;
      min-height: 0;
      flex: 1;
    }

    .word i {
      top: -4px;
    }
  }

  /* The field lies over the figure: it takes typing, pasting and focus */
  .limit {
    position: relative;
    display: block;
    border-bottom: 1px solid var(--color-rule-strong);
    padding-bottom: 8px;
    font-size: 15px;
  }

  .limit :global(.figure) {
    margin-top: 4px;
    color: var(--color-foreground);
  }

  .limit input {
    position: absolute;
    inset: 0;
    width: 100%;
    cursor: text;
    opacity: 0;
  }

  .limit:has(:focus-visible) {
    border-color: var(--color-ring);
    box-shadow: 0 1px var(--color-ring);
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
