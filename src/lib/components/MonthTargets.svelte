<script lang="ts">
  import { onMount } from "svelte";
  import { resolve } from "$app/paths";
  import { supabase } from "$lib/services/supabase";
  import {
    dayTotals,
    fetchMonth,
    mergeMonth,
    peekMonth,
    type MonthRow,
  } from "$lib/services/monthData";
  import { listPendingTransactions } from "$lib/services/sync";
  import { peekPageCache, writePageCache } from "$lib/stores/pageCache";
  import { localDateString, localMonthString } from "$lib/utils/localDate";

  export let userId: string;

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

  // Reports has read what this device kept, so the section is there at once
  let balance = balanceOf(peekMonth(userId, month), []);
  let { profile, ytd, fourPercent } = peekPageCache<Figures>(
    userId,
    "targets",
  ) ?? {
    profile: { monthly_income: 0, savings_target: 0 },
    ytd: null,
    fourPercent: null,
  };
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

  onMount(() => {
    void load();
    const reload = () => void load();
    window.addEventListener("transactionUpdated", reload);
    return () => window.removeEventListener("transactionUpdated", reload);
  });

  function balanceOf(
    rows: MonthRow[] | null | undefined,
    queue: Awaited<ReturnType<typeof listPendingTransactions>>,
  ) {
    if (!rows) return null;
    const days = dayTotals(month, mergeMonth(month, userId, rows, queue, []));
    const income = days.reduce((sum, d) => sum + d.income, 0);
    const expense = days.reduce((sum, d) => sum + d.spent, 0);
    return { income, expense, total: income - expense };
  }

  async function showBalance(rows: MonthRow[] | null | undefined) {
    if (rows) balance = balanceOf(rows, await listPendingTransactions());
  }

  async function load() {
    await showBalance(peekMonth(userId, month));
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

    await showBalance(rows);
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
    writePageCache<Figures>(userId, "targets", { profile, ytd, fourPercent });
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
  <section class="pt-10" aria-labelledby="h-targets">
    <h2 id="h-targets" class="flex min-h-11 items-center text-xl font-semibold">
      Targets
    </h2>
    <dl class="space-y-4">
      {#if profile.savings_target > 0 && balance.income > 0}
        <div>
          <dt>Saved this month</dt>
          <dd class="amt">
            {balance.total < 0 ? "−" : ""}{formatFigure(balance.total)}
          </dd>
          <dd class="more">
            {formatPct(savingsPct)} of your {formatFigure(
              profile.savings_target,
            )} target
          </dd>
        </div>
      {/if}
      {#if profile.monthly_income > 0}
        <div>
          <dt>Spent of monthly income</dt>
          <dd class="amt" class:text-warning={spendingAhead}>
            {formatPct(spentPct)}
          </dd>
          <dd class="more">
            {formatFigure(balance.expense)} of {formatFigure(
              profile.monthly_income,
            )}, {#if spendingAhead}<span class="text-warning"
                ><i></i>faster than the month</span
              >{:else}{formatPct(pacePct)} of the month gone{/if}
          </dd>
        </div>
      {/if}
      {#if ytd}
        <div>
          <dt>
            Spent this year<button
              type="button"
              class="info"
              aria-label="How expense this year is counted"
              aria-expanded={showYtdNote}
              aria-controls="ytd-note"
              on:click={() => (showYtdNote = !showYtdNote)}
              ><svg viewBox="0 0 24 24" aria-hidden="true"
                ><circle cx="12" cy="12" r="10" /><path
                  d="M12 16v-4M12 8h.01"
                /></svg
              ></button
            >
          </dt>
          <dd class="amt">{formatFigure(ytd.current)}</dd>
          <dd class="more">
            {formatFigure(ytd.previous)} in the same period last year
          </dd>
          {#if showYtdNote}
            <!-- prettier-ignore -->
            <dd id="ytd-note" class="more">All expenses from 1 January to today, next to 1 January to the same date last year.</dd>
          {/if}
        </div>
      {/if}
      {#if fourPercent}
        <div>
          <dt>
            4% rule target<button
              type="button"
              class="info"
              aria-label="What the 4% rule target means"
              aria-expanded={showFourPercentNote}
              aria-controls="four-percent-note"
              on:click={() => (showFourPercentNote = !showFourPercentNote)}
              ><svg viewBox="0 0 24 24" aria-hidden="true"
                ><circle cx="12" cy="12" r="10" /><path
                  d="M12 16v-4M12 8h.01"
                /></svg
              ></button
            >
          </dt>
          <dd class="amt">{formatFigure(fourPercent.target)}</dd>
          <dd class="more">
            {#if fourPercent.snapshot}
              {formatFigure(fourPercent.snapshot.amount)} invested on {formatShortDate(
                fourPercent.snapshot.as_of,
              )}{fourPercentPct === null
                ? ""
                : `, ${formatPct(fourPercentPct)} of it`}
            {:else}
              <a
                href={resolve("/settings")}
                data-sveltekit-preload-data
                class="text-blue-text underline underline-offset-4"
                >Add invested assets</a
              > to track progress.
            {/if}
          </dd>
          {#if showFourPercentNote}
            <!-- prettier-ignore -->
            <dd id="four-percent-note" class="more">Invested assets that would let you withdraw 4% a year to cover what you spent in the last 12 months. It is 25 × Rp {formatFigure(Math.round(fourPercent.target / 25))}, your expenses over the last 12 months. Progress uses the latest invested assets entry in Settings.</dd>
          {/if}
        </div>
      {/if}
    </dl>
  </section>
{/if}

<style>
  dl > div {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    column-gap: 12px;
  }

  .more {
    max-width: 65ch;
    flex-basis: 100%;
    color: var(--color-ink-2);
    font-size: 15px;
  }

  .more i {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 6px;
    background: currentColor;
    clip-path: polygon(50% 4%, 100% 96%, 0 96%);
  }

  .info {
    display: inline-grid;
    width: 44px;
    height: 44px;
    margin: -12px -8px -12px -4px;
    place-items: center;
    vertical-align: middle;
    color: var(--color-ink-2);
  }

  .info[aria-expanded="true"] {
    color: var(--color-blue-text);
  }

  .info svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
