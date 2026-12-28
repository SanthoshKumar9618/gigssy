import { useState } from "react";

/**
 * Props for a RefreshControl that spins only for the person's own pull. React Query's
 * `isRefetching` is also true for background refreshes (chat polls every 15 s, every return to
 * the app refetches), which made the spinner drop down by itself. It is still required here so
 * a pull without a connection (a paused refetch) doesn't spin until the network is back.
 */
export function usePullRefresh(refresh: () => unknown, isRefetching: boolean) {
  const [pulled, setPulled] = useState(false);
  return {
    refreshing: pulled && isRefetching,
    onRefresh: () => {
      setPulled(true);
      void Promise.resolve(refresh())
        .catch(() => undefined) // the screen shows the query's own error
        .then(() => setPulled(false));
    },
  };
}
