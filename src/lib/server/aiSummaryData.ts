import { createHash } from "node:crypto";

// Data for the AI monthly summary, kept apart from the endpoint so it can be
// checked without calling Gemini.

export type SummaryTxn = {
  id: string;
  txn_date: string;
  type: string;
  amount: number | string;
  description: string | null;
  categories: { name: string } | null;
};

export const AI_SUMMARY_SYSTEM_PROMPT = `You write a short monthly spending summary for a personal finance app.
Tone: friendly and plain, like a helpful friend. No slang, no emojis, no markdown, no em dashes.
Start directly with how the month went. No greeting or introduction.
Use only the numbers in DATA, exactly as written. Never calculate new numbers.
Mention income, expense, and at least one transaction amount.
In top_expenses, total is the sum of all transactions with that description this month and times is how many there were.
Write 3 to 4 sentences, under 80 words: how the month went overall, what took the most money (name the actual transaction descriptions), and one concrete suggestion for next month.
If a large expense looks one-off (a holiday, a gift, a medical bill, a repair), say so instead of calling it overspending, and do not suggest saving for an event that has already passed.

Example of the expected shape:
In May 2026 you earned Rp 7.500.000 and spent Rp 5.900.000, keeping Rp 1.600.000. Food took the most at Rp 2.300.000, with Kopi kantor alone adding up to Rp 640.000. The Rp 900.000 Servis motor looks like a one-off repair. Next month, try bringing coffee from home a few days a week to bring Food closer to your usual level.`;

const idr = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const rupiah = (n: number) =>
  `${n < 0 ? "-" : ""}Rp ${idr.format(Math.abs(Math.round(n)))}`;

function change(current: number, previous: number) {
  if (previous === 0) return current === 0 ? "both zero" : "nothing to compare";
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return "about the same";
  return `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}%`;
}

/** The selected month first, then the months before it, as YYYY-MM */
export function monthKeys(month: string, lookback: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  return Array.from({ length: lookback }, (_, i) => {
    const d = new Date(year, monthNumber - 1 - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}

/** Changes whenever a transaction the summary uses is added, removed or edited, or its category is renamed */
export function dataHash(txns: SummaryTxn[]) {
  const rows = txns
    .map((t) =>
      [
        t.id,
        t.txn_date,
        t.type,
        Number(t.amount),
        t.categories?.name ?? "",
        t.description ?? "",
      ].join("|"),
    )
    .sort();
  return createHash("sha256").update(rows.join("\n")).digest("hex");
}

/** null when the selected month has no transactions */
export function buildSummaryData(
  month: string,
  lookback: number,
  txns: SummaryTxn[],
) {
  const months = monthKeys(month, lookback).map((key) => {
    const rows = txns.filter((t) => t.txn_date.startsWith(key));
    const expenseRows = rows.filter((t) => t.type === "expense");
    const income = rows
      .filter((t) => t.type === "income")
      .reduce((s, t) => s + Number(t.amount), 0);
    const expense = expenseRows.reduce((s, t) => s + Number(t.amount), 0);
    const categories: Record<string, number> = {};
    for (const t of expenseRows) {
      const name = t.categories?.name ?? "No category";
      categories[name] = (categories[name] ?? 0) + Number(t.amount);
    }
    return { income, expense, categories, count: rows.length, expenseRows };
  });

  const [current, previous] = months;
  if (current.count === 0) return null;

  const earlier = months.slice(1).filter((m) => m.count > 0);
  const earlierAverage = (pick: (m: (typeof months)[number]) => number) =>
    earlier.reduce((s, m) => s + pick(m), 0) / earlier.length;
  const hasPrevious = previous !== undefined && previous.count > 0;
  const [year, monthNumber] = month.split("-").map(Number);

  return {
    month: new Date(year, monthNumber - 1, 1).toLocaleString("en-US", {
      month: "long",
      year: "numeric",
    }),
    transactions: current.count,
    income: rupiah(current.income),
    expense: rupiah(current.expense),
    net: rupiah(current.income - current.expense),
    income_vs_last_month: hasPrevious
      ? `${change(current.income, previous.income)} (last month ${rupiah(previous.income)})`
      : "no transactions last month",
    expense_vs_last_month: hasPrevious
      ? `${change(current.expense, previous.expense)} (last month ${rupiah(previous.expense)})`
      : "no transactions last month",
    expense_vs_earlier_average: earlier.length
      ? change(
          current.expense,
          earlierAverage((m) => m.expense),
        )
      : "no earlier months",
    top_categories: Object.entries(current.categories)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, amount]) => ({
        name,
        amount: rupiah(amount),
        vs_earlier_average: earlier.length
          ? change(
              amount,
              earlierAverage((m) => m.categories[name] ?? 0),
            )
          : "no earlier months",
      })),
    top_expenses: Object.values(
      current.expenseRows.reduce<
        Record<
          string,
          {
            description: string;
            category: string;
            total: number;
            times: number;
          }
        >
      >((groups, t) => {
        const description = t.description?.trim() || "No description";
        const category = t.categories?.name ?? "No category";
        const key = `${description.toLowerCase()}|${category}`;
        groups[key] ??= { description, category, total: 0, times: 0 };
        groups[key].total += Number(t.amount);
        groups[key].times += 1;
        return groups;
      }, {}),
    )
      .sort((a, b) => b.total - a.total)
      .slice(0, 5)
      .map((g) => ({
        description: g.description,
        category: g.category,
        total: rupiah(g.total),
        times: g.times,
      })),
  };
}
