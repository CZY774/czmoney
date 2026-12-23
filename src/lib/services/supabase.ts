import {
  createClient,
  isAuthRetryableFetchError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { browser } from "$app/environment";
import type { Transaction, Category, Profile } from "$lib/types";

// Client-side: use import.meta.env
// Server-side: use process.env (available in build)
const supabaseUrl = browser
  ? import.meta.env.VITE_SUPABASE_URL
  : import.meta.env.VITE_SUPABASE_URL || "";
const supabaseAnonKey = browser
  ? import.meta.env.VITE_SUPABASE_ANON_KEY
  : import.meta.env.VITE_SUPABASE_ANON_KEY || "";

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables");
}

export const supabase: SupabaseClient = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    global: {
      headers: {
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
    },
  },
);

export async function getSession() {
  if (!browser) return { data: { session: null } };
  return await supabase.auth.getSession();
}

const TOKEN_TIMEOUT_MS = 5000;

/**
 * The access token for a request to /api. With an expired session and no answer
 * from the auth server, supabase-js retries for about 25 seconds, and its
 * realtime heartbeat asks for the session every 25 seconds in the same queue, so
 * the wait may never end. After 5 seconds this answers "unreachable" instead.
 */
export async function getAccessToken(): Promise<{
  token: string | null;
  unreachable: boolean;
}> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), TOKEN_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([supabase.auth.getSession(), timeout]);
    if (!result) return { token: null, unreachable: true };
    return {
      token: result.data.session?.access_token ?? null,
      unreachable: isAuthRetryableFetchError(result.error),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function signUp(email: string, password: string) {
  return await supabase.auth.signUp({ email, password });
}

export async function signIn(email: string, password: string) {
  return await supabase.auth.signInWithPassword({ email, password });
}

export async function signOut() {
  return await supabase.auth.signOut();
}

// Typed database operations
export async function getTransactions(userId: string): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .eq("user_id", userId)
    .order("txn_date", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function getCategories(userId: string): Promise<Category[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", userId)
    .order("name");

  if (error) throw error;
  return data || [];
}

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();

  if (error && error.code !== "PGRST116") throw error;
  return data;
}

// Client-side transaction operations (bypasses API for better performance)
export async function updateTransaction(
  id: string,
  updates: Partial<Transaction>,
): Promise<Transaction> {
  const { data, error } = await supabase
    .from("transactions")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function createTransaction(
  transaction: Omit<Transaction, "id" | "created_at">,
): Promise<Transaction> {
  const { data, error } = await supabase
    .from("transactions")
    .insert(transaction)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteTransaction(id: string): Promise<void> {
  const { error } = await supabase.from("transactions").delete().eq("id", id);

  if (error) throw error;
}
