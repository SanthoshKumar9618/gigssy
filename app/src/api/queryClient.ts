import { AppState, Platform } from "react-native";
import { focusManager, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./errors";

/**
 * React Query = the app's server-state cache: loading/error flags, retries, refetch, and no
 * duplicate requests when two screens ask for the same data.
 */
export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000, // a gig list half a minute old is fine; avoids refetch storms
        // Retry only what can succeed on retry: no signal, timeouts, 5xx. Never 4xx
        // (KYC_REQUIRED will still be KYC_REQUIRED a second later).
        retry: (failures, err) => failures < 2 && err instanceof ApiError && err.transient,
      },
      // Mutations (apply, pay, post) are never retried automatically: the user decides.
      mutations: { retry: false },
    },
  });
}

/** Refetch stale data when the app comes back to the foreground (the RN version of tab focus). */
export function connectAppFocus(): () => void {
  if (Platform.OS === "web") return () => undefined;
  const sub = AppState.addEventListener("change", (s) => focusManager.setFocused(s === "active"));
  return () => sub.remove();
}
