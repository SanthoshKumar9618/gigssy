/**
 * Can the app reach Gigssy right now? (F4.5)
 *
 * Judged from real requests, not from the phone's Wi-Fi icon: connected to a router with no
 * internet, or the server being down, must count as "no connection" too. And no extra package.
 *   - any HTTP answer, even a 500      -> reachable
 *   - a request got no answer          -> check once more before saying so (a single lost
 *                                         request must not flash a banner)
 *   - while unreachable                -> check every few seconds, so it recovers by itself
 */
export const RECHECK_MS = 8_000;
const PROBE_TIMEOUT_MS = 6_000;

/** True when the server gave any HTTP answer. */
export async function probeServer(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    await fetchImpl(`${baseUrl}/healthz`, { signal: ctrl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export class Connectivity {
  private online = true;
  private checking = false;
  private active = true;
  private answers = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly probe: () => Promise<boolean>) {}

  isOnline = (): boolean => this.online;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Called by the API client after every request. */
  report(reachable: boolean): void {
    if (reachable) {
      this.answers += 1;
      this.set(true);
    } else {
      void this.check();
    }
  }

  /** No checks while the app is in the background (battery); check at once on return. */
  setActive(active: boolean): void {
    this.active = active;
    if (!active) this.stopTimer();
    else if (!this.online) void this.check();
  }

  private async check(): Promise<void> {
    if (this.checking || !this.active) return;
    this.checking = true;
    this.stopTimer();
    const before = this.answers;
    const ok = await this.probe();
    this.checking = false;
    // Another request may have got through while this check was waiting: that one wins.
    if (ok || this.answers !== before) return this.set(true);
    if (!this.active) return; // the system may cut the network of a background app
    this.set(false);
    this.timer = setTimeout(() => void this.check(), RECHECK_MS);
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(online: boolean): void {
    if (online) this.stopTimer();
    if (this.online === online) return;
    this.online = online;
    this.listeners.forEach((l) => l());
  }
}
