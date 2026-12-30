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

/**
 * A store/staging build must talk to a real domain over TLS. If eas.json or the build's env
 * is wrong (http://, localhost, an IP, a *.supabase.co URL), say so at launch instead of
 * silently sending tokens in plain text or to the wrong place.
 */
export function releaseUrlProblem(url: string, secureScheme: "https:" | "wss:"): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return `not a URL: ${url}`;
  }
  if (u.protocol !== secureScheme) return `${url} must use ${secureScheme}//`;
  if (LOOPBACK.test(u.hostname) || IPV4.test(u.hostname)) return `${url} must be a domain, not ${u.hostname}`;
  if (u.hostname.endsWith(".supabase.co")) return `${url}: use the Gigssy API domain, never Supabase directly`;
  return null;
}

/**
 * Storage links from the API are absolute in production (signed Google Cloud Storage URLs)
 * but relative in local development ("/v1/dev-storage/..." on our own API, so they follow
 * the PC's Wi-Fi IP). Put the API base in front of relative ones only.
 */
export function joinApiUrl(base: string, url: string): string {
  if (!url.startsWith("/")) return url;
  return `${base.replace(/\/$/, "")}${url}`;
}

/**
 * The map style address (MapTiler), or null when it isn't set up or isn't https. Null only hides
 * the map; it never stops the app. The address holds a key, so never log or show it.
 */
export function mapStyleFrom(raw: string | undefined): string | null {
  const text = raw?.trim();
  if (!text || /YOUR_KEY/i.test(text)) return null;
  try {
    return new URL(text).protocol === "https:" ? text : null;
  } catch {
    return null;
  }
}

/** Expo puts the value in when it bundles, so this name must stay written out in full. */
export const MAP_STYLE_URL = mapStyleFrom(process.env.EXPO_PUBLIC_MAP_STYLE_URL);

/**
 * MSG91 OTP widget (panel -> OTP -> Widget), or null when it isn't set up: then codes go by email.
 * Both values end up inside the app, so they are not secrets; the auth key is, and stays on the server.
 */
export function phoneWidgetFrom(id: string | undefined, token: string | undefined) {
  const widgetId = id?.trim();
  const tokenAuth = token?.trim();
  return widgetId && tokenAuth ? { widgetId, tokenAuth } : null;
}
export const PHONE_WIDGET = phoneWidgetFrom(
  process.env.EXPO_PUBLIC_MSG91_WIDGET_ID,
  process.env.EXPO_PUBLIC_MSG91_WIDGET_TOKEN,
);

export type AppEnv = "development" | "preview" | "production";
export const APP_ENV: AppEnv = (Constants.expoConfig?.extra?.appEnv as AppEnv | undefined) ?? "development";

const hostUri = Constants.expoConfig?.hostUri;

export const API_BASE_URL = resolveDevUrl(
  process.env.EXPO_PUBLIC_API_URL ?? "https://api.gigssy.com",
  hostUri,
  __DEV__
);

/** A storage link from the API, ready for fetch / Linking (see joinApiUrl). */
export const apiUrl = (url: string): string => joinApiUrl(API_BASE_URL, url);

export const WS_URL = resolveDevUrl(
  process.env.EXPO_PUBLIC_WS_URL ?? "wss://api.gigssy.com/v1/ws",
  hostUri,
  __DEV__
);

if (__DEV__) {
  console.log(`[gigssy] ${APP_ENV} API ${API_BASE_URL}  WS ${WS_URL}`);
} else {
  const problem =
    releaseUrlProblem(API_BASE_URL, "https:") ?? releaseUrlProblem(WS_URL, "wss:");
  if (problem) throw new Error(`Gigssy build misconfigured (${APP_ENV}): ${problem}`);
}
