<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import {
    supabase,
    getAccessToken,
    getSignedInUser,
  } from "$lib/services/supabase";
  import { realtimeManager } from "$lib/services/realtimeManager";
  import { browser } from "$app/environment";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import BigFigure from "$lib/components/BigFigure.svelte";
  import Landing from "$lib/components/Landing.svelte";
  import MonthCalendar from "$lib/components/MonthCalendar.svelte";
  import MonthList from "$lib/components/MonthList.svelte";
  import MonthPicker from "$lib/components/MonthPicker.svelte";
  import OnboardingChecklist from "$lib/components/OnboardingChecklist.svelte";
  import TransactionForm from "$lib/components/TransactionForm.svelte";
  import { loadCategories } from "$lib/services/categories";
  import { preparePages } from "$lib/services/pageData";
  import {
    applySavedRow,
    dayTotals,
    fetchMonth,
    mergeMonth,
    peekMonth,
    readMonth,
    removeSavedRow,
    type LocalChange,
    type MonthRow,
  } from "$lib/services/monthData";
  import {
    clearTransactionCache,
    listPendingTransactions,
    type PendingItem,
  } from "$lib/services/sync";
  import {
    addFormBeside,
    addTransactionRequested,
  } from "$lib/stores/addTransaction";
  import { toast } from "$lib/stores/toast";
  import type { Category } from "$lib/types";
  import { motion } from "$lib/utils/elasticType";
  import { localDateString, localMonthString } from "$lib/utils/localDate";
  import { debounce } from "$lib/utils/perf";

  export let data;

  /** Height of the row of weekdays above the calendar */
  const WEEKDAYS = 18;

  let user: { id: string; email?: string } | null = null;
  let loading = true;

  /* ---- the month on screen: server rows, the offline queue, unsaved changes ---- */

  let todayKey = localDateString();
  let month = localMonthString();
  // null: this month was never read on this device
  let serverRows: MonthRow[] | null = null;
  let reading = true;
  let queue: PendingItem[] = [];
  let local: LocalChange[] = [];
  let categories: Category[] = [];

  $: rows = user
    ? mergeMonth(month, user.id, serverRows ?? [], queue, local)
    : [];
  $: draftCounts = !!draft && (draft.amount > 0 || !!editing);
  $: withDraft =
    draft && draftCounts && user
      ? mergeMonth(month, user.id, serverRows ?? [], queue, [
          ...local,
          { id: draft.id, action: "update", row: draft as MonthRow },
        ])
      : rows;
  // Beside the form the change was in view all along
  $: shownRows = landing && !wide ? beforeLanding(rows, landing) : withDraft;
  $: days = dayTotals(month, shownRows);
  $: income = days.reduce((sum, d) => sum + d.income, 0);
  $: spent = days.reduce((sum, d) => sum + d.spent, 0);
  $: missing = serverRows === null && !reading;

  // Goes up when the server answers a save. A read that started before that
  // does not have the row yet, so its result is dropped.
  let answers = 0;
  let reads = 0;

  async function refresh() {
    if (!user) return;
    if (!navigator.onLine) {
      reading = false;
      return;
    }
    const read = ++reads;
    const answersBefore = answers;
    const wanted = month;
    const fetched = await fetchMonth(user.id, wanted);
    // Another read is on its way
    if (read !== reads || wanted !== month) return;
    if (answersBefore !== answers) return refresh();
    // A failed read keeps the rows on screen
    if (fetched) serverRows = fetched;
    reading = false;
  }

  const refreshSoon = debounce(() => void refresh(), 300);

  async function openMonth(next: string) {
    if (!user || !/^\d{4}-\d{2}$/.test(next)) return;
    month = next;
    selected = 0;
    listDay = 0;
    pointed = 0;
    listTop = null;
    serverRows = peekMonth(user.id, next) ?? null;
    reading = serverRows === null;
    if (!serverRows) {
      const stored = await readMonth(user.id, next);
      if (month !== next) return;
      if (stored) {
        serverRows = stored;
        reading = false;
      }
    }
    await refresh();
  }

  function handleVisible() {
    if (document.hidden) return;
    // The app can stay open past midnight, and past the end of a month
    const wasCurrent = month === todayKey.slice(0, 7);
    todayKey = localDateString();
    if (wasCurrent && month !== todayKey.slice(0, 7))
      void openMonth(todayKey.slice(0, 7));
    else void refresh();
  }

  /* ---- saves on their way ---- */

  // The add form covers the page while it closes. Until it is gone, the month
  // stays as it was before the save, so the change happens in view.
  let landing: { key: string; before?: MonthRow } | null = null;
  let growing = false;
  let growTimer: ReturnType<typeof setTimeout> | undefined;

  /** Dates grow to a new weight instead of jumping to it */
  function grow(ms: number) {
    growing = true;
    clearTimeout(growTimer);
    growTimer = setTimeout(() => (growing = false), ms);
  }

  const beforeLanding = (
    all: MonthRow[],
    { key, before }: NonNullable<typeof landing>,
  ) => all.flatMap((row) => (keyOf(row) === key ? (before ?? []) : row));

  // New rows keep the key of their first id, so the element and its flash
  // survive the change to the server id
  const firstIds = new SvelteMap<string, string>();
  const keyOf = (row: MonthRow) => firstIds.get(row.id) ?? row.id;

  const freshRows = new SvelteMap<string, "new" | "edit">();
  function markFresh(key: string, kind: "new" | "edit") {
    freshRows.set(key, kind);
    setTimeout(() => freshRows.delete(key), 1200);
  }

  /** The unsaved change that a saved or queued row came from */
  function findLocal(row: MonthRow, action: string) {
    if (action === "update")
      return local.find((c) => c.action === "update" && c.id === row.id);
    const sameEntry = local.filter(
      (c) =>
        c.action === "create" &&
        c.row?.txn_date === row.txn_date &&
        c.row.type === row.type &&
        Number(c.row.amount) === Number(row.amount),
    );
    return (
      sameEntry.find((c) => c.row?.description === row.description) ??
      sameEntry[0]
    );
  }

  function handleFormSuccess(event: CustomEvent<MonthRow>) {
    const row = event.detail;
    const isNew = row.id.startsWith("temp-");
    landing = { key: keyOf(row), before: rows.find((r) => r.id === row.id) };
    local = [
      ...local.filter((c) => c.id !== row.id),
      { id: row.id, action: isNew ? "create" : "update", row },
    ];
  }

  // The server rejected the save, or it never went out
  function handleFormFailed(event: CustomEvent<{ id: string }>) {
    local = local.filter((c) => c.id !== event.detail.id);
  }

  async function handleTransactionUpdated(event: Event) {
    const saved = (event as CustomEvent<MonthRow | null>).detail;
    if (saved?.id && user) {
      answers++;
      await applySavedRow(saved);
      const change = findLocal(saved, "update") ?? findLocal(saved, "create");
      if (change && change.id !== saved.id) firstIds.set(saved.id, change.id);
      serverRows = peekMonth(user.id, month) ?? serverRows;
      local = local.filter((c) => c !== change);
    }
    refreshSoon();
  }

  async function handleQueueChanged() {
    const items = await listPendingTransactions();
    if (!user) return;
    const known = new Set(queue.map((item) => item.id));
    for (const item of items) {
      if (known.has(item.id)) continue;
      const change = findLocal(item.data as unknown as MonthRow, item.action);
      if (!change) continue;
      if (item.action === "create") firstIds.set(item.id, change.id);
      local = local.filter((c) => c !== change);
    }
    // A sync moves items from the queue into the stored months
    if (items.length < queue.length)
      serverRows = peekMonth(user.id, month) ?? serverRows;
    queue = items;
    refreshSoon();
  }

  /* ---- add, edit, delete ---- */

  let showForm = false;
  let editing: {
    id?: string;
    txn_date: string;
    category_id?: string;
    type: string;
    amount: number;
    description?: string;
  } | null = null;

  let formFrom: Element | null = null;
  let formDate = todayKey;
  let categoryUse: Record<string, number> = {};
  let calendar: MonthCalendar | undefined;

  const keyOfDay = (day: number) => `${month}-${String(day).padStart(2, "0")}`;

  function openAddForm(from: Element | null = null) {
    editing = null;
    openForm(from);
  }

  function openForm(from: Element | null) {
    formFrom = from;
    formDate = selected ? keyOfDay(selected) : localDateString();
    categoryUse = {};
    for (const { category_id: id } of rows)
      if (id) categoryUse[id] = (categoryUse[id] ?? 0) + 1;
    showForm = true;
  }

  /** Brings the date of a new transaction into view, in its own month */
  async function placeOf(date: string) {
    const day = Number(date.slice(8, 10));
    if (date.slice(0, 7) !== month) void openMonth(date.slice(0, 7));
    else if (selected) selected = listDay = day;
    window.scrollTo(0, 0);
    await tick();
    const place = calendar?.placeOf(day) ?? null;
    const tabBar = window.innerWidth < 1024 ? 76 : 0;
    if (place && place.bottom > window.innerHeight - tabBar) {
      window.scrollTo(0, place.bottom - window.innerHeight + tabBar + 24);
      place.y -= window.scrollY;
    }
    return place;
  }

  function handleFormClosed() {
    editing = null;
    if (!landing) return;
    const { key, before } = landing;
    markFresh(key, before ? "edit" : "new");
    landing = null;
    grow(600);
    const row = rows.find((r) => keyOf(r) === key);
    if (wide && row) void tick().then(() => showInList(dayOf(row.txn_date)));
  }

  /* ---- the form beside the calendar: what is typed counts at once ---- */

  let form: TransactionForm | undefined;
  let draft: TransactionForm["draft"] = null;
  let draftDate = "";
  $: followDraft(draft);
  $: addFormBeside.set(wide && showForm);
  onDestroy(() => addFormBeside.set(false));

  const dayOf = (date: string) => Number(date.slice(8, 10));

  /** The calendar goes along when another date is chosen, not when the form opens */
  function followDraft(next: typeof draft) {
    const date = next?.txn_date ?? "";
    const moved = draftDate && date && date !== draftDate;
    if (moved && date.slice(0, 7) !== month) void openMonth(date.slice(0, 7));
    else if (date || draftDate) grow(400);
    // The form is gone from under the mouse: the balance stays until that moves
    if (!date && draftDate) {
      pointed = 0;
      resting = true;
    }
    draftDate = date;
  }

  // Opened from an "Add transaction" button, including the tab bar one while
  // this page is already open
  $: if (user && $addTransactionRequested) {
    addTransactionRequested.set(false);
    if (!showForm) openAddForm();
  }

  function openEditForm(row: MonthRow, from: Element | null) {
    editing = { ...row } as NonNullable<typeof editing>;
    openForm(from);
  }

  async function deleteTransaction(row: MonthRow) {
    if (local.some((c) => c.id === row.id)) return;
    const change: LocalChange = { id: row.id, action: "delete" };
    local = [...local, change];

    try {
      const { token, unreachable } = await getAccessToken();
      if (!token)
        throw new Error(
          unreachable ? "Could not reach the server" : "No auth token",
        );

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      const response = await fetch("/api/transactions", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Cache-Control": "no-cache",
        },
        body: JSON.stringify({ id: row.id }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || `HTTP ${response.status}`);
      }

      answers++;
      await removeSavedRow(row.id);
      if (user) serverRows = peekMonth(user.id, month) ?? serverRows;
      await clearTransactionCache();
      toast.success("Transaction deleted");
    } catch (error) {
      console.error("Delete failed:", error);
      if (error instanceof Error && error.name === "AbortError") {
        toast.error("Delete request timed out. Please try again.");
      } else {
        toast.error(
          `Failed to delete transaction: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
      }
    } finally {
      // Either gone from the server rows, or back in the list
      local = local.filter((c) => c !== change);
    }
  }

  $: categoryNames = new Map(categories.map((c) => [c.id, c.name]));

  /* ---- selection and the figure ---- */

  let selected = 0;
  // The list follows once the finger lifts
  let listDay = 0;
  let dragging = false;

  // The day under the mouse, in the calendar or in the list
  let pointed = 0;
  // Nothing is pointed at by a mouse that has not moved since the form closed
  let resting = false;
  let quiet = false;
  // On a wide screen the page stands still and only the list scrolls
  let innerWidth = 0;
  let room = 0;
  let side: HTMLElement;
  let listTop: number | null = null;
  $: wide = innerWidth >= 1024;
  const hovers = browser && matchMedia("(hover: hover)").matches;

  async function pointAt(day: number) {
    if (day === pointed || (day && (!wide || resting))) return;
    pointed = day;
    // The figure changes at once, then rolls again for a tap or a save
    quiet = true;
    await tick();
    quiet = pointed > 0;
  }

  /** Scrolls the list, which has its own height on a wide screen, to a day */
  function showInList(day: number) {
    const heading = side.querySelector<HTMLElement>(`[data-day="${day}"]`);
    if (heading)
      side.scrollTop +=
        heading.getBoundingClientRect().top -
        side.getBoundingClientRect().top -
        side.clientHeight * 0.3;
  }

  /** The list follows the mouse over the calendar, and goes back when it leaves */
  function pointInCalendar(day: number) {
    void pointAt(day);
    if (!wide || listDay || draft) return;
    if (!day) {
      if (listTop !== null) side.scrollTop = listTop;
      listTop = null;
      return;
    }
    listTop ??= side.scrollTop;
    showInList(day);
  }

  function pickDay(day: number, isDragging = false) {
    if (draft) {
      if (day) form?.setDate(keyOfDay(day));
      return;
    }
    selected = day;
    pointed = 0;
    dragging = isDragging;
    if (dragging) return;
    listDay = day;
    listTop = null;
    side.scrollTop = 0;
    if (window.scrollY > 0)
      window.scrollTo({ top: 0, behavior: motion() ? "smooth" : "auto" });
  }

  const digits = (amount: number) =>
    new Intl.NumberFormat("id-ID").format(amount);

  $: [year, monthNumber] = month.split("-").map(Number);
  $: firstDay = new Date(year, monthNumber - 1, 1);
  $: monthLabel = firstDay.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
  $: monthName = firstDay.toLocaleDateString("en-GB", { month: "long" });
  $: isCurrent = month === todayKey.slice(0, 7);

  // Beside the form the figure is the balance and a date is where the draft goes
  $: seen = draft ? 0 : pointed || selected;
  $: draftDay = draft?.txn_date.startsWith(month) ? dayOf(draft.txn_date) : 0;
  $: view = seen
    ? describeDay(seen, days, spent)
    : {
        caption: balanceCaption(
          isCurrent,
          monthName,
          draftCounts && !!draftDay,
        ),
        amount: income - spent,
        note: `Rp ${digits(spent)} spent`,
        income,
      };

  function balanceCaption(current: boolean, name: string, after: boolean) {
    if (after)
      return `${current ? "Balance" : `${name} balance`} after this, in Rp`;
    return `${current ? "Balance this month" : `${name} balance`}, in Rp`;
  }

  function describeDay(day: number, all: typeof days, total: number) {
    const key = `${month}-${String(day).padStart(2, "0")}`;
    const totals = all[day - 1];
    const label = new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    const heaviest = all.every((d) => d.spent <= totals.spent);
    let note = `${Math.round((totals.spent / total) * 100)}% of the month${isCurrent ? " so far" : ""}`;
    if (!totals.spent) note = key > todayKey ? "Not here yet" : "Nothing spent";
    else if (heaviest) note = "Heaviest day of the month";
    return {
      caption: `Spent on ${label.replace(",", "")}, in Rp`,
      amount: totals.spent,
      note,
      income: totals.income,
    };
  }

  /* ---- setup checklist ---- */

  let showChecklist = false;
  let hasIncome = false;
  let hasBudget = false;
  let visitedReports = false;
  $: checklistTasks = [
    {
      id: "transaction",
      label: "Add your first transaction",
      completed: rows.length > 0,
    },
    { id: "income", label: "Set your monthly income", completed: hasIncome },
    { id: "budget", label: "Create a budget", completed: hasBudget },
    {
      id: "report",
      label: "View your first report",
      completed: visitedReports,
    },
  ];

  async function loadChecklist(userId: string) {
    if (localStorage.getItem("checklist_dismissed") === "true") return;
    visitedReports = localStorage.getItem("visited_reports") === "true";
    const [profile, budgets] = await Promise.all([
      supabase
        .from("profiles")
        .select("monthly_income")
        .eq("id", userId)
        .maybeSingle(),
      supabase.from("budgets").select("id").eq("user_id", userId).limit(1),
    ]);
    // Offline: showing finished steps as open would be wrong
    if (profile.error || budgets.error) return;
    hasIncome = (profile.data?.monthly_income ?? 0) > 0;
    hasBudget = (budgets.data?.length ?? 0) > 0;
    showChecklist = true;
  }

  function handleChecklistToggle(event: CustomEvent<string>) {
    if (event.detail === "transaction") openAddForm();
    else if (event.detail === "income") goto(resolve("/settings"));
    else if (event.detail === "budget") goto(resolve("/budgets"));
    else if (event.detail === "report") goto(resolve("/reports"));
  }

  function dismissChecklist() {
    localStorage.setItem("checklist_dismissed", "true");
    showChecklist = false;
  }

  onMount(() => {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;

    async function start() {
      const signedIn = await getSignedInUser();
      if (disposed) return;
      if (signedIn) queue = await listPendingTransactions();
      if (disposed) return;
      user = signedIn;
      loading = false;
      if (!user) return;

      // The other pages wait until this one is there
      void openMonth(month).then(() => {
        if (!disposed && user) return preparePages(user.id);
      });
      void loadCategories(user.id).then((list) => (categories = list));
      void loadChecklist(user.id);

      window.addEventListener("transactionUpdated", handleTransactionUpdated);
      window.addEventListener("syncStatusChanged", handleQueueChanged);
      window.addEventListener("online", refreshSoon);
      document.addEventListener("visibilitychange", handleVisible);
      unsubscribe = realtimeManager.subscribe(
        "month-transactions",
        "transactions",
        user.id,
        refreshSoon,
      );
    }

    void start();

    return () => {
      disposed = true;
      window.removeEventListener(
        "transactionUpdated",
        handleTransactionUpdated,
      );
      window.removeEventListener("syncStatusChanged", handleQueueChanged);
      window.removeEventListener("online", refreshSoon);
      document.removeEventListener("visibilitychange", handleVisible);
      unsubscribe?.();
    };
  });

  // Structured data for SEO (only for landing page)
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "CZmoneY",
    applicationCategory: "FinanceApplication",
    operatingSystem: "Web, Android, iOS",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    description:
      "Modern personal finance manager with offline support, AI insights, and budget tracking",
    featureList: [
      "Transaction Management",
      "Budget Tracking",
      "AI-Powered Insights",
      "Offline Support",
      "Visual Reports",
      "PWA Installation",
    ],
    screenshot: "https://czmoney.vercel.app/icon-512.png",
    softwareVersion: "1.1.7",
  };

  // Pre-render structured data HTML (split closing tag to avoid parser confusion)
  const structuredDataHTML =
    '<script type="application/ld+json">' +
    JSON.stringify(structuredData) +
    "<" +
    "/script>";
</script>

<svelte:window bind:innerWidth on:pointermove={() => (resting = false)} />

<svelte:head>
  <title>{user ? "Month" : "Welcome"} - CZmoneY</title>
  {#if data?.seo}
    <meta name="description" content={data.seo.description} />
    <meta name="keywords" content={data.seo.keywords} />
    <link rel="canonical" href={data.seo.canonical} />
  {/if}
  {#if !user}
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html structuredDataHTML}
  {/if}
</svelte:head>

{#if !user}
  <!-- Nothing until the session is read: it takes a moment, a placeholder would only flash -->
  {#if !loading}
    <Landing />
  {/if}
{:else}
  <div class="month mx-auto max-w-[1040px] wide:max-w-none">
    {#if showChecklist}
      <div class="checklist pb-8" inert={wide && showForm}>
        <OnboardingChecklist
          tasks={checklistTasks}
          on:toggle={handleChecklistToggle}
          on:dismiss={dismissChecklist}
        />
      </div>
    {/if}

    <!-- relative: the calendar measures its place from the top of this section -->
    <section class="figures relative min-w-0" aria-label={monthLabel}>
      <MonthPicker {month} on:pick={({ detail }) => openMonth(detail)} />

      {#if missing}
        <!-- prettier-ignore -->
        <p class="across max-w-prose py-10 text-ink-2">{monthLabel} is not saved on this device. It shows here once you are online.</p>
      {:else}
        <div class="caption">
          <p>{view.caption}</p>
          {#if selected && !draft}
            <button type="button" class="whole" on:click={() => pickDay(0)}
              >Whole month</button
            >
          {/if}
        </div>
        <BigFigure
          class="mt-1 mb-2 h-[clamp(72px,12.3dvh,104px)] md:h-36 wide:col-span-full wide:h-[clamp(104px,21.5dvh,270px)]"
          value={reading
            ? ""
            : `${view.amount < 0 ? "−" : ""}${digits(Math.abs(view.amount))}`}
          spoken={reading
            ? "Loading"
            : `${view.amount < 0 ? "minus " : ""}Rp ${digits(Math.abs(view.amount))}`}
          instant={dragging || quiet || !!draft}
        />
        <div class="caption across mb-3.5">
          <p>{reading ? "" : view.note}</p>
          {#if view.income > 0 && !reading}
            <p class="text-blue-text">+ Rp {digits(view.income)}</p>
          {/if}
        </div>
        <!-- A click on a date leaves the focus in the form beside it -->
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="across min-h-0"
          bind:clientHeight={room}
          on:mousedown={(e) => draft && e.preventDefault()}
        >
          <MonthCalendar
            bind:this={calendar}
            {month}
            {days}
            selected={draft ? 0 : selected}
            lit={pointed || (wide ? draftDay || selected : 0)}
            {todayKey}
            {growing}
            height={wide && room ? room - WEEKDAYS : 0}
            on:pick={(e) => pickDay(e.detail.day, e.detail.dragging)}
            on:point={(e) => pointInCalendar(e.detail)}
          />
        </div>
      {/if}
    </section>

    <div class="list min-w-0 pt-5" bind:this={side} inert={wide && showForm}>
      {#if !missing || rows.length > 0}
        <MonthList
          rows={shownRows}
          day={listDay}
          lit={pointed}
          keyboard={wide && hovers}
          direct={wide}
          loading={reading}
          {categoryNames}
          {keyOf}
          fresh={freshRows}
          on:point={(e) => pointAt(e.detail)}
          on:add={(e) => openAddForm(e.detail.from)}
          on:edit={(e) => openEditForm(e.detail.row, e.detail.from)}
          on:delete={(e) => deleteTransaction(e.detail)}
        />
      {/if}
    </div>
  </div>

  <TransactionForm
    bind:this={form}
    bind:isOpen={showForm}
    bind:draft
    beside={wide}
    {categories}
    transaction={editing}
    date={formDate}
    usage={categoryUse}
    origin={formFrom}
    {placeOf}
    on:success={handleFormSuccess}
    on:failed={handleFormFailed}
    on:delete={(e) => {
      const row = rows.find((r) => r.id === e.detail);
      if (row) void deleteTransaction(row);
    }}
    on:close={handleFormClosed}
  />
{/if}

<style>
  .caption {
    display: flex;
    min-height: 24px;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    color: var(--color-ink-2);
    font-size: 15px;
  }

  .whole {
    flex: none;
    margin: -12px 0;
    padding: 12px 0;
    color: var(--color-blue-text);
    font-size: 15px !important;
  }

  /* One screen: the figure and the calendar fill its height, the list beside
     them scrolls by itself. Under 530px of height the page scrolls after all. */
  @media (width >= 64rem) {
    .month {
      display: grid;
      height: max(530px, calc(100dvh - var(--bar)));
      grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) var(--aside);
      /* Over the space that the layout keeps around other pages */
      margin: -8px calc(-1 * var(--gutter)) -56px;
    }

    .figures {
      display: grid;
      grid-row: 1 / -1;
      grid-template: auto auto auto minmax(0, 1fr) / auto minmax(0, 1fr);
      /* The boxes of the lowest dates are higher than their ink */
      overflow: clip;
      padding: 8px var(--gutter) 12px;
      border-right: 1px solid var(--color-rule-strong);
    }

    .figures .caption:not(.across) {
      align-items: center;
      justify-content: flex-end;
    }

    .across {
      grid-column: 1 / -1;
    }

    .checklist {
      padding: 20px var(--gutter) 12px;
    }

    .list {
      grid-row: 2;
      grid-column: 2;
      overflow: hidden auto;
      padding: 0 var(--gutter) 40px;
      scrollbar-color: var(--color-rule-strong) transparent;
      scrollbar-width: thin;
    }

    .checklist {
      grid-column: 2;
    }
  }

  /* Galaxy Fold cover (280px) */
  @media (width <= 20rem) {
    .caption,
    .whole {
      font-size: 12px !important;
    }
  }
</style>
