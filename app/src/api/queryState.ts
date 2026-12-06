import type { QueryObserverLoadingErrorResult, UseQueryResult } from "@tanstack/react-query";
import { ApiError } from "./errors";

/**
 * Should the screen show a full-page error instead of the data?
 *
 * React Query sets `isError` when a background refresh fails too, while it still holds the
 * last good data. Checking `isError` alone blanks the screen (and a half-filled form) on one
 * lost request. So: keep the data when the failure is temporary (no signal, timeout, 5xx).
 * A real answer such as 403 or 404 replaces it: that data must not be shown any more.
 */
export function failedToLoad<T>(q: UseQueryResult<T, Error>): q is QueryObserverLoadingErrorResult<T, Error> {
  if (!q.isError) return false;
  return q.data === undefined || !(q.error instanceof ApiError && q.error.transient);
}
