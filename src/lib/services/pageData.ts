import { getAccessToken, supabase } from "$lib/services/supabase";
import {
  peekPageCache,
  readPageCache,
  writePageCache,
} from "$lib/stores/pageCache";
import { localDateString, localMonthString } from "$lib/utils/localDate";

// What Reports, Budgets and Settings ask the server for. The pages use these
// themselves, and Month runs them ahead with preparePages(), so the first visit
// after signing in opens filled as well. A failed read gives undefined.

async function getJson(path: string) {
  try {
    const { token } = await getAccessToken();
    if (!token) return undefined;
    const response = await fetch(path, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return response.ok ? await response.json() : undefined;
  } catch (error) {
    console.error(`Failed to load ${path}:`, error);
    return undefined;
  }
}

/* ---- Reports ---- */

export type Year = {
  /** YYYY-MM, oldest first */
  months: string[];
  income: number[];
  categories: Array<{ name: string; amounts: number[] }>;
};

/** Income and expense per category for the 12 months up to `last` */
export async function fetchYear(last: string): Promise<Year | undefined> {
  return (await getJson(`/api/reports/category-trends?month=${last}`))?.data;
}

export type Summary = {
  summary: string;
  generatedAt: string | null;
  isStale: boolean;
};

/** The saved AI summary of a month, null when none was written yet */
export async function fetchSummary(
  month: string,
): Promise<Summary | null | undefined> {
  const data = await getJson(`/api/ai-summary?month=${month}&lookback=3`);
  if (!data) return undefined;
  return data.summary
    ? {
        summary: data.summary,
        generatedAt: data.generated_at,
        isStale: data.is_stale || false,
      }
    : null;
}

export type Insight = {
  type: string;
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  message: string;
  data: Record<string, unknown>;
};

export async function fetchInsights(): Promise<Insight[] | undefined> {
  const data = await getJson(`/api/insights?today=${localDateString()}`);
  return data && (data.insights ?? []);
}

export type Figures = {
  profile: { monthly_income: number; savings_target: number };
  ytd: { current: number; previous: number } | null;
  fourPercent: {
    target: number;
    snapshot: { amount: number; as_of: string } | null;
  } | null;
};

/** The figures under Targets, besides the month itself. Those that failed are null. */
export async function fetchFigures(
  userId: string,
  now = new Date(),
): Promise<{ [K in keyof Figures]: Figures[K] | null }> {
  const [year, month, date] = [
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
  const [profile, ytdNow, ytdPrevious, lastYear, latest] = await Promise.all([
    supabase
      .from("profiles")
      .select("monthly_income, savings_target")
      .eq("id", userId)
      .maybeSingle(),
    expenseBetween(new Date(year, 0, 1), now),
    expenseBetween(new Date(year - 1, 0, 1), new Date(year - 1, month, date)),
    // Trailing 12 months: the day after this date last year, through today
    expenseBetween(new Date(year - 1, month, date + 1), now),
    supabase
      .from("investment_snapshots")
      .select("amount, as_of")
      .eq("user_id", userId)
      .order("as_of", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  // Missing RPC (SQL not run yet) hides the line instead of breaking the page
  const ytdError = ytdNow.error ?? ytdPrevious.error;
  if (ytdError) console.warn("YTD unavailable:", ytdError);
  const fourPercentError = lastYear.error ?? latest.error;
  if (fourPercentError) console.warn("4% rule unavailable:", fourPercentError);

  return {
    profile: profile.error
      ? null
      : (profile.data ?? { monthly_income: 0, savings_target: 0 }),
    ytd: ytdError
      ? null
      : {
          current: Number(ytdNow.data ?? 0),
          previous: Number(ytdPrevious.data ?? 0),
        },
    // The target is 25 x the last 12 months of expenses
    fourPercent: fourPercentError
      ? null
      : {
          target: Number(lastYear.data ?? 0) * 25,
          snapshot: latest.data
            ? { amount: Number(latest.data.amount), as_of: latest.data.as_of }
            : null,
        },
  };
}

/** Whether nothing failed, so it may replace what this device kept */
export const isWhole = (
  figures: Awaited<ReturnType<typeof fetchFigures>>,
): figures is Figures =>
  Boolean(figures.profile && figures.ytd && figures.fourPercent);

/* ---- Budgets ---- */

export type BudgetCategory = { id: string; name: string; archived?: boolean };
export type Budget = {
  category_id: string;
  monthly_limit: number;
  alert_threshold: number;
  categories: { name: string } | null;
};
export type Budgets = { categories: BudgetCategory[]; budgets: Budget[] };

export async function fetchBudgets(
  userId: string,
): Promise<Budgets | undefined> {
  const [categories, budgets] = await Promise.all([
    supabase
      .from("categories")
      .select("id, name, archived")
      .eq("user_id", userId)
      .eq("type", "expense")
      .order("name"),
    supabase
      .from("budgets")
      .select("category_id, monthly_limit, alert_threshold, categories(name)")
      .eq("user_id", userId),
  ]);
  if (!categories.data || !budgets.data) return undefined;
  return {
    categories: categories.data,
    budgets: budgets.data as unknown as Budget[],
  };
}

/* ---- Settings ---- */

export type Profile = {
  full_name: string;
  monthly_income: string;
  savings_target: string;
  preferred_currency: string;
};
export type Snapshot = { id: string; as_of: string; amount: number };
export type Settings = { profile: Profile; snapshots: Snapshot[] };

/** The profile as the form shows it, empty when there is no row yet */
export async function fetchProfile(
  userId: string,
): Promise<Profile | undefined> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();
  // PGRST116: no row
  if (error && error.code !== "PGRST116") return undefined;
  return {
    full_name: data?.full_name || "",
    monthly_income: data?.monthly_income || "",
    savings_target: data?.savings_target || "",
    preferred_currency: data?.preferred_currency || "IDR",
  };
}

export async function fetchSnapshots(
  userId: string,
): Promise<Snapshot[] | undefined> {
  const { data } = await supabase
    .from("investment_snapshots")
    .select("id, as_of, amount")
    .eq("user_id", userId)
    .order("as_of", { ascending: false });
  return data ?? undefined;
}

/* ---- ahead of the first visit ---- */

/** What is being read ahead now, by user and name */
const ahead: Record<string, Promise<void>> = {};

/**
 * Reads what this device does not have yet of the other pages, for their first
 * visit. `only` limits it to these names. A read that is already on its way is
 * waited for, not repeated.
 */
export async function preparePages(userId: string, only?: string[]) {
  if (!navigator.onLine) return;
  const month = localMonthString();
  const pages: Record<string, () => Promise<unknown>> = {
    [`reports-year:${month}`]: () => fetchYear(month),
    [`reports-ai:${month}`]: () => fetchSummary(month),
    [`insights:${month}`]: fetchInsights,
    targets: async () => {
      const figures = await fetchFigures(userId);
      return isWhole(figures) ? figures : undefined;
    },
    budgets: () => fetchBudgets(userId),
    settings: async () => {
      const [profile, snapshots] = await Promise.all([
        fetchProfile(userId),
        fetchSnapshots(userId),
      ]);
      return profile && snapshots && { profile, snapshots };
    },
  };
  const prepare = async (name: string) => {
    if ((await readPageCache(userId, name)) !== undefined) return;
    const data = await pages[name]();
    // The page may have been opened, and changed, in the meantime
    if (data === undefined || peekPageCache(userId, name) !== undefined) return;
    writePageCache(userId, name, data);
  };
  await Promise.all(
    (only ?? Object.keys(pages)).map((name) => {
      const key = `${userId}:${name}`;
      return (ahead[key] ??= prepare(name).finally(() => delete ahead[key]));
    }),
  );
}
