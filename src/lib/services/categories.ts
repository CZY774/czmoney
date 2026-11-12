import { get, set } from "idb-keyval";
import { supabase } from "$lib/services/supabase";
import type { Category } from "$lib/types";

// The transaction form needs categories offline, and the service worker does
// not cache Supabase responses, so the last successful list is kept in IndexedDB.
const storageKey = (userId: string) => `categories:${userId}`;

async function readStored(userId: string): Promise<Category[]> {
  try {
    return (await get<Category[]>(storageKey(userId))) ?? [];
  } catch {
    return [];
  }
}

export async function loadCategories(userId: string): Promise<Category[]> {
  if (!navigator.onLine) return readStored(userId);

  try {
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", userId)
      .order("name");

    if (error || !data) return readStored(userId);

    try {
      await set(storageKey(userId), data);
    } catch {
      // Storage unavailable: the list still shows for this visit
    }
    return data;
  } catch {
    return readStored(userId);
  }
}
