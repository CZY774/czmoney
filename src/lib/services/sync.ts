import { get, set, del, keys } from "idb-keyval";
import { getAccessToken } from "./supabase";
import { generateIdempotencyKey } from "$lib/utils/idempotency";
import { logError } from "./errorHandler";
import { applySavedRow, removeSavedRow, type MonthRow } from "./monthData";

// "network": no usable answer. The request threw or timed out, the session
// could not be refreshed for a network reason, or a gateway answered 502, 503 or 504.
// "server": the server answered with an error, or there is no session.
export type FailureKind = "network" | "server";

// Same limit as the add form, so a stalled connection counts as a network failure
const SEND_TIMEOUT_MS = 15000;
const GATEWAY_ERRORS = [502, 503, 504];

// Items the timer may send again: never tried, or no response last time
function isRetryable(item: { retryCount?: number; lastFailure?: FailureKind }) {
  return !item.retryCount || item.lastFailure === "network";
}

interface PendingTransaction {
  id: string;
  idempotencyKey: string;
  data: Record<string, unknown>;
  action: "create" | "update" | "delete";
  timestamp: number;
  retryCount?: number;
  lastError?: string;
  lastFailure?: FailureKind;
}

export interface PendingItem {
  id: string;
  action: "create" | "update" | "delete";
  data: Record<string, unknown>;
  retryCount: number;
  lastError?: string;
  lastFailure?: FailureKind;
  timestamp: number;
}

export interface SyncResult {
  synced: number;
  failed: number;
  unreachable: number;
}

