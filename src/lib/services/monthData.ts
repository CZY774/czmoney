import { del, get, keys, set } from "idb-keyval";
import { supabase } from "$lib/services/supabase";
import { clearPageCache } from "$lib/stores/pageCache";
import { monthEndDateString } from "$lib/utils/localDate";

// One month of transactions, per user, kept in memory for instant revisits and
// in IndexedDB for offline use. Stored rows are server rows only: queued and
// unsaved changes are laid on top by mergeMonth().

export type MonthRow = {
  id: string;
  user_id?: string;
  txn_date: string;
  category_id?: string | null;
  type: string;
  amount: number;
  description?: string | null;
  created_at?: string;
  categories?: { name: string } | null;
  // Set by mergeMonth(), never stored
  notSynced?: boolean;
  saving?: boolean;
};

/** A change made on this page that the server has not answered yet */
export type LocalChange = {
  id: string;
  action: "create" | "update" | "delete";
  row?: MonthRow;
};

type QueuedChange = {
  id: string;
  action: "create" | "update" | "delete";
  data: Record<string, unknown>;
  timestamp: number;
};

const PREFIX = "month:";
const keyOf = (userId: string, month: string) => `${PREFIX}${userId}:${month}`;
const memory = new Map<string, MonthRow[]>();
// Goes up at sign-out, so a read still on its way does not store rows afterwards
let session = 0;

/** Rows already in memory, for a first paint without waiting */
export function peekMonth(userId: string, month: string) {
  return memory.get(keyOf(userId, month));
}

export async function readMonth(userId: string, month: string) {
  const key = keyOf(userId, month);
  const inMemory = memory.get(key);
  if (inMemory) return inMemory;
  try {
    const stored = await get<MonthRow[]>(key);
    if (stored) memory.set(key, stored);
    return stored;
  } catch {
    return undefined;
  }
}

async function writeRows(key: string, rows: MonthRow[]) {
  memory.set(key, rows);
  try {
    await set(key, rows);
  } catch {
    // Storage unavailable: the rows still show for this visit
  }
}

/** Reads the month from the server and stores it. null when the read failed. */
export async function fetchMonth(userId: string, month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const startedIn = session;
  const { data, error } = await supabase
    .from("transactions")
    .select("*, categories(name)")
    .eq("user_id", userId)
    .gte("txn_date", `${month}-01`)
    .lte("txn_date", monthEndDateString(year, monthNumber))
    .order("txn_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (error || !data || startedIn !== session) return null;
  const rows = data as unknown as MonthRow[];
  await writeRows(keyOf(userId, month), rows);
  return rows;
}

async function storedKeys(prefix: string) {
  const found = new Set(
    [...memory.keys()].filter((key) => key.startsWith(prefix)),
  );
  try {
    for (const key of await keys()) {
      if (String(key).startsWith(prefix)) found.add(String(key));
    }
  } catch {
    // Storage unavailable: memory only
  }
  return [...found];
}

/** Puts a row the server just saved into the stored months, and out of its old month */
export async function applySavedRow(row: MonthRow) {
  if (!row.user_id) return;
  const target = keyOf(row.user_id, row.txn_date.slice(0, 7));
  for (const key of await storedKeys(`${PREFIX}${row.user_id}:`)) {
    const rows = memory.get(key) ?? (await get<MonthRow[]>(key)) ?? [];
    const old = rows.find((r) => r.id === row.id);
    if (key !== target && !old) continue;
    const rest = rows.filter((r) => r.id !== row.id);
    await writeRows(key, key === target ? [{ ...old, ...row }, ...rest] : rest);
  }
}

/** Takes a row the server just deleted out of every stored month */
export async function removeSavedRow(id: string) {
  for (const key of await storedKeys(PREFIX)) {
    const rows = memory.get(key) ?? (await get<MonthRow[]>(key)) ?? [];
    if (rows.some((r) => r.id === id))
      await writeRows(
        key,
        rows.filter((r) => r.id !== id),
      );
  }
}

/** Sign-out: nothing of this account stays readable. The offline queue is kept. */
export async function clearStoredMonths() {
  session++;
  memory.clear();
  clearPageCache();
  try {
    // targets:* and cached_*: written by earlier versions of the app
    for (const key of await keys()) {
      if (/^(month:|page:|targets:|cached_)/.test(String(key))) await del(key);
    }
  } catch {
    // Storage unavailable: nothing was stored
  }
}

/**
 * The month as the user should see it: server rows, then the offline queue, then
 * changes still on their way. Newest day first, newest entry first within a day.
 */
export function mergeMonth(
  month: string,
  userId: string,
  serverRows: MonthRow[],
  queue: QueuedChange[],
  local: LocalChange[],
): MonthRow[] {
  const rows = new Map(serverRows.map((row) => [row.id, row]));
  const now = new Date().toISOString();

  for (const { id, action, data, timestamp } of queue) {
    if (data.user_id && data.user_id !== userId) continue;
    const rowId = action === "create" ? id : String(data.id);
    if (action === "delete") {
      rows.delete(rowId);
      continue;
    }
    rows.set(rowId, {
      created_at: new Date(timestamp).toISOString(),
      ...rows.get(rowId),
      ...(data as unknown as MonthRow),
      id: rowId,
      notSynced: true,
    });
  }

  for (const { id, action, row } of local) {
    if (action === "delete") rows.delete(id);
    else if (row)
      rows.set(id, {
        created_at: now,
        ...rows.get(id),
        ...row,
        id,
        saving: true,
      });
  }

  return [...rows.values()]
    .filter((row) => row.txn_date.startsWith(month))
    .sort(
      (a, b) =>
        b.txn_date.localeCompare(a.txn_date) ||
        (b.created_at ?? "").localeCompare(a.created_at ?? ""),
    );
}

/** Spent and income per day; index 0 is the 1st */
export function dayTotals(month: string, rows: MonthRow[]) {
  const [year, monthNumber] = month.split("-").map(Number);
  const days = Array.from(
    { length: new Date(year, monthNumber, 0).getDate() },
    () => ({ spent: 0, income: 0 }),
  );
  for (const row of rows) {
    const day = days[Number(row.txn_date.slice(8, 10)) - 1];
    if (row.type === "income") day.income += Number(row.amount);
    else day.spent += Number(row.amount);
  }
  return days;
}
