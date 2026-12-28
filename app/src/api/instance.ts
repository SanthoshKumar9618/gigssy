import { secureTokenStore } from "../auth/tokenStore";
import { API_BASE_URL } from "../config/env";
import { createApiClient } from "./client";
import { connectivity } from "./online";
import { reportTooOld } from "./upgrade";

/**
 * The app's one API client. The URL comes from src/config/env.ts: app/.env in development
 * (localhost is swapped for your PC's current Wi-Fi IP), the EAS build profile otherwise.
 */
export { API_BASE_URL };

const sessionEndedListeners = new Set<() => void>();

/** The session provider subscribes, so an expired login anywhere sends the user to sign in. */
export function onSessionEnded(listener: () => void): () => void {
  sessionEndedListeners.add(listener);
  return () => sessionEndedListeners.delete(listener);
}

export const api = createApiClient({
  baseUrl: API_BASE_URL,
  store: secureTokenStore,
  onReachable: (ok) => connectivity.report(ok),
  onTooOld: reportTooOld,
  onSessionEnded: () => sessionEndedListeners.forEach((l) => l()),
});
