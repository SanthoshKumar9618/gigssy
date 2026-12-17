import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * Can this build draw a map? iPhone: always (Apple Maps). Android: in Expo Go (it has its own
 * key), or in a build made with GOOGLE_MAPS_API_KEY (app.config.ts). Without a key Google's map
 * closes the app, so then the screens offer GPS and address search instead.
 */
export function canShowMap(os: string, expoGo: boolean, hasKey: boolean): boolean {
  return os === "ios" || expoGo || hasKey;
}

export const MAP_AVAILABLE = canShowMap(
  Platform.OS,
  isRunningInExpoGo(),
  Constants.expoConfig?.extra?.googleMaps === true,
);
