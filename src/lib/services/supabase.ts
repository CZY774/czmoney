import {
  createClient,
  isAuthRetryableFetchError,
  type AuthError,
  type Session,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";
import { browser } from "$app/environment";
import { resolve } from "$app/paths";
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

// Where supabase-js keeps the session. This is its own default name, written out
// because getSignedInUser reads it.
const SESSION_KEY = `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;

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
    auth: { storageKey: SESSION_KEY },
  },
);

const SESSION_TIMEOUT_MS = 5000;

/** What the promise gives, or null when that takes longer than 5 seconds */
async function inTime<T>(promise: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), SESSION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The session. With an expired one and no answer from the auth server,
 * supabase-js retries for about 25 seconds, and its realtime heartbeat asks for
 * the session every 25 seconds in the same queue, so the wait may never end.
 * After 5 seconds this answers "unreachable" instead.
 */
async function readSession(): Promise<{
  session: Session | null;
  unreachable: boolean;
}> {
  const result = await inTime(supabase.auth.getSession());
  if (!result) return { session: null, unreachable: true };
  return {
    session: result.data.session,
    unreachable: isAuthRetryableFetchError(result.error),
  };
}

/** The access token for a request to /api */
export async function getAccessToken(): Promise<{
  token: string | null;
  unreachable: boolean;
}> {
  const { session, unreachable } = await readSession();
  return { token: session?.access_token ?? null, unreachable };
}

// Set once the auth server did not answer, so the next page does not wait again
let authSilent = false;

/**
 * Who is signed in on this device. supabase-js reports nobody while an expired
 * session cannot be refreshed, so without an answer from the auth server the
 * account it stored is used. It removes that account when the user signs out or
 * the server rejects the session, and every request is still checked there.
 */
export async function getSignedInUser(): Promise<User | null> {
  if (!browser) return null;
  if (navigator.onLine && !authSilent) {
    const { session, unreachable } = await readSession();
    if (!unreachable) return session?.user ?? null;
    authSilent = true;
  }
  try {
    const stored = localStorage.getItem(SESSION_KEY);
    return stored ? (JSON.parse(stored).user ?? null) : null;
  } catch {
    return null;
  }
}

/** What the signed-out pages say about a request that failed */
export function describeAuthError(error: AuthError): string {
  // Its own text is "Failed to fetch", or "{}" after a 503
  return isAuthRetryableFetchError(error)
    ? "The server did not answer. Check your connection, or try again later."
    : error.message;
}

export async function signUp(email: string, password: string) {
  return await supabase.auth.signUp({ email, password });
}

export async function signIn(email: string, password: string) {
  return await supabase.auth.signInWithPassword({ email, password });
}

/**
 * Signs out on this device, also when the server cannot be told. supabase-js
 * keeps the session in that case, and a refresh still on its way could store it
 * again. So the session is removed here and the app starts over on Sign in,
 * where the layout deletes the stored months.
 */
export async function signOut() {
  if (navigator.onLine) {
    const result = await inTime(supabase.auth.signOut()).catch(() => null);
    if (result && !result.error) return;
  }
  localStorage.removeItem(SESSION_KEY);
  window.location.replace(resolve("/auth/login"));
  // The page is about to go: nothing after this call may run
  await new Promise(() => {});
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
