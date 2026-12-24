import { get, set } from "idb-keyval";

// Last data each page loaded, per user, in memory for instant revisits and in
// IndexedDB for the next time the app opens. The page shows it at once and
// refreshes in the background, so it does not start empty and then jump.
// clearStoredMonths() removes it at sign-out, under the "page:" prefix.
const memory = new Map<string, unknown>();
// Whose data may be stored. An answer that arrives after sign-out is dropped.
let owner: string | null = null;

const keyOf = (userId: string, name: string) => `page:${userId}:${name}`;

/** What is already in memory, for a first paint without waiting */
export function peekPageCache<T>(userId: string, name: string) {
  return memory.get(keyOf(userId, name)) as T | undefined;
}

export async function readPageCache<T>(userId: string, name: string) {
  owner = userId;
  const key = keyOf(userId, name);
  if (memory.has(key)) return memory.get(key) as T;
  try {
    const stored = await get<T>(key);
    if (stored !== undefined && owner === userId) memory.set(key, stored);
    return stored;
  } catch {
    return undefined;
  }
}

export function writePageCache<T>(userId: string, name: string, value: T) {
  if (owner !== userId) return;
  const key = keyOf(userId, name);
  memory.set(key, value);
  // Storage unavailable: the data still shows for this visit
  set(key, value).catch(() => undefined);
}

/** Forgets the account in memory */
export function clearPageCache() {
  owner = null;
  memory.clear();
}
