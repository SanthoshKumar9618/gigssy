import * as SecureStore from "expo-secure-store";

/**
 * Where the refresh token lives between app launches.
 *
 * Only the REFRESH token is persisted, in the OS keystore (Android Keystore / iOS Keychain),
 * never in AsyncStorage, which is a plain file. The 15-minute ACCESS token stays in memory
 * and is simply re-fetched after a restart.
 */
export interface TokenStore {
  load(): Promise<string | null>;
  save(refreshToken: string): Promise<void>;
  clear(): Promise<void>;
}

const KEY = "gigssy.refresh_token";

export const secureTokenStore: TokenStore = {
  load: () => SecureStore.getItemAsync(KEY),
  save: (token) =>
    SecureStore.setItemAsync(KEY, token, {
      // Readable after the first unlock since boot (so background refresh works), never
      // copied to a backup or a new phone.
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    }),
  clear: () => SecureStore.deleteItemAsync(KEY),
};

/** For tests. */
export function memoryTokenStore(initial: string | null = null): TokenStore & {
  current: () => string | null;
} {
  let value = initial;
  return {
    load: async () => value,
    save: async (t) => {
      value = t;
    },
    clear: async () => {
      value = null;
    },
    current: () => value,
  };
}
