import { useEffect } from "react";
import { useRouter, useSegments } from "expo-router";
import { useSession } from "../auth/SessionContext";

/** Screens that work without an account. `(auth)/kyc` is not one of them. */
const PUBLIC_AUTH = new Set(["login", "otp-login", "signup", "forgot-password"]);

export function isPublicRoute(segments: readonly string[]): boolean {
  if (segments.length === 0 || segments[0] === "index") return true; // the start screen decides itself
  if (segments[0] === "language") return true; // chosen before sign-in on a new phone
  return segments[0] === "(auth)" && PUBLIC_AUTH.has(segments[1] ?? "");
}

/**
 * Signed out while on a page above the tabs (session expired, "sign out on all phones", a link
 * opened without an account): the tabs' own redirect only runs when a tab is on screen, and the
 * page's queries are switched off, so it would show "Loading" forever. Close the pages above;
 * if there is nothing underneath, open the sign-in screen.
 */
export function useSessionGate(): void {
  const { status } = useSession();
  const router = useRouter();
  const path = (useSegments() as readonly string[]).join("/"); // text, so a new array each render is no change
  useEffect(() => {
    const segments = path.split("/").filter(Boolean);
    if (status !== "signedOut" || isPublicRoute(segments) || segments[0] === "(tabs)") return;
    if (router.canDismiss()) router.dismissAll(); // back on the tabs, whose redirect opens sign-in
    else router.replace("/(auth)/login");
  }, [status, path, router]);
}
