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
const EAS_PROJECT_ID_FROM_INIT = "";
const EAS_PROJECT_ID: string | undefined =
  process.env.EAS_PROJECT_ID || EAS_PROJECT_ID_FROM_INIT || undefined;

const VARIANT = {
  development: { name: "Gigssy Dev", id: "com.gigssy.app.dev", scheme: "gigssy-dev" },
  preview: { name: "Gigssy Staging", id: "com.gigssy.app.staging", scheme: "gigssy-staging" },
  production: { name: "Gigssy", id: "com.gigssy.app", scheme: "gigssy" },
}[APP_ENV];

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: VARIANT.name,
  slug: "gigssy",
  scheme: VARIANT.scheme,
  ios: { ...config.ios, bundleIdentifier: VARIANT.id },
  android: { ...config.android, package: VARIANT.id },
  // OTA updates: each build only takes updates from its own channel (set in eas.json),
  // and only for the same native code (runtimeVersion "fingerprint" in app.json).
  updates: EAS_PROJECT_ID ? { url: `https://u.expo.dev/${EAS_PROJECT_ID}` } : { enabled: false },
  extra: {
    ...config.extra,
    appEnv: APP_ENV,
    ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
  },
});
