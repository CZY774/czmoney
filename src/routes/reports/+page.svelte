<script lang="ts">
  import { onMount } from "svelte";
  import { getAccessToken, getSignedInUser } from "$lib/services/supabase";
  import { realtimeManager } from "$lib/services/realtimeManager";
  import {
    fetchMonth,
    readMonth,
    type MonthRow,
  } from "$lib/services/monthData";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { toast } from "$lib/stores/toast";
  import CategoryChart from "$lib/components/CategoryChart.svelte";
  import CategoryTrendsChart from "$lib/components/CategoryTrendsChart.svelte";
  import MonthTargets from "$lib/components/MonthTargets.svelte";
  import SmartInsights from "$lib/components/SmartInsights.svelte";
  import { localMonthString } from "$lib/utils/localDate";
  import { readPageCache, writePageCache } from "$lib/stores/pageCache";
  import {
    CHART_OTHER_LABEL,
    CHART_PALETTE,
    CHART_TOP_N,
  } from "$lib/config/chartPalette";

  let user: { id: string } | null = null;
  const UNCATEGORIZED_LABEL = "No Category";
  const today = new Date();
  let selectedMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  let monthlyData: {
    income: number;
    expense: number;
    balance: number;
    transactions: MonthRow[];
  } = { income: 0, expense: 0, balance: 0, transactions: [] };
  let categoryData: Array<{ name: string; amount: number }> = [];
  let aiSummary = "";
  let aiGeneratedAt: string | null = null;
  let aiIsStale = false;
  let loading = true;
  let dataLoading = true; // Separate loading for main data
  // False while the chosen month could not be loaded, so the page never shows
  // zeros for a month it does not know
  let monthLoaded = false;
  let generatingAI = false;
  let generatingMonth = "";
  let unsubscribe: (() => void) | null = null;

  let selectedPeriod: 3 | 6 | 12 = 3;
  type TrendData = {
    months: string[];
    categories: Array<{ name: string; color: string; amounts: number[] }>;
  };
  type StoredTrend = { month: string; data: TrendData };
  type StoredSummary = {
    summary: string;
    generatedAt: string | null;
    isStale: boolean;
  };
  let trendData: TrendData | null = null;
  // 12 months from the API, loaded once. The 3 and 6 month views are slices of it.
  let yearTrend: TrendData | null = null;
  let loadingTrends = false;
  let exportingPDF = false;
  let chartElement: HTMLElement;
  let trendAbortController: AbortController | null = null;

  function rankByTrendTotals(data: {
    categories: Array<{ name: string; amounts: number[] }>;
  }) {
    return data.categories
      .map((c) => ({
        name: c.name,
        total: c.amounts.reduce((sum, v) => sum + v, 0),
      }))
      .sort((a, b) => b.total - a.total)
      .map((c) => c.name);
  }

  // Category names ranked by the last 12 months of expense, so colors stay put
  // when the period toggles, and a category that was large in another month
  // keeps its own color instead of hiding in "Other".
  $: yearRanking = yearTrend ? rankByTrendTotals(yearTrend) : [];

  // One color per category for both charts. Top N get palette slots in rank order:
  // the 12-month ranking first, then this month's named categories it lacks, then
  // the trends period as a last resort. "No Category" (uncategorized, never in the
  // trends data) always comes after every named category, so it only gets a slot
  // when one is still free; otherwise it folds into "Other".
  // A category literally named "Other" (seeded by default) never takes a slot;
  // it folds into the merged "Other" bucket so the two never share a name.
  $: namedRanking = [
    ...new Set([
      ...yearRanking,
      ...categoryData.map((c) => c.name),
      ...(trendData ? rankByTrendTotals(trendData) : []),
    ]),
  ].filter(
    (name) => name !== CHART_OTHER_LABEL && name !== UNCATEGORIZED_LABEL,
  );
  $: rankedNames = categoryData.some((c) => c.name === UNCATEGORIZED_LABEL)
    ? [...namedRanking, UNCATEGORIZED_LABEL]
    : namedRanking;
  $: colorMap = new Map<string, string>(
    rankedNames
      .slice(0, CHART_TOP_N)
      .map((name, i): [string, string] => [name, CHART_PALETTE[i]]),
  );

  // Donut: one slice per colored category, plus one "Other" slice for the rest
  $: expenseSlices = (() => {
    const top = categoryData.filter((c) => colorMap.has(c.name));
    const rest = categoryData.filter((c) => !colorMap.has(c.name));
    if (rest.length === 0) return top;
    return [
      ...top,
      {
        name: CHART_OTHER_LABEL,
        amount: rest.reduce((sum, c) => sum + c.amount, 0),
      },
    ];
  })();

  // Trends: categories outside the color map merge into one "Other" series
  function mergeTrendSeries(
    data: {
      months: string[];
      categories: Array<{ name: string; amounts: number[] }>;
    },
    map: Map<string, string>,
  ) {
    const top = data.categories
      .filter((c) => map.has(c.name))
      .map((c) => ({ name: c.name, amounts: c.amounts }));
    const rest = data.categories.filter((c) => !map.has(c.name));
    if (rest.length > 0) {
      top.push({
        name: CHART_OTHER_LABEL,
        amounts: data.months.map((_, i) =>
          rest.reduce((sum, c) => sum + c.amounts[i], 0),
        ),
      });
    }
    return { months: data.months, categories: top };
  }

  // Last `period` months of the 12-month data. Categories with nothing in that
  // window are dropped, as the API did when asked for the shorter period.
  function sliceTrend(data: TrendData, period: number): TrendData {
    return {
      months: data.months.slice(-period),
      categories: data.categories
        .map((c) => ({ ...c, amounts: c.amounts.slice(-period) }))
        .filter((c) => c.amounts.some((v) => v > 0)),
    };
  }

  $: trendData = yearTrend ? sliceTrend(yearTrend, selectedPeriod) : null;

  $: trendChartData =
    trendData && trendData.categories.length > 0
      ? mergeTrendSeries(trendData, colorMap)
      : null;

  onMount(() => {
    let disposed = false;
    async function initializeReports() {
      const signedIn = await getSignedInUser();
      if (disposed) return;
      user = signedIn;

      if (!user) {
        goto(resolve("/auth/login"));
        return;
      }

      // Mark reports as visited for onboarding checklist
      localStorage.setItem("visited_reports", "true");

      window.addEventListener("online", reload);

      // What this device kept of every section, so they all show at once. The
      // targets and insights read theirs from memory when they appear.
      const [rows, trend] = await Promise.all([
        readMonth(user.id, selectedMonth),
        readPageCache<StoredTrend>(user.id, "reports-trend"),
        showStoredSummary(),
        readPageCache(user.id, "insights"),
        readPageCache(user.id, "targets"),
      ]);
      if (disposed) return;
      if (trend?.month === localMonthString()) yearTrend = trend.data;
      if (rows) showMonth(rows);
      loading = false;

      await Promise.all([
        loadMonthlyData(),
        fetchCategoryTrends(),
        loadAISummary(),
      ]);
      if (disposed) return;

      window.addEventListener("transactionUpdated", loadMonthlyData);

      unsubscribe = realtimeManager.subscribe(
        "reports-transactions",
        "transactions",
        user.id,
        () => loadMonthlyData(),
      );
    }

    void initializeReports();

    return () => {
      disposed = true;
      window.removeEventListener("transactionUpdated", loadMonthlyData);
      window.removeEventListener("online", reload);
      trendAbortController?.abort();
      if (unsubscribe) unsubscribe();
    };
  });

  // Back online: load what could not be loaded before
  function reload() {
    void loadMonthlyData();
    void fetchCategoryTrends();
    void loadAISummary();
  }

  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);

  function showMonth(transactions: MonthRow[]) {
    // Already on the page: the donut would draw itself again
    if (monthLoaded && same(transactions, monthlyData.transactions)) return;
    const totalOf = (type: string) =>
      transactions
        .filter((t) => t.type === type)
        .reduce((sum, t) => sum + t.amount, 0);
    const income = totalOf("income");
    const expense = totalOf("expense");
    monthlyData = { income, expense, balance: income - expense, transactions };

    const categoryTotals: { [key: string]: number } = {};
    for (const t of transactions) {
      if (t.type !== "expense") continue;
      const name = t.categories?.name || UNCATEGORIZED_LABEL;
      categoryTotals[name] = (categoryTotals[name] || 0) + t.amount;
    }
    categoryData = Object.entries(categoryTotals)
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount);

    monthLoaded = true;
    dataLoading = false;
  }

  // The months are the ones the Month page keeps on this device
  async function loadMonthlyData() {
    if (!user) return;
    const requestedMonth = selectedMonth;
    const stored = await readMonth(user.id, requestedMonth);
    if (selectedMonth !== requestedMonth) return;
    if (stored) {
      showMonth(stored);
    } else {
      monthlyData = { income: 0, expense: 0, balance: 0, transactions: [] };
      categoryData = [];
      monthLoaded = false;
      dataLoading = navigator.onLine;
    }
    if (!navigator.onLine) return;

    const rows = await fetchMonth(user.id, requestedMonth);
    if (selectedMonth !== requestedMonth) return;
    if (rows) showMonth(rows);
    dataLoading = false;
  }

  /** The summary kept on this device, or none, so another month's never stays */
  async function showStoredSummary() {
    if (!user) return;
    const requestedMonth = selectedMonth;
    const stored = await readPageCache<StoredSummary>(
      user.id,
      `reports-ai:${requestedMonth}`,
    );
    if (selectedMonth !== requestedMonth) return;
    aiSummary = stored?.summary ?? "";
    aiGeneratedAt = stored?.generatedAt ?? null;
    aiIsStale = stored?.isStale ?? false;
  }

  function storeSummary(month: string) {
    if (!user) return;
    writePageCache<StoredSummary>(user.id, `reports-ai:${month}`, {
      summary: aiSummary,
      generatedAt: aiGeneratedAt,
      isStale: aiIsStale,
    });
  }

  async function loadAISummary() {
    if (!user) return;
    const requestedMonth = selectedMonth;
    await showStoredSummary();
    if (!navigator.onLine) return;

    try {
      const { token } = await getAccessToken();

      if (!token) return;

      const response = await fetch(
        `/api/ai-summary?month=${requestedMonth}&lookback=3`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (response.ok) {
        const data = await response.json();
        // Another month was chosen, or a new summary is being written
        if (selectedMonth !== requestedMonth) return;
        if (generatingAI && generatingMonth === requestedMonth) return;
        aiSummary = data.summary;
        aiGeneratedAt = data.generated_at;
        aiIsStale = data.is_stale || false;
        storeSummary(requestedMonth);
      }
    } catch (error) {
      console.error("Failed to load AI summary:", error);
    }
  }

  async function generateAISummary(forceRefresh = false) {
    if (!monthlyData.transactions.length) {
      toast.warning("No transactions this month");
      return;
    }

    const month = selectedMonth;
    generatingAI = true;
    generatingMonth = month;
    aiSummary = "Analyzing your spending patterns...";
    aiIsStale = false;

    try {
      const { token } = await getAccessToken();

      const response = await fetch("/api/ai-summary", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          month,
          lookback: 3, // 3 months of context
          refresh: forceRefresh, // Force new generation
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        if (selectedMonth === month) aiSummary = "";
        toast.error(error.error || "Failed to generate AI summary");
        return;
      }

      const data = await response.json();
      if (selectedMonth === month) {
        aiSummary = data.summary;
        aiGeneratedAt = data.generated_at;
        aiIsStale = false;
        storeSummary(month);
      }
      toast.success("AI summary ready");
    } catch (error) {
      console.error("AI summary error:", error);
      if (selectedMonth === month) aiSummary = "";
      toast.error("Failed to generate AI summary. Please try again.");
    } finally {
      generatingAI = false;
    }
  }

  async function fetchCategoryTrends() {
    // Abort previous request if still pending
    if (trendAbortController) {
      trendAbortController.abort();
    }

    // Create new AbortController for this request
    trendAbortController = new AbortController();
    const signal = trendAbortController.signal;

    const month = localMonthString();
    loadingTrends = !yearTrend;
    if (!navigator.onLine) {
      loadingTrends = false;
      return;
    }
    try {
      const { token } = await getAccessToken();

      const res = await fetch(
        `/api/reports/category-trends?period=12&month=${month}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal, // Pass abort signal
        },
      );

      // Check if request was aborted
      if (signal.aborted) return;

      const result = await res.json();

      if (result.success) {
        if (!same(result.data, yearTrend)) yearTrend = result.data;
        if (user)
          writePageCache<StoredTrend>(user.id, "reports-trend", {
            month,
            data: result.data,
          });
      } else {
        toast.error(result.error || "Failed to load trends");
      }
    } catch (error) {
      // Ignore abort errors
      if (error instanceof Error && error.name === "AbortError") {
        return;
      }
      toast.error("Network error");
    } finally {
      // Only set loading false if not aborted
      if (!signal.aborted) {
        loadingTrends = false;
      }
    }
  }

  function exportCSV() {
    if (!monthlyData.transactions.length) {
      toast.warning("No transactions to export");
      return;
    }

    try {
      const headers = ["Date", "Type", "Category", "Amount", "Description"];
      const rows = monthlyData.transactions.map(
        (t: Record<string, unknown>) => [
          t.txn_date,
          t.type,
          (t.categories as { name?: string })?.name || UNCATEGORIZED_LABEL,
          t.amount,
          t.description || "",
        ],
      );

      const csvContent = [headers, ...rows]
        .map((row) => row.map((field: unknown) => `"${field}"`).join(","))
        .join("\n");

      const blob = new Blob([csvContent], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `transactions_${selectedMonth}.csv`;
      a.click();
      URL.revokeObjectURL(url);

      toast.success("CSV exported successfully!");
    } catch (error) {
      console.error("Export failed:", error);
      toast.error("Failed to export CSV");
    }
  }

  async function exportPDF() {
    if (!monthlyData.transactions.length) {
      toast.warning("No transactions to export");
      return;
    }

    exportingPDF = true;

    try {
      // jsPDF is about 144 KB gzip; load it on click, not with the page
      const { generatePDF } = await import("$lib/services/pdfExport");
      await generatePDF({
        transactions: monthlyData.transactions.map((t) => ({
          date: (t as { txn_date: string }).txn_date,
          category:
            (t as { categories?: { name?: string } }).categories?.name ||
            "Unknown",
          type: (t as { type: "income" | "expense" }).type,
          amount: (t as { amount: number }).amount,
          description: (t as { description?: string }).description,
        })),
        summary: {
          totalIncome: monthlyData.income,
          totalExpense: monthlyData.expense,
          netSavings: monthlyData.income - monthlyData.expense,
          savingsRate:
            monthlyData.income > 0
              ? ((monthlyData.income - monthlyData.expense) /
                  monthlyData.income) *
                100
              : 0,
        },
        period: new Date(
          Number(selectedMonth.slice(0, 4)),
          Number(selectedMonth.slice(5, 7)) - 1,
          1,
        ).toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        }),
        chartElement: chartElement,
        currency: "IDR",
      });

      toast.success("PDF exported successfully!");
    } catch (error) {
      console.error("PDF export error:", error);
      toast.error("Failed to export PDF");
    } finally {
      exportingPDF = false;
    }
  }

  function formatCurrency(amount: number) {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
    }).format(amount);
  }

  async function handleMonthChange() {
    if (!user || loading) return;
    await Promise.all([loadMonthlyData(), loadAISummary()]);
  }

  function setPeriod(period: 3 | 6 | 12) {
    if (selectedPeriod === period || !user || loading) return;
    selectedPeriod = period;
  }
</script>

<svelte:head>
  <title>Reports - CZmoneY</title>
</svelte:head>

<div class="mx-auto max-w-[1040px] space-y-10">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div class="space-y-1">
      <h1 class="text-xl font-semibold tracking-tight">Reports</h1>
      <p class="text-sm text-ink-2">
        Pick a month. Every figure on the page covers that month.
      </p>
    </div>
    <div class="flex gap-2">
      <button
        type="button"
        on:click={exportCSV}
        class="min-h-11 rounded-lg border border-rule-strong px-4 text-sm hover:bg-accent active:scale-[0.98]"
      >
        Export CSV
      </button>
      <button
        type="button"
        on:click={exportPDF}
        disabled={exportingPDF}
        class="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/85 disabled:opacity-40 active:scale-[0.98]"
      >
        {exportingPDF ? "Generating" : "Export PDF"}
      </button>
    </div>
  </header>

  <div class="max-w-xs">
    <label for="month-select" class="mb-1.5 block text-xs text-ink-2"
      >Month</label
    >
    <input
      id="month-select"
      type="month"
      bind:value={selectedMonth}
      on:change={handleMonthChange}
      class="h-11 w-full rounded-lg border border-rule-strong bg-background px-3 text-[15px] text-foreground"
    />
  </div>

  {#if loading}
    <!-- Nothing: reading this device takes a moment, a placeholder would only flash -->
  {:else if dataLoading}
    <div class="grid animate-pulse gap-6" aria-hidden="true">
      <div class="h-24 w-2/3 rounded bg-muted"></div>
      <div class="h-64 rounded bg-muted"></div>
    </div>
  {:else if !monthLoaded}
    <p class="py-16 text-center text-sm text-ink-2">
      Couldn't load this month. Check your connection.
    </p>
    <!-- Its figures are kept on this device -->
    {#if user && selectedMonth === localMonthString()}
      <MonthTargets userId={user.id} />
    {/if}
  {:else}
    <!-- Month totals: one line each, the net is the figure that leads -->
    <section aria-labelledby="h-totals" class="border-t border-border pt-5">
      <h2 id="h-totals" class="pb-4 text-[15px] font-semibold">This month</h2>
      <dl class="grid gap-6 md:grid-cols-3 md:gap-10">
        <div>
          <dt class="text-sm text-ink-2">Income</dt>
          <dd class="amt mt-1 text-[22px] text-blue-text">
            {formatCurrency(monthlyData.income)}
          </dd>
        </div>
        <div>
          <dt class="text-sm text-ink-2">Expense</dt>
          <dd class="amt mt-1 text-[22px]">
            {formatCurrency(monthlyData.expense)}
          </dd>
        </div>
        <div>
          <dt class="text-sm text-ink-2">Net balance</dt>
          <dd
            class="amt mt-1 text-[22px] {monthlyData.balance < 0
              ? 'text-critical'
              : ''}"
          >
            {monthlyData.balance < 0 ? "−" : ""}{formatCurrency(
              Math.abs(monthlyData.balance),
            )}
          </dd>
        </div>
      </dl>
    </section>

    <!-- Targets and insights are about today, so they show for this month only -->
    {#if user && selectedMonth === localMonthString()}
      <MonthTargets userId={user.id} />
      <div class="border-t border-border pt-5">
        <SmartInsights userId={user.id} />
      </div>
    {/if}

    <!-- AI summary -->
    <section aria-labelledby="h-ai" class="border-t border-border pt-5">
      <div class="flex flex-wrap items-baseline justify-between gap-3 pb-4">
        <h2 id="h-ai" class="text-[15px] font-semibold">AI summary</h2>
        <button
          type="button"
          on:click={() => generateAISummary(true)}
          disabled={generatingAI || !monthlyData.transactions.length}
          class="min-h-10 rounded-lg border border-rule-strong px-4 text-sm hover:bg-accent disabled:opacity-40"
        >
          {generatingAI
            ? "Generating"
            : aiSummary
              ? "Refresh"
              : "Generate summary"}
        </button>
      </div>

      {#if aiSummary}
        {#if aiIsStale}
          <p class="mb-3 flex items-center gap-2 text-sm text-warning">
            <i
              class="inline-block size-[9px] bg-warning [clip-path:polygon(50%_4%,100%_96%,0_96%)]"
            ></i>
            Data has changed since this summary. Refresh for updated insights.
          </p>
        {:else if aiGeneratedAt}
          <p class="mb-3 font-mono text-xs text-ink-3">
            Up to date, as of {new Date(aiGeneratedAt).toLocaleString("id-ID", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </p>
        {/if}
        <p class="border-l-2 border-primary pl-4 text-[15px] leading-relaxed">
          {aiSummary}
        </p>
        <!-- prettier-ignore -->
        <p class="mt-4 text-xs text-ink-3">
          Longer descriptions give the AI more to work with. "Bus ticket Jakarta to Bandung" tells it more than "transport".
        </p>
      {:else if !monthlyData.transactions.length}
        <p class="text-sm text-ink-2">
          No transactions this month. Add some to get AI insights.
        </p>
      {:else}
        <p class="text-sm text-ink-2">
          Generate a summary for an AI read on this month's spending.
        </p>
      {/if}
    </section>

    <!-- Category trends -->
    <section aria-labelledby="h-trends" class="border-t border-border pt-5">
      <div class="flex flex-wrap items-baseline justify-between gap-3 pb-4">
        <h2 id="h-trends" class="text-[15px] font-semibold">Category trends</h2>
        <div class="flex gap-1 text-sm" role="group" aria-label="Period">
          {#each [3, 6, 12] as period (period)}
            <button
              type="button"
              aria-pressed={selectedPeriod === period}
              aria-label="{period} months"
              on:click={() => setPeriod(period as 3 | 6 | 12)}
              class="min-h-10 rounded-lg px-3 whitespace-nowrap {selectedPeriod ===
              period
                ? 'bg-blue-wash text-foreground underline decoration-primary underline-offset-4'
                : 'text-ink-2 hover:text-foreground'}"
            >
              <!-- "months" does not fit three times on a Fold cover screen -->
              {period}<span class="max-[21rem]:hidden">&nbsp;months</span><span
                class="min-[21rem]:hidden">&nbsp;mo</span
              >
            </button>
          {/each}
        </div>
      </div>

      {#if loadingTrends}
        <div class="h-96 animate-pulse rounded bg-muted"></div>
      {:else if trendChartData}
        <!-- The height ApexCharts gives itself once it is drawn -->
        <div class="min-h-[415px]">
          <CategoryTrendsChart data={trendChartData} colors={colorMap} />
        </div>
      {:else}
        <p class="py-10 text-center text-sm text-ink-2">
          No expense data for this period.
        </p>
      {/if}
    </section>

    <!-- Expense split -->
    {#if categoryData.length > 0}
      <section aria-labelledby="h-split" class="border-t border-border pt-5">
        <h2 id="h-split" class="pb-4 text-[15px] font-semibold">
          Expense by category
        </h2>
        <div bind:this={chartElement}>
          <CategoryChart categories={expenseSlices} colors={colorMap} />
        </div>
        <ul class="mt-6">
          {#each categoryData as category (category.name)}
            <li
              class="flex items-baseline justify-between gap-4 border-t border-border py-3"
            >
              <span class="min-w-0 truncate text-[15px]">{category.name}</span>
              <span class="amt shrink-0 text-[15px]"
                >{formatCurrency(category.amount)}</span
              >
            </li>
          {/each}
        </ul>
      </section>
    {:else}
      <p class="border-t border-border pt-8 text-center text-sm text-ink-2">
        No expense data for this month.
      </p>
    {/if}
  {/if}
</div>