// Queue transaction for offline sync. The caller passes the key of a request
// that already went out, so the replay is deduped by the API.
export async function queueTransaction(
  action: "create" | "update" | "delete",
  data: Record<string, unknown>,
  idempotencyKey: string = generateIdempotencyKey(),
  lastFailure?: FailureKind,
) {
  const id = `pending_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

  const pending: PendingTransaction = {
    id,
    idempotencyKey,
    data,
    action,
    timestamp: Date.now(),
    retryCount: 0,
    lastFailure,
  };

  await set(id, pending);
  notifyQueueChanged();
  return id;
}

function notifyQueueChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("syncStatusChanged"));
  }
}

function isPendingKey(key: IDBValidKey): boolean {
  return key.toString().startsWith("pending_");
}

// Items are never removed here. A failed item keeps its place in the queue
// and is retried on the next run. If the item was discarded while the request
// was in flight, it is not written back.
async function recordFailure(
  key: string,
  pending: PendingTransaction,
  lastError: string,
  lastFailure: FailureKind,
) {
  if ((await get(key)) === undefined) return;
  pending.retryCount = (pending.retryCount || 0) + 1;
  pending.lastError = lastError;
  pending.lastFailure = lastFailure;
  await set(key, pending);
}

async function sendPending(
  pending: PendingTransaction,
  token: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    switch (pending.action) {
      case "create":
        return await fetch("/api/transactions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": pending.idempotencyKey,
          },
          body: JSON.stringify(pending.data),
          signal: controller.signal,
        });
      case "update":
        return await fetch("/api/transactions", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": pending.idempotencyKey,
          },
          body: JSON.stringify(pending.data),
          signal: controller.signal,
        });
      case "delete":
        return await fetch("/api/transactions", {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ id: pending.data.id }),
          signal: controller.signal,
        });
    }
  } finally {
    clearTimeout(timer);
  }
}

// Puts a sent item into the stored months before it leaves the queue, so the
// transaction does not drop out of the list in between
async function storeSent(pending: PendingTransaction, response: Response) {
  try {
    if (pending.action === "delete") {
      await removeSavedRow(String(pending.data.id));
      return;
    }
    const { data } = (await response.json()) as { data?: MonthRow };
    if (data?.id) await applySavedRow(data);
  } catch {
    // The next read of the month brings the row
  }
}

// "gone": the item was discarded while the run was going, so it is not counted
type Outcome = "synced" | "gone" | FailureKind;

// Sends one queued item and reports what happened to it
async function syncOne(key: string): Promise<Outcome> {
  let pending: PendingTransaction | undefined;
  try {
    pending = await get<PendingTransaction>(key);
    if (!pending) return "gone";

    const { token, unreachable } = await getAccessToken();
    if (!token) {
      // A refresh that failed on the network keeps the stored session, so try again later
      if (unreachable) {
        await recordFailure(
          key,
          pending,
          "Could not refresh session",
          "network",
        );
        return "network";
      }
      await recordFailure(key, pending, "Not signed in", "server");
      return "server";
    }

    let response: Response;
    try {
      response = await sendPending(pending, token);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordFailure(key, pending, message, "network").catch(
        () => undefined,
      );
      return "network";
    }

    if (response.ok) {
      await storeSent(pending, response);
      await del(key);
      await set("lastSync", Date.now());
      return "synced";
    }

    const failure: FailureKind = GATEWAY_ERRORS.includes(response.status)
      ? "network"
      : "server";
    await recordFailure(key, pending, `HTTP ${response.status}`, failure);
    return failure;
  } catch (error) {
    logError(error, "Sync Transaction");
    if (pending) {
      const message = error instanceof Error ? error.message : String(error);
      await recordFailure(key, pending, message, "server").catch(
        () => undefined,
      );
    }
    return "server";
  }
}

let inFlight: Promise<SyncResult> | null = null;

async function runSync(retryableOnly: boolean): Promise<SyncResult> {
  if (!navigator.onLine) return { synced: 0, failed: 0, unreachable: 0 };

  const pendingKeys = (await keys()).filter(isPendingKey).map(String);

  let synced = 0;
  let failed = 0;
  let unreachable = 0;
  for (const key of pendingKeys) {
    if (retryableOnly) {
      const item = await get<PendingTransaction>(key);
      if (item && !isRetryable(item)) continue;
    }
    const outcome = await syncOne(key);
    if (outcome === "synced") synced++;
    else if (outcome === "network") unreachable++;
    else if (outcome === "server") failed++;
  }

  notifyQueueChanged();
  return { synced, failed, unreachable };
}

// Process all pending transactions. A run that is already in progress is
// shared rather than started again.
// retryableOnly skips items the server rejected, so a timed retry never resends them
export function syncPendingTransactions(
  options: { retryableOnly?: boolean } = {},
): Promise<SyncResult> {
  if (!inFlight) {
    inFlight = runSync(options.retryableOnly ?? false).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

// All queued items, oldest first
export async function listPendingTransactions(): Promise<PendingItem[]> {
  const pendingKeys = (await keys()).filter(isPendingKey).map(String);
  const entries = await Promise.all(
    pendingKeys.map((key) => get<PendingTransaction>(key)),
  );

  return entries
    .filter((p): p is PendingTransaction => !!p)
    .map((p) => ({
      id: p.id,
      action: p.action,
      data: p.data,
      retryCount: p.retryCount || 0,
      lastError: p.lastError,
      lastFailure: p.lastFailure,
      timestamp: p.timestamp,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
}

// True when a queued item has never been tried, or last failed without a
// response. Items the server answered with an error are left for the user.
export async function hasRetryableItems(): Promise<boolean> {
  const items = await listPendingTransactions();
  return items.some(isRetryable);
}

// Sends one queued item again. Returns false when offline or when it fails.
// Waits for a run in progress first, so the same item is never sent twice.
export async function retryPendingTransaction(id: string): Promise<boolean> {
  if (!navigator.onLine) return false;
  if (inFlight) await inFlight;
  if ((await get(id)) === undefined) {
    // The run that just finished already sent it
    notifyQueueChanged();
    return true;
  }
  const outcome = await syncOne(id);
  notifyQueueChanged();
  return outcome === "synced";
}

// Removes one queued item without sending it. The function it returns puts the
// item back, with the same idempotency key.
export async function discardPendingTransaction(id: string) {
  const item = await get<PendingTransaction>(id);
  await del(id);
  notifyQueueChanged();
  return async () => {
    if (!item) return;
    await set(id, item);
    notifyQueueChanged();
  };
}

// Get sync status
export async function getSyncStatus() {
  const pendingKeys = await keys();
  const pendingCount = pendingKeys.filter(isPendingKey).length;

  return {
    pending: pendingCount,
    lastSync: (await get("lastSync")) || null,
  };
}

// Called after mutations: tells open pages to read again. The two keys are left
// over from before months were stored per user (monthData.ts); nothing writes them now
export async function clearTransactionCache() {
  await del("cached_transactions");
  await del("cached_dashboard");
  window.dispatchEvent(new CustomEvent("transactionUpdated"));
}
