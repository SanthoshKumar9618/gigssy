/**
 * The gig somebody was on when they left for the ID check, so the check can bring them back.
 * Kept on the phone too: Android may close the app while DigiLocker's page is open, and staff
 * may decide hours later. Only an address inside the app, nothing about the ID.
 */
import * as SecureStore from "expo-secure-store";

const KEY = "gigssy.id_return";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000; // an older gig is over or forgotten

/** The pages an ID check can start from: one gig, or posting one (new, a saved draft, or started from a gig, a person or a category). */
const ALLOWED = /^\/jobs\/[\w-]+(\?(draft|invite|again|category)=[\w,%-]+)?$/;

export function rememberReturn(path: string, now = Date.now()): Promise<void> {
  return SecureStore.setItemAsync(KEY, JSON.stringify({ path, at: now })).catch(() => undefined);
}

export async function savedReturn(now = Date.now()): Promise<string | null> {
  try {
    const saved = JSON.parse((await SecureStore.getItemAsync(KEY)) ?? "null") as { path?: unknown; at?: unknown } | null;
    if (typeof saved?.path !== "string" || typeof saved.at !== "number") return null;
    return now - saved.at < KEEP_MS && ALLOWED.test(saved.path) ? saved.path : null;
  } catch {
    return null; // unreadable: the ordinary way back still works
  }
}

export function forgetReturn(): Promise<void> {
  return SecureStore.deleteItemAsync(KEY).catch(() => undefined);
}

/** Posting (also a draft), not a gig somebody else posted. */
export const isPosting = (path: string) => path.startsWith("/jobs/new");
