import { json } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";
import { createClient } from "@supabase/supabase-js";
import { env } from "$env/dynamic/private";
import { checkRateLimit } from "$lib/security/ratelimit";
import type { Database } from "$lib/types/database";
import {
  localMonthString,
  monthEndDateString,
  parseLocalDate,
} from "$lib/utils/localDate";

const supabaseUrl = env.VITE_SUPABASE_URL;
const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY;

let supabase: ReturnType<typeof createClient<Database>> | null = null;

if (supabaseUrl && supabaseKey) {
  supabase = createClient<Database>(supabaseUrl, supabaseKey);
}

export const GET: RequestHandler = async ({ request }) => {
  const clientIP = request.headers.get("x-forwarded-for") || "anonymous";
  const rateLimitResult = await checkRateLimit(`category-trends:${clientIP}`);
  if (!rateLimitResult.success) {
    return json({ error: "Too many requests" }, { status: 429 });
  }

  if (!supabase) {
    return json({ error: "Service unavailable" }, { status: 503 });
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  const token = authHeader.replace("Bearer ", "");
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(token);

  if (authError || !user) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // Last month of the year, sent by the browser as ?month=YYYY-MM. Vercel
    // runs in UTC, so its own month lags Jakarta by 7 hours on the 1st.
    const url = new URL(request.url);
    const endMonth =
      parseLocalDate(url.searchParams.get("month")) ?? new Date();
    const months: string[] = [];
    for (let i = 11; i >= 0; i--) {
      months.push(
        localMonthString(
          new Date(endMonth.getFullYear(), endMonth.getMonth() - i, 1),
        ),
      );
    }
    const rows = await readRows(
      user.id,
      `${months[0]}-01`,
      monthEndDateString(endMonth.getFullYear(), endMonth.getMonth() + 1),
    );

    return json({ success: true, data: totalsPerMonth(rows, months) });
  } catch (error) {
    console.error("Category trends error:", error);
    return json(
      {
        error: "Failed to fetch category trends",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
};

type Row = {
  type: string;
  amount: number;
  txn_date: string;
  categories: { name: string } | null;
};

/** Every row of the year. Supabase gives at most 1000 per request. */
async function readRows(userId: string, from: string, to: string) {
  const rows: Row[] = [];
  for (;;) {
    const { data, count, error } = await supabase!
      .from("transactions")
      .select("type, amount, txn_date, categories(name)", { count: "exact" })
      .eq("user_id", userId)
      .gte("txn_date", from)
      .lte("txn_date", to)
      .order("id")
      .range(rows.length, rows.length + 999)
      .returns<Row[]>();
    if (error) throw error;
    rows.push(...data);
    if (data.length === 0 || rows.length >= (count ?? 0)) return rows;
  }
}

/** Income per month, and expense per category per month */
function totalsPerMonth(rows: Row[], months: string[]) {
  const income: number[] = months.map(() => 0);
  const categories = new Map<string, number[]>();
  for (const { type, amount, txn_date, categories: category } of rows) {
    const i = months.indexOf(txn_date.slice(0, 7));
    if (i === -1) continue;
    if (type === "income") {
      income[i] += amount;
      continue;
    }
    const name = category?.name ?? "No Category";
    if (!categories.has(name)) categories.set(name, Array(12).fill(0));
    categories.get(name)![i] += amount;
  }
  return {
    months,
    income,
    categories: [...categories].map(([name, amounts]) => ({ name, amounts })),
  };
}
