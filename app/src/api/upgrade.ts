import { useSyncExternalStore } from "react";

/**
 * Is this app too old for the server? The server answers every request of an old app with
 * 426 UPGRADE_REQUIRED (`MIN_APP_VERSION`), so the API client reports it here and
 * src/components/UpdateGate.tsx covers the app. Any good answer clears it again.
 */
let tooOld = false;
const listeners = new Set<() => void>();

export function reportTooOld(value: boolean): void {
  if (value === tooOld) return;
  tooOld = value;
  listeners.forEach((l) => l());
}

export const isTooOld = (): boolean => tooOld;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTooOld(): boolean {
  return useSyncExternalStore(subscribe, isTooOld);
}
