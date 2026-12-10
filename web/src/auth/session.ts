/**
 * Staff session tokens for the admin console.
 *
 * - Access token (JWT, 15 min): kept in memory only, so it is gone on reload and cannot be
 *   read from storage by injected script.
 * - Refresh token (30 days, rotated on every use): sessionStorage, so a page reload keeps the
 *   reviewer logged in, but closing the tab ends the session. A shared office PC doesn't keep
 *   a staff login alive.
 *
 * Every storage access is wrapped in try/catch: storage can be blocked (privacy mode, policy),
 * and the console must still work, just without surviving a reload.
 */

const REFRESH_KEY = "gigssy.admin.refresh";

export interface TokenStore {
  getAccess(): string | null;
  getRefresh(): string | null;
  set(access: string, refresh: string): void;
  clear(): void;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserSessionStorage(): KeyValueStorage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function createTokenStore(storage: KeyValueStorage | null = browserSessionStorage()): TokenStore {
  let access: string | null = null;
  let refreshInMemory: string | null = null;

  return {
    getAccess: () => access,
    getRefresh() {
      try {
        return storage?.getItem(REFRESH_KEY) ?? refreshInMemory;
      } catch {
        return refreshInMemory;
      }
    },
    set(newAccess, newRefresh) {
      access = newAccess;
      refreshInMemory = newRefresh;
      try {
        storage?.setItem(REFRESH_KEY, newRefresh);
      } catch {
        /* storage blocked: keep it in memory only */
      }
    },
    clear() {
      access = null;
      refreshInMemory = null;
      try {
        storage?.removeItem(REFRESH_KEY);
      } catch {
        /* nothing to clear */
      }
    },
  };
}

export const tokenStore = createTokenStore();
