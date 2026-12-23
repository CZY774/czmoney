<script lang="ts">
  import { onMount } from "svelte";
  import { get, set } from "idb-keyval";
  import { resolve } from "$app/paths";
  import { supabase } from "$lib/services/supabase";
  import {
    dayTotals,
    fetchMonth,
    mergeMonth,
    readMonth,
    type MonthRow,
  } from "$lib/services/monthData";
  import { listPendingTransactions } from "$lib/services/sync";
  import { localDateString, localMonthString } from "$lib/utils/localDate";

  // This month against the targets from Settings, expense this year, and the 4%
  // rule. Loads its own numbers and keeps the last ones for offline visits.

  type Figures = {
    profile: { monthly_income: number; savings_target: number };
    ytd: { current: number; previous: number } | null;
    fourPercent: {
      target: number;
      snapshot: { amount: number; as_of: string } | null;
    } | null;
  };

  const now = new Date();
  const month = localMonthString(now);
  const dayOfMonth = now.getDate();
  const daysInMonth = new Date(
    now.getFullYear(),
    now.getMonth() + 1,
    0,
  ).getDate();
  const pacePct = (dayOfMonth / daysInMonth) * 100;

  let balance: { income: number; expense: number; total: number } | null = null;
  let profile: Figures["profile"] = { monthly_income: 0, savings_target: 0 };
  let ytd: Figures["ytd"] = null;
  let fourPercent: Figures["fourPercent"] = null;
  // Explanation notes; each toggles on its own
  let showYtdNote = false;
  let showFourPercentNote = false;

  $: savingsPct =
    balance && profile.savings_target > 0
      ? Math.min(
          100,
          Math.max(0, (balance.total / profile.savings_target) * 100),
        )
      : 0;
  $: spentPct =
    balance && profile.monthly_income > 0
      ? Math.max(0, (balance.expense / profile.monthly_income) * 100)
      : 0;
  $: spendingAhead = spentPct > pacePct;
  $: fourPercentPct =
    fourPercent?.snapshot && fourPercent.target > 0
      ? (fourPercent.snapshot.amount / fourPercent.target) * 100
      : null;
  $: keptPct =
    balance && balance.income > 0
      ? Math.min(100, Math.max(0, (balance.total / balance.income) * 100))
      : 0;

  onMount(() => {
    void load();
    const reload = () => void load();
    window.addEventListener("transactionUpdated", reload);
    return () => window.removeEventListener("transactionUpdated", reload);
  });

  async function showBalance(userId: string, rows: MonthRow[] | null) {
    if (!rows) return;
    const queue = await listPendingTransactions();
    const days = dayTotals(month, mergeMonth(month, userId, rows, queue, []));
    const income = days.reduce((sum, d) => sum + d.income, 0);
    const expense = days.reduce((sum, d) => sum + d.spent, 0);
    balance = { income, expense, total: income - expense };
  }

  async function load() {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId) return;
    const key = `targets:${userId}`;

    if (!balance) {
      await showBalance(userId, (await readMonth(userId, month)) ?? null);
      try {
        const stored = await get<Figures>(key);
        if (stored) ({ profile, ytd, fourPercent } = stored);
      } catch {
        // Storage unavailable: wait for the network
      }
    }
    if (!navigator.onLine) return;

    const [year, monthIndex, date] = [
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ];
    // The sums run in Postgres, not in the browser
    const expenseBetween = (from: Date, to: Date) =>
      supabase.rpc("expense_total", {
        p_from: localDateString(from),
        p_to: localDateString(to),
      });
    const [rows, profileResult, ytdNow, ytdPrevious, lastYear, latest] =
      await Promise.all([
        fetchMonth(userId, month),
        supabase
          .from("profiles")
          .select("monthly_income, savings_target")
          .eq("id", userId)
          .maybeSingle(),
        expenseBetween(new Date(year, 0, 1), now),
        expenseBetween(
          new Date(year - 1, 0, 1),
          new Date(year - 1, monthIndex, date),
        ),
        // Trailing 12 months: the day after this date last year, through today
        expenseBetween(new Date(year - 1, monthIndex, date + 1), now),
        supabase
          .from("investment_snapshots")
          .select("amount, as_of")
          .eq("user_id", userId)
          .order("as_of", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    await showBalance(userId, rows);
    if (profileResult.data) profile = profileResult.data;

    // Missing RPC (SQL not run yet) hides the line instead of breaking the page
    if (ytdNow.error || ytdPrevious.error) {
      console.warn("YTD unavailable:", ytdNow.error ?? ytdPrevious.error);
      ytd = null;
    } else {
      ytd = {
        current: Number(ytdNow.data ?? 0),
        previous: Number(ytdPrevious.data ?? 0),
      };
    }

    // 4% rule: target is 25 x the last 12 months of expenses
    if (lastYear.error || latest.error) {
      console.warn("4% rule unavailable:", lastYear.error ?? latest.error);
      fourPercent = null;
    } else {
      fourPercent = {
        target: Number(lastYear.data ?? 0) * 25,
        snapshot: latest.data
          ? { amount: Number(latest.data.amount), as_of: latest.data.as_of }
          : null,
      };
    }

    if (profileResult.error || ytdNow.error || lastYear.error) return;
    try {
      await set(key, { profile, ytd, fourPercent } satisfies Figures);
    } catch {
      // Storage unavailable: the figures still show for this visit
    }
  }

  function formatFigure(amount: number) {
    return new Intl.NumberFormat("id-ID").format(Math.abs(amount));
  }

  function formatShortDate(key: string) {
    return new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
  }

  function formatPct(value: number) {
    return `${Math.round(value)}%`;
  }
</script>

{#if balance}
  <section aria-labelledby="h-targets" class="border-t border-border pt-5">
    <h2 id="h-targets" class="pb-4 text-[15px] font-semibold">Targets</h2>
    <div class="grid gap-7 md:grid-cols-2 md:gap-10">
      {#if profile.savings_target > 0}
        <div>
          <div class="flex items-baseline justify-between gap-3">
            <span class="text-sm text-ink-2">Savings target</span>
            <span class="amt text-[22px] leading-none"
              >{formatPct(savingsPct)}</span
            >
          </div>
          <div
            class="mt-3 h-1.5 rounded-sm bg-blue-track"
            role="img"
            aria-label="{formatPct(savingsPct)} of savings target"
          >
            <i
              class="block h-full rounded-r-sm bg-primary"
              style="width: {savingsPct}%"
            ></i>
          </div>
          <p
            class="mt-2 flex flex-wrap justify-between gap-x-3 font-mono text-xs text-ink-3"
          >
            <span
              >Rp {formatFigure(balance.total)} of Rp {formatFigure(
                profile.savings_target,
              )}</span
            >
            <span
              >Rp {formatFigure(
                Math.max(0, profile.savings_target - balance.total),
              )} to go</span
            >
          </p>
        </div>
      {/if}

      {#if profile.monthly_income > 0}
        <div>
          <div class="flex items-baseline justify-between gap-3">
            <span class="text-sm text-ink-2">Spent of monthly income</span>
            <span
              class="amt text-[22px] leading-none {spendingAhead
                ? 'text-warning'
                : ''}">{formatPct(spentPct)}</span
            >
          </div>
          <div
            class="relative mt-3 h-1.5 rounded-sm {spendingAhead
              ? 'bg-warning-track'
              : 'bg-blue-track'}"
            role="img"
            aria-label="{formatPct(
              spentPct,
            )} of monthly income spent, {formatPct(pacePct)} of the month gone"
          >
            <i
              class="block h-full rounded-r-sm {spendingAhead
                ? 'bg-warning'
                : 'bg-primary'}"
              style="width: {Math.min(100, spentPct)}%"
            ></i>
            <b
              class="absolute -top-1 -bottom-1 w-0.5 -ml-px rounded-full bg-foreground shadow-[0_0_0_2px_var(--color-background)]"
              style="left: {pacePct}%"
              title="Today, day {dayOfMonth} of {daysInMonth}"
            ></b>
          </div>
          <p
            class="mt-2 flex flex-wrap justify-between gap-x-3 font-mono text-xs text-ink-3"
          >
            <span
              >Rp {formatFigure(balance.expense)} of Rp {formatFigure(
                profile.monthly_income,
              )}</span
            >
            <span class="inline-flex items-center gap-2">
              {#if spendingAhead}
                <i
                  class="inline-block size-[9px] bg-warning [clip-path:polygon(50%_4%,100%_96%,0_96%)]"
                ></i>Faster than the month
              {:else}
                {formatPct(pacePct)} of the month gone
              {/if}
            </span>
          </p>
        </div>
      {/if}
    </div>
    <dl class="mt-6 grid gap-2.5">
      {#if ytd}
        <div class="flex flex-wrap items-baseline gap-x-2.5">
          <dt class="text-sm text-ink-2">
            Expense this year<button
              type="button"
              class="-my-1.5 ml-0.5 inline-grid size-6 align-middle place-items-center rounded {showYtdNote
                ? 'text-blue-text'
                : 'text-ink-3 hover:text-foreground'}"
              aria-label="How expense this year is counted"
              aria-expanded={showYtdNote}
              aria-controls="ytd-note"
              on:click={() => (showYtdNote = !showYtdNote)}
              ><svg
                class="size-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                ><circle cx="12" cy="12" r="10" /><path
                  d="M12 16v-4M12 8h.01"
                /></svg
              ></button
            >
          </dt>
          <i
            class="min-w-3 flex-1 -translate-y-1 border-b border-dotted border-rule-strong"
          ></i>
          <dd class="amt text-[15px]">Rp {formatFigure(ytd.current)}</dd>
          {#if showYtdNote}
            <!-- prettier-ignore -->
            <dd id="ytd-note" class="mt-1 basis-full max-w-prose text-xs leading-relaxed text-ink-3">All expenses from 1 January to today. The line below covers 1 January to the same date last year.</dd>
          {/if}
        </div>
      {/if}
      {#if fourPercent}
        <div class="flex flex-wrap items-baseline gap-x-2.5">
          <dt class="text-sm text-ink-2">
            4% rule target<button
              type="button"
              class="-my-1.5 ml-0.5 inline-grid size-6 align-middle place-items-center rounded {showFourPercentNote
                ? 'text-blue-text'
                : 'text-ink-3 hover:text-foreground'}"
              aria-label="What the 4% rule target means"
              aria-expanded={showFourPercentNote}
              aria-controls="four-percent-note"
              on:click={() => (showFourPercentNote = !showFourPercentNote)}
              ><svg
                class="size-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                ><circle cx="12" cy="12" r="10" /><path
                  d="M12 16v-4M12 8h.01"
                /></svg
              ></button
            >
          </dt>
          <i
            class="min-w-3 flex-1 -translate-y-1 border-b border-dotted border-rule-strong"
          ></i>
          <dd class="amt text-[15px]">
            Rp {formatFigure(fourPercent.target)}
          </dd>
          {#if showFourPercentNote}
            <!-- prettier-ignore -->
            <dd id="four-percent-note" class="mt-1 basis-full max-w-prose text-xs leading-relaxed text-ink-3">Invested assets that would let you withdraw 4% a year to cover what you spent in the last 12 months. It is 25 × Rp {formatFigure(Math.round(fourPercent.target / 25))}, your expenses over the last 12 months. Progress uses the latest invested assets entry in Settings.</dd>
          {/if}
        </div>
      {/if}
    </dl>
    {#if balance.income > 0}
      <div
        class="mt-6 flex h-2 gap-0.5"
        role="img"
        aria-label="{formatPct(keptPct)} of income kept, {formatPct(
          100 - keptPct,
        )} spent"
      >
        <i
          class="block h-full rounded-l-sm bg-primary"
          style="width: {keptPct}%"
        ></i>
        <i class="block h-full flex-1 rounded-r-sm bg-spent"></i>
      </div>
      <p
        class="mt-2 flex flex-wrap justify-between gap-x-3 font-mono text-xs text-ink-3"
      >
        <span class="inline-flex items-center gap-2"
          ><i class="size-2 rounded-sm bg-primary"></i>{formatPct(keptPct)} of income
          kept</span
        >
        <span class="inline-flex items-center gap-2"
          ><i class="size-2 rounded-sm bg-spent"></i>{formatPct(100 - keptPct)} spent</span
        >
      </p>
    {/if}

    {#if ytd}
      <p class="mt-4 font-mono text-xs text-ink-3">
        Same period last year Rp {formatFigure(ytd.previous)}
      </p>
    {/if}

    {#if fourPercent}
      {#if fourPercent.snapshot}
        <!-- prettier-ignore -->
        <p class="mt-2 font-mono text-xs text-ink-3">
                {fourPercentPct !== null ? `${formatPct(fourPercentPct)} of target, ` : ""}Rp {formatFigure(fourPercent.snapshot.amount)} invested as of {formatShortDate(fourPercent.snapshot.as_of)}
              </p>
      {:else}
        <p class="mt-2 text-sm text-ink-2">
          <a
            href={resolve("/settings")}
            data-sveltekit-preload-data
            class="text-blue-text underline-offset-4 hover:underline"
            >Add invested assets</a
          > to track progress.
        </p>
      {/if}
    {/if}
  </section>
{/if}
