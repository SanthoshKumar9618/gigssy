import Constants from "expo-constants";

/**
 * Where the app finds the API.
 *
 * In development, app/.env says `http://localhost:8080`. On a phone, "localhost" is the phone
 * itself, so we swap in the IP of the PC that is serving the app (Expo knows it: it's the
 * address in `exp://192.168.x.x:8081`). That IP changes with every Wi-Fi network, and this
 * follows it automatically: no .env edits when you change Wi-Fi.
 *
 * Only `localhost` / `127.0.0.1` is swapped, and only in development builds. Staging and
 * production builds use their real domains from eas.json and are never rewritten.
 */

const LOOPBACK = /^(localhost|127\.0\.0\.1)$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** `hostUri` looks like "192.168.1.226:8081"; tunnels look like "abc.exp.direct". */
export function lanHostFrom(hostUri: string | null | undefined): string | null {
  if (!hostUri) return null;
  const host = hostUri.split(":")[0];
  // With `expo start --tunnel` the phone reaches the PC through a tunnel domain, not the LAN,
  // so there is no PC IP to use: leave the URL alone.
  return IPV4.test(host) ? host : null;
}

export function resolveDevUrl(url: string, hostUri: string | null | undefined, isDev: boolean): string {
  if (!isDev) return url;
  const lanHost = lanHostFrom(hostUri);
  if (!lanHost) return url;
  try {
    const u = new URL(url);
    if (!LOOPBACK.test(u.hostname)) return url; // an explicit IP or domain wins
    u.hostname = lanHost;
    return u.toString().replace(/\/$/, "");
  } catch {
    return url;
  }
}

const hostUri = Constants.expoConfig?.hostUri;

export const API_BASE_URL = resolveDevUrl(
  process.env.EXPO_PUBLIC_API_URL ?? "https://api.gigssy.com",
  hostUri,
  __DEV__
);

export const WS_URL = resolveDevUrl(
  process.env.EXPO_PUBLIC_WS_URL ?? "wss://api.gigssy.com/v1/ws",
  hostUri,
  __DEV__
);

if (__DEV__) {
  console.log(`[gigssy] API ${API_BASE_URL}  WS ${WS_URL}`);
}
