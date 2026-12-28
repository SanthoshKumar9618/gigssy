import fs from "fs";
import path from "path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * One app, three builds. `APP_ENV` comes from the eas.json profile (or your shell):
 *
 *   development  "Gigssy Dev"      com.gigssy.app.dev      your PC's API (expo start)
 *   preview      "Gigssy Staging"  com.gigssy.app.staging  https://api.staging.gigssy.com
 *   production   "Gigssy"          com.gigssy.app          https://api.gigssy.com
 *
 * Different package ids mean all three can sit on one phone without overwriting each other,
 * and a test build can never send an update to real users' app.
 *
 * app.json holds everything that is the same for all three; this file only changes the rest.
 */

type AppEnv = "development" | "preview" | "production";

const APP_ENV: AppEnv = (() => {
  const raw = process.env.APP_ENV ?? "development";
  if (raw === "development" || raw === "preview" || raw === "production") return raw;
  throw new Error(`APP_ENV must be development, preview or production (got "${raw}")`);
})();

/**
 * From `eas init` (Expo account -> project). Not a secret: it only names the project.
 * Paste it into EAS_PROJECT_ID_FROM_INIT once. It must live in this file (not only in your
 * shell or a GitHub secret) because EAS's cloud build machines read this file too.
 * Until then EAS builds and OTA updates are off; Expo Go still works.
 */
const EAS_PROJECT_ID_FROM_INIT = "2e18ba91-4439-40f2-8858-5b791c6ecce0";
const EAS_PROJECT_ID: string | undefined =
  process.env.EAS_PROJECT_ID || EAS_PROJECT_ID_FROM_INIT || undefined;

/**
 * Firebase config for Android push (F2.6). It holds an API key, so it never goes in git:
 * - on your PC: put the file from the Firebase console at app/google-services.json (ignored);
 * - on EAS: `eas env:create --name GOOGLE_SERVICES_JSON --type file` (EAS sets the variable to
 *   the file's path on the build machine).
 * Without it the build still works; push then reports "no Firebase setup" in Settings.
 */
function googleServicesFile(projectRoot: string): string | undefined {
  const fromEas = process.env.GOOGLE_SERVICES_JSON;
  if (fromEas) return fromEas;
  const local = path.join(projectRoot, "google-services.json");
  return fs.existsSync(local) ? "./google-services.json" : undefined;
}

/**
 * On Expo's build machines, a test or store build without the MapTiler address would come out with no
 * maps and no warning, and people would only notice after installing it. So stop the build.
 * (EAS_BUILD is set on those machines only; on your PC and in Expo Go a missing address just hides maps.)
 */
if (process.env.EAS_BUILD === "true" && APP_ENV !== "development") {
  const style = process.env.EXPO_PUBLIC_MAP_STYLE_URL ?? "";
  if (!/^https:\/\/\S+$/.test(style) || /YOUR_KEY/i.test(style)) {
    throw new Error(
      `EXPO_PUBLIC_MAP_STYLE_URL (the MapTiler style address) is missing for the ${APP_ENV} build. ` +
        `Add it once: npx eas-cli env:set --environment ${APP_ENV} --name EXPO_PUBLIC_MAP_STYLE_URL --visibility sensitive`
    );
  }
}

/** "Maps SDK for Android" key, set on EAS (`eas env:create`), never in git. */
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || undefined;

const VARIANT = {
  development: { name: "Gigssy Dev", id: "com.gigssy.app.dev", scheme: "gigssy-dev" },
  preview: { name: "Gigssy Staging", id: "com.gigssy.app.staging", scheme: "gigssy-staging" },
  production: { name: "Gigssy", id: "com.gigssy.app", scheme: "gigssy" },
}[APP_ENV];

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const firebase = googleServicesFile(projectRoot ?? __dirname);
  return {
    ...config,
    name: VARIANT.name,
    slug: "gigssy",
    scheme: VARIANT.scheme,
    ios: { ...config.ios, bundleIdentifier: VARIANT.id },
    android: {
      ...config.android,
      package: VARIANT.id,
      ...(firebase ? { googleServicesFile: firebase } : {}),
    },
    // On your PC a fixed value: Expo works out the fingerprint again each time a phone connects (14 s
    // or more on Windows), and the phone gives up after 10 s with "Failed to download remote
    // update" (22 Dec 2026). OTA updates only go to preview and production, which keep it.
    ...(APP_ENV === "development" ? { runtimeVersion: "development" } : {}),
    // OTA updates: each build only takes updates from its own channel (set in eas.json),
    // and only for the same native code (runtimeVersion "fingerprint" in app.json).
    // ON_LOAD + 0 ms: the app opens at once with what it has, downloads a new update in the
    // background and runs it on the next cold start (never a blank screen on slow 4G).
    // Publish with `npm run update:preview|update:production` (scripts/ota-update.js), never a
    // bare `eas update`: that script pins the API URLs (see store/RELEASE_RUNBOOK.md).
    updates: EAS_PROJECT_ID
      ? {
          url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
          checkAutomatically: "ON_LOAD",
          fallbackToCacheTimeout: 0,
        }
      : { enabled: false },
    // Only builds need this key; Expo Go draws maps with its own. Without it the app hides the
    // map (src/lib/mapSupport.ts) and offers GPS and address search.
    plugins: [
      ...(config.plugins ?? []),
      ...(GOOGLE_MAPS_API_KEY
        ? [["react-native-maps", { androidGoogleMapsApiKey: GOOGLE_MAPS_API_KEY }] as [string, object]]
        : []),
    ],
    extra: {
      ...config.extra,
      googleMaps: !!GOOGLE_MAPS_API_KEY,
      appEnv: APP_ENV,
      ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
    },
  };
};
