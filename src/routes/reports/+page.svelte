<script lang="ts">
  import { onMount, tick } from "svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import BigFigure from "$lib/components/BigFigure.svelte";
  import MonthPicker from "$lib/components/MonthPicker.svelte";
  import PageFrame from "$lib/components/PageFrame.svelte";
  import MonthTargets from "$lib/components/MonthTargets.svelte";
  import SmartInsights from "$lib/components/SmartInsights.svelte";
  import YearLetters from "$lib/components/YearLetters.svelte";
  import {
    fetchMonth,
    mergeMonth,
    peekMonth,
    readMonth,
    type MonthRow,
  } from "$lib/services/monthData";
  import { loadCategories } from "$lib/services/categories";
  import {
    fetchSummary,
    fetchYear,
    preparePages,
    type Summary,
    type Year,
  } from "$lib/services/pageData";
  import { realtimeManager } from "$lib/services/realtimeManager";
  import { getAccessToken, getSignedInUser } from "$lib/services/supabase";
  import {
    listPendingTransactions,
    type PendingItem,
  } from "$lib/services/sync";
  import {
    peekPageCache,
    readPageCache,
    writePageCache,
  } from "$lib/stores/pageCache";
  import { toast } from "$lib/stores/toast";
  import { localMonthString } from "$lib/utils/localDate";
  import { debounce } from "$lib/utils/perf";

  const UNCATEGORIZED = "No Category";
  const current = localMonthString();

  let user: { id: string } | null = null;
  let deviceRead = false;
  let loading = true;
  let month = current;
  let dragging = false;
  /** Targets and Insights can both show what they have, so neither moves the other */
  let restRead = false;
  /** The category the figure and the letters are about, "" for all of them */
  let category = "";
  let top: HTMLElement;

  // From 1024px the figure and the letters are about what is under the mouse
  let innerWidth = 0;
  let pointedMonth = "";
  /** null: the mouse is on none of them. "" is all of them. */
  let pointedCategory: string | null = null;
  let quiet = false;
  $: wide = innerWidth >= 1024;

  async function point(next: { month?: string; category?: string | null }) {
    const { month: key = "", category: name = null } = next;
    if (key === pointedMonth && name === pointedCategory) return;
    if ((key || name !== null) && !wide) return;
    pointedMonth = key;
    pointedCategory = name;
    // The figure changes at once, then rolls again for a click
    quiet = true;
    await tick();
    quiet = pointedMonth !== "" || pointedCategory !== null;
  }

  /* ---- the year on screen: totals from the server, the offline queue on top ---- */

  type Totals = { income: number; spent: Record<string, number> };

  /** What was read last, set in one go so the page never mixes two reads */
  type Read = {
    months: string[];
    year: Year | undefined;
    /** The year is the server's answer, not what this device kept */
    fresh: boolean;
    queue: PendingItem[];
  };

  let read: Read = {
    months: yearOf(current),
    year: undefined,
    fresh: false,
    queue: [],
  };
  // Queued transactions only have the id of their category
  let names: Record<string, string> = {};

  $: months = read.months;
  // null: this month was never read on this device
  $: totals = months.map((key) =>
    user ? monthTotals(user.id, key, read, names) : null,
  );

  /** The 12 months that hold `key`. The last of them is this month, or this month some years back. */
  function yearOf(key: string) {
    const [year, monthNumber] = current.split("-").map(Number);
    const [y, m] = key.split("-").map(Number);
    const yearsBack = Math.floor(((year - y) * 12 + monthNumber - m) / 12);
    return Array.from({ length: 12 }, (_, i) =>
      localMonthString(new Date(year - yearsBack, monthNumber - 12 + i, 1)),
    );
  }

  const categoryOf = (row: MonthRow, known: typeof names) =>
    known[row.category_id ?? ""] ?? row.categories?.name ?? UNCATEGORIZED;

  function totalsOf(rows: MonthRow[], known: typeof names) {
    const total: Totals = { income: 0, spent: {} };
    for (const row of rows) {
      if (row.type === "income") {
        total.income += Number(row.amount);
        continue;
      }
      const name = categoryOf(row, known);
      total.spent[name] = (total.spent[name] ?? 0) + Number(row.amount);
    }
    return total;
  }

  /**
   * One month as the user should see it. Until the server answers, the rows Month
   * showed are newer than the year this device kept.
   */
  function monthTotals(
    userId: string,
    key: string,
    { year, fresh, queue }: Read,
    known: typeof names,
  ): Totals | null {
    const rows = peekMonth(userId, key);
    const i = year?.months.indexOf(key) ?? -1;
    const ofYear: Totals | null =
      year && i >= 0
        ? {
            income: year.income[i],
            spent: Object.fromEntries(
              year.categories
                .filter((c) => c.amounts[i] > 0)
                .map((c) => [c.name, c.amounts[i]]),
            ),
          }
        : null;
    const base = fresh ? ofYear : rows ? totalsOf(rows, known) : ofYear;
    if (!base || queue.length === 0) return base;

    // What the queue adds to or takes from this month. Without its rows only new
    // transactions can be counted.
    const waiting = rows ? queue : queue.filter((q) => q.action === "create");
    const before = totalsOf(rows ?? [], known);
    const after = totalsOf(
      mergeMonth(key, userId, rows ?? [], waiting, []),
      known,
    );
    const spent = { ...base.spent };
    for (const name of Object.keys({ ...before.spent, ...after.spent })) {
      const change = (after.spent[name] ?? 0) - (before.spent[name] ?? 0);
      spent[name] = Math.max(0, (spent[name] ?? 0) + change);
    }
    return { income: base.income + after.income - before.income, spent };
  }

  /** The offline queue, with the rows and category names it is about */
  async function readQueue(userId: string, keys: string[]) {
    const queue = await listPendingTransactions();
    if (queue.length === 0) return queue;
    const rows = await Promise.all(keys.map((key) => readMonth(userId, key)));
    for (const { category_id, categories } of rows.flatMap((r) => r ?? []))
      if (category_id && categories) names[category_id] = categories.name;
    // Not waited for: a connection can be there and not answer
    void loadCategories(userId).then((all) => {
      names = Object.fromEntries([
        ...Object.entries(names),
        ...all.map((c) => [c.id, c.name]),
      ]);
    });
    return queue;
  }

  let reads = 0;
  /** Last month of the year that was asked for */
  let end = read.months[11];

  async function loadYear() {
    if (!user) return;
    const userId = user.id;
    const turn = ++reads;
    const keys = yearOf(month);
    end = keys[11];
    const name = `reports-year:${end}`;

    if (!deviceRead || end !== months[11]) {
      loading = true;
      const [stored, queue] = await Promise.all([
        readPageCache<Year>(userId, name),
        readQueue(userId, keys),
      ]);
      // Without a stored year, the months that Month kept are what there is
      await Promise.all(
        keys
          .filter((key) => !stored || key === current)
          .map((key) => readMonth(userId, key)),
      );
      if (turn !== reads) return;
      read = { months: keys, year: stored, fresh: false, queue };
      if (stored) loading = false;
      deviceRead = true;
    }

    if (navigator.onLine) {
      const year = await fetchYear(end);
      const queue = await readQueue(userId, keys);
      // Another read is on its way
      if (turn !== reads) return;
      // A failed read keeps what is on screen
      if (year) {
        read = { months: keys, year, fresh: true, queue };
        writePageCache(userId, name, year);
      }
    }
    loading = false;
  }

  const loadYearSoon = debounce(() => void loadYear(), 300);

  /* ---- what the page says ---- */

  const digits = (amount: number) => Math.round(amount).toLocaleString("id-ID");
  // The space does not break, so "Rp" stays with its amount
  const rupiah = (amount: number) => `Rp\u00a0${digits(amount)}`;
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const amountOf = (total: Totals, name: string) =>
    name ? (total.spent[name] ?? 0) : sum(Object.values(total.spent));

  const nameOf = (key: string) =>
    new Date(`${key}-01T00:00:00`).toLocaleDateString("en-GB", {
      month: "long",
    });

  $: year = Number(month.slice(0, 4));
  $: monthName = nameOf(month);
  $: total = totals[months.indexOf(month)] ?? null;
  $: spent = total ? amountOf(total, "") : 0;
  $: list = total ? listOf(total, category) : [];

  // What the figure, the letters and the sentence are about
  $: seenCategory = pointedCategory ?? category;
  $: seenTotal = totals[months.indexOf(pointedMonth)] ?? total;
  $: seenMonth = seenTotal === total ? month : pointedMonth;
  $: amount = seenTotal ? amountOf(seenTotal, seenCategory) : 0;
  $: values = totals.map((t) => t && amountOf(t, seenCategory));
  $: usual = usualOf(values);
  $: note = seenTotal ? noteOf(amount, usual, seenMonth) : "";
  $: sentence = seenTotal ? sentenceOf(seenTotal, seenCategory, seenMonth) : "";

  /** The categories of a month, largest first. The chosen one stays in it at 0. */
  function listOf(of: Totals, chosen: string) {
    return Object.entries(chosen ? { [chosen]: 0, ...of.spent } : of.spent)
      .filter(([name, value]) => value > 0 || name === chosen)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }

  function shareOf(part: number, whole: number) {
    const share = (part / whole) * 100;
    return part > 0 && share < 0.5 ? "<1%" : `${Math.round(share)}%`;
  }

  /** The middle of the months that are over, so one large month does not move it. null when there are fewer than three. */
  function usualOf(all: typeof values) {
    const first = totals.findIndex((t) => t && amountOf(t, "") > 0);
    const over = all
      .filter((value, i) => first >= 0 && i >= first && months[i] < current)
      .filter((value) => value !== null)
      .sort((a, b) => a - b);
    if (over.length < 3) return null;
    const half = over.length / 2;
    return (over[Math.ceil(half) - 1] + over[Math.floor(half)]) / 2;
  }

  function noteOf(value: number, middle: number | null, key: string) {
    if (middle === null) return "";
    if (middle === 0) return "Most months have none";
    const off = Math.round((value / middle - 1) * 100);
    // A month that is not over yet is below the others by itself
    if (key >= current && off <= 0)
      return `Your usual month is ${rupiah(middle)}`;
    if (off === 0) return `Your usual month, ${rupiah(middle)}`;
    return `${Math.abs(off)}% ${off < 0 ? "below" : "above"} your usual ${rupiah(middle)}`;
  }

  function sentenceOf(of: Totals, chosen: string, key: string) {
    const name = nameOf(key);
    const cost = amountOf(of, "");
    if (chosen) {
      const part = amountOf(of, chosen);
      return part
        ? `${chosen} was ${shareOf(part, cost)} of what ${name} cost.`
        : `Nothing went to ${chosen} in ${name}.`;
    }
    const { income } = of;
    const largest = listOf(of, "")[0];
    const parts: string[] = [];
    if (income > 0)
      parts.push(
        cost > income
          ? `${name} cost ${rupiah(cost - income)} more than its ${rupiah(income)} income.`
          : `${name} kept ${Math.round((1 - cost / income) * 100)}% of its ${rupiah(income)} income${key === current ? " so far" : ""}, ${rupiah(income - cost)}.`,
      );
    parts.push(
      largest
        ? `${largest.name} took the most, ${rupiah(largest.value)}.`
        : `Nothing spent in ${name}.`,
    );
    return parts.join(" ");
  }

  /* ---- choosing a month and a category ---- */

  function openMonth(next: string) {
    if (!user) return;
    month = next;
    if (dragging) return;
    void loadSummary();
    if (yearOf(next)[11] !== end) void loadYear();
  }

  function pickCategory(name: string) {
    category = name === category ? "" : name;
    // The answer is above the list on a phone
    if (top.getBoundingClientRect().top >= 0) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
  }

  /* ---- AI summary ---- */

  // undefined: not known yet
  let summary: Summary | null | undefined;
  /** The month a summary is being written for */
  let writing = "";

  function keepSummary(key: string, next: Summary | null) {
    if (user) writePageCache(user.id, `reports-ai:${key}`, next);
    if (month === key) summary = next;
  }

  async function loadSummary() {
    if (!user) return;
    const wanted = month;
    const stored = await readPageCache<Summary | null>(
      user.id,
      `reports-ai:${wanted}`,
    );
    if (month !== wanted) return;
    summary = stored;
    if (navigator.onLine) askSummary();
    else summary ??= null;
  }

  // Waits, so stepping through months does not ask for each of them
  const askSummary = debounce(async () => {
    const wanted = month;
    const saved = await fetchSummary(wanted);
    // A new one is being written
    if (writing === wanted) return;
    if (saved !== undefined) keepSummary(wanted, saved);
    else if (month === wanted) summary ??= null;
  }, 300);

  async function writeSummary() {
    const wanted = month;
    writing = wanted;
    try {
      const { token } = await getAccessToken();
      const response = await fetch("/api/ai-summary", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        // 3 months of context
        body: JSON.stringify({ month: wanted, lookback: 3 }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error || "Failed to generate AI summary");
        return;
      }
      keepSummary(wanted, {
        summary: data.summary,
        generatedAt: data.generated_at,
        isStale: false,
      });
      toast.success("AI summary ready");
    } catch (error) {
      console.error("AI summary error:", error);
      toast.error("Failed to generate AI summary. Please try again.");
    } finally {
      writing = "";
    }
  }

  /* ---- export ---- */

  let exporting = false;

  /** The rows of the chosen month, or null after telling why there are none */
  async function rowsToExport(userId: string) {
    const rows =
      (navigator.onLine && (await fetchMonth(userId, month))) ||
      (await readMonth(userId, month));
    if (!rows) {
      toast.error("Couldn't load this month. Check your connection.");
      return null;
    }
    const queue = await readQueue(userId, [month]);
    const all = mergeMonth(month, userId, rows, queue, []);
    if (all.length > 0) return all;
    toast.warning("No transactions to export");
    return null;
  }

  async function exportMonth(write: (rows: MonthRow[]) => unknown) {
    if (!user || exporting) return;
    exporting = true;
    try {
      const rows = await rowsToExport(user.id);
      if (rows) await write(rows);
    } catch (error) {
      console.error("Export failed:", error);
      toast.error("Export failed. Please try again.");
    } finally {
      exporting = false;
    }
  }

  function writeCSV(rows: MonthRow[]) {
    const table = [
      ["Date", "Type", "Category", "Amount", "Description"],
      ...rows.map((t) => [
        t.txn_date,
        t.type,
        categoryOf(t, names),
        t.amount,
        t.description ?? "",
      ]),
    ];
    const csv = table
      .map((row) =>
        row.map((field) => `"${String(field).replaceAll('"', '""')}"`).join(),
      )
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `transactions_${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("CSV exported successfully!");
  }

  async function writePDF(rows: MonthRow[]) {
    const period = `${monthName} ${year}`;
    const exported = totalsOf(rows, names);
    const totalExpense = amountOf(exported, "");
    const netSavings = exported.income - totalExpense;
    // jsPDF is about 138 KB gzip; load it on click, not with the page
    const { generatePDF } = await import("$lib/services/pdfExport");
    await generatePDF({
      transactions: rows.map((t) => ({
        date: t.txn_date,
        category: categoryOf(t, names),
        type: t.type === "income" ? "income" : "expense",
        amount: Number(t.amount),
        description: t.description ?? undefined,
      })),
      summary: {
        totalIncome: exported.income,
        totalExpense,
        netSavings,
        savingsRate:
          exported.income > 0 ? (netSavings / exported.income) * 100 : 0,
      },
      categories: listOf(exported, "").map(({ name, value }) => ({
        name,
        amount: value,
      })),
      period,
    });
    toast.success("PDF exported successfully!");
  }

  /* ---- start ---- */

  function reload() {
    void loadYear();
    void loadSummary();
  }

  onMount(() => {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;

    async function start() {
      const signedIn = await getSignedInUser();
      if (disposed) return;
      if (!signedIn) {
        void goto(resolve("/auth/login"));
        return;
      }

      // Mark reports as visited for onboarding checklist
      localStorage.setItem("visited_reports", "true");

      // What this device kept of every section, so they all show at once. The
      // targets and insights read theirs from memory when they appear.
      const rest = [`insights:${current}`, "targets"];
      const [stored, ...kept] = await Promise.all([
        readPageCache<Summary | null>(signedIn.id, `reports-ai:${month}`),
        ...rest.map((name) => readPageCache(signedIn.id, name)),
      ]);
      if (disposed) return;
      summary = stored;
      restRead = !kept.includes(undefined);
      if (!restRead)
        void preparePages(signedIn.id, rest).then(() => {
          restRead = true;
          if (summary === undefined && month === current)
            summary = peekPageCache(signedIn.id, `reports-ai:${current}`);
        });
      user = signedIn;
      reload();

      window.addEventListener("online", reload);
      window.addEventListener("transactionUpdated", loadYearSoon);
      unsubscribe = realtimeManager.subscribe(
        "reports-transactions",
        "transactions",
        signedIn.id,
        loadYearSoon,
      );
    }

    void start();

    return () => {
      disposed = true;
      window.removeEventListener("online", reload);
      window.removeEventListener("transactionUpdated", loadYearSoon);
      unsubscribe?.();
    };
  });
</script>

<svelte:head>
  <title>Reports - CZmoneY</title>
</svelte:head>

<svelte:window bind:innerWidth />

<PageFrame label="{monthName} {year}" bind:main={top}>
  <MonthPicker
    {month}
    page="Reports"
    on:pick={({ detail }) => openMonth(detail)}
  />

  {#if deviceRead && !total && !loading}
    <p class="max-w-prose py-10 text-ink-2">
      Couldn't load {monthName}
      {year}. Check your connection.
    </p>
  {:else if deviceRead}
    <p class="caption truncate">
      {seenCategory || "Spent"} in {nameOf(seenMonth)}, in Rp
    </p>
    <BigFigure
      class="mt-1 mb-2 h-[clamp(72px,12.3dvh,104px)] md:h-36 wide:h-[clamp(104px,21.5dvh,270px)]"
      value={total ? digits(amount) : ""}
      spoken={total ? `Rp ${digits(amount)}` : "Loading"}
      instant={dragging || quiet}
    />
    <p class="caption">{note}</p>
    <YearLetters
      class="mt-5 h-[clamp(180px,36dvh,310px)] wide:h-auto wide:min-h-0"
      {months}
      {values}
      selected={month}
      on:point={({ detail }) => point({ month: detail })}
      on:pick={({ detail }) => {
        dragging = detail.dragging;
        openMonth(detail.month);
      }}
    />
    <p class="say">{sentence}</p>
  {/if}

  <svelte:fragment slot="side">
    {#if user && deviceRead && total}
      <section aria-labelledby="h-categories">
        <h2 id="h-categories" class="sr-only">Categories</h2>
        <ul class="pt-4 wide:pt-2" on:pointerleave={() => point({})}>
          <!-- "" is all of them -->
          {#each [{ name: "", value: spent }, ...list] as { name, value } (name)}
            <li>
              <button
                type="button"
                class="category"
                aria-pressed={category === name}
                on:pointerenter={(e) =>
                  e.pointerType === "mouse" && point({ category: name })}
                on:click={() => pickCategory(name)}
              >
                <b>{name || "Everything"}</b>
                <span>{digits(value)}</span>
                <span class="share"
                  >{name && spent ? shareOf(value, spent) : ""}</span
                >
              </button>
            </li>
          {/each}
        </ul>
      </section>

      <section class="pt-3" aria-label="Export {monthName}">
        <div class="flex gap-6">
          <button
            type="button"
            class="action"
            disabled={exporting}
            on:click={() => exportMonth(writeCSV)}>Export CSV</button
          >
          <button
            type="button"
            class="action"
            disabled={exporting}
            on:click={() => exportMonth(writePDF)}>Export PDF</button
          >
        </div>
      </section>

      <section class="pt-10" aria-labelledby="h-ai">
        <div class="flex min-h-11 items-center justify-between gap-4">
          <h2 id="h-ai" class="text-xl font-semibold">AI summary</h2>
          {#if spent > 0 || total.income > 0}
            <button
              type="button"
              class="action"
              disabled={writing !== ""}
              on:click={writeSummary}
            >
              {writing === month ? "Writing" : summary ? "Refresh" : "Generate"}
            </button>
          {/if}
        </div>
        <div class="min-h-[160px]">
          {#if spent === 0 && total.income === 0}
            <p class="text-ink-2">Nothing to summarize in {monthName}.</p>
          {:else if writing === month}
            <p class="text-ink-2">Reading your transactions.</p>
          {:else if summary}
            <p class="max-w-prose leading-relaxed">{summary.summary}</p>
            {#if summary.isStale}
              <p class="mt-3 flex items-baseline gap-2 text-sm text-warning">
                <i
                  class="inline-block size-[9px] flex-none bg-warning [clip-path:polygon(50%_4%,100%_96%,0_96%)]"
                ></i>
                Your transactions changed since this was written.
              </p>
            {:else if summary.generatedAt}
              <p class="mt-3 text-sm text-ink-2">
                Written {new Date(summary.generatedAt).toLocaleString("en-GB", {
                  day: "numeric",
                  month: "long",
                  hour: "2-digit",
                  minute: "2-digit",
                })}. Longer descriptions make it more specific.
              </p>
            {/if}
          {:else if summary === null}
            <p class="text-ink-2">
              A few sentences about where {monthName} went, compared with the three
              months before it.
            </p>
          {/if}
        </div>
      </section>

      <!-- About today, so for this month only. They wait for the summary above them. -->
      {#if month === current && restRead && summary !== undefined}
        <MonthTargets userId={user.id} />
        <SmartInsights userId={user.id} />
      {/if}
    {/if}
  </svelte:fragment>
</PageFrame>

<style>
  .caption {
    min-height: 24px;
    color: var(--color-ink-2);
    font-size: 15px;
  }

  .say {
    max-width: 32em;
    min-height: 3lh;
    padding-top: 20px;
    font-size: 20px;
    line-height: 1.35;
    text-wrap: pretty;
  }

  @media (width >= 64rem) {
    .say {
      min-height: 2lh;
      padding: 18px 0 10px;
    }
  }

  .category {
    display: flex;
    width: 100%;
    min-height: 48px;
    align-items: baseline;
    gap: 12px;
    padding: 11px 0;
    color: var(--color-ink-2);
    text-align: right;
  }

  .category b {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    font-family: var(--font-display);
    font-size: 20px;
    font-variation-settings:
      "wdth" 75,
      "wght" 500;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: font-variation-settings 0.3s cubic-bezier(0.2, 0.9, 0.2, 1);
  }

  .category[aria-pressed="true"],
  .category:hover {
    color: var(--color-foreground);
  }

  .category[aria-pressed="true"] b {
    font-variation-settings:
      "wdth" 120,
      "wght" 800;
  }

  .share {
    width: 40px;
    flex: none;
    color: var(--color-ink-2);
    font-size: 15px;
  }

  .action {
    min-height: 44px;
    flex: none;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  .action:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* The widest names, next to an amount of nine digits */
  @media (width <= 27rem) or (64rem <= width < 90rem) {
    .category[aria-pressed="true"] b {
      font-variation-settings:
        "wdth" 100,
        "wght" 800;
    }
  }

  @media (64rem <= width < 80rem) {
    .category[aria-pressed="true"] b {
      font-variation-settings:
        "wdth" 75,
        "wght" 800;
    }
  }

  /* Galaxy Fold cover (280px) */
  @media (width <= 20rem) {
    .caption {
      font-size: 12px;
    }

    .say {
      font-size: 17px;
    }

    .category b {
      font-size: 17px;
    }

    .category[aria-pressed="true"] b {
      font-variation-settings:
        "wdth" 75,
        "wght" 800;
    }
  }
</style>
