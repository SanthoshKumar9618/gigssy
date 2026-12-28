import { TurboModuleRegistry } from "react-native";
import Constants from "expo-constants";
import { MAP_STYLE_URL } from "../config/env";

/**
 * The one door to MapLibre (M2, 22 Dec 2026). Never import the package at the top of a screen:
 * its first line asks for native code, which Expo Go and older builds don't have, and the app
 * would close. So ask first, load after.
 */
export type MapKit = typeof import("@maplibre/maplibre-react-native");

let prepared = false;

/** MapLibre, or null when this build has no map inside. */
export function mapKit(): MapKit | null {
  if (TurboModuleRegistry.get("MLRNMapViewModule") == null) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  const kit = require("@maplibre/maplibre-react-native") as MapKit;
  if (!prepared) {
    prepared = true;
    // MapLibre writes whole tile addresses into its warnings, and the map key is part of them.
    kit.LogManager.onLog(({ tag, message }) => {
      if (__DEV__) console.warn(`[map] ${tag}: ${hideKeys(message)}`);
      return true; // handled: MapLibre must not print its own version
    });
    // Lets the MapTiler key be limited to our app (MapTiler: key > allowed user agents).
    kit.TransformRequestManager.addHeader({
      id: "gigssy-user-agent",
      match: "^https://api\\.maptiler\\.com/",
      name: "User-Agent",
      value: `Gigssy/${Constants.expoConfig?.version ?? "dev"}`,
    });
  }
  return kit;
}

/** Can a MapLibre map be drawn here: the native part is inside and a style address is set. */
export const mapReady = (): boolean => MAP_STYLE_URL !== null && mapKit() !== null;

export function hideKeys(text: string): string {
  return text.replace(/([?&](?:key|api_key|access_token)=)[^&\s"')]+/gi, "$1***");
}
