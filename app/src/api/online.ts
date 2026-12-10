import { useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import type { QueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "../config/env";
import { translate } from "../i18n";
import { Connectivity, probeServer } from "./connectivity";

/** The app's one connection state; src/api/instance.ts feeds it. */
export const connectivity = new Connectivity(() => probeServer(API_BASE_URL));

export function useOnline(): boolean {
  return useSyncExternalStore(connectivity.subscribe, connectivity.isOnline);
}

/** English, for tests and logs; screens show translate("offline.title"). */
export const OFFLINE_TITLE = "No connection to Gigssy";

/**
 * Root layout, once: refetch what's on screen when the connection returns, and tell screen
 * readers about both changes (here, not in the banner: every open screen has a banner).
 */
export function connectOnline(queryClient: QueryClient): () => void {
  const unsubscribe = connectivity.subscribe(() => {
    const online = connectivity.isOnline();
    AccessibilityInfo.announceForAccessibility(translate(online ? "online.again" : "offline.title"));
    if (online) void queryClient.invalidateQueries({ refetchType: "active" });
  });
  const sub = AppState.addEventListener("change", (s) => connectivity.setActive(s === "active"));
  return () => {
    unsubscribe();
    sub.remove();
  };
}
