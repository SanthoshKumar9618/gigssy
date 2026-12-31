import { MutationCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./client";

/**
 * Ask again only when it can help: no answer at all, or a server error (5xx). A 4xx says the same
 * a second later ("no such user"), and three more tries kept the page on "Loading" for 7 seconds.
 */
export function shouldRetry(failures: number, err: unknown): boolean {
  if (err instanceof ApiError && err.status < 500) return false;
  return failures < 3;
}

export function makeQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    // 10 s: going back to a page, or back to this window, shows what was just read instead of asking
    // for everything again. Refresh and the timers still ask at once.
    defaultOptions: { queries: { retry: shouldRetry, staleTime: 10_000 } },
    // After any staff action everything counts as old, so no page can show what it was before.
    mutationCache: new MutationCache({
      onSuccess: () => void client.invalidateQueries({ refetchType: "none" }),
    }),
  });
  return client;
}
