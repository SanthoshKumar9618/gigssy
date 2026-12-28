import { Alert, Linking, Share } from "react-native";
import { translate } from "../i18n";

const cantOpen = () => Alert.alert(translate("common.somethingWrong"), translate("common.openFailed"));

/** Opens a web page, map or phone number; says so when the phone has no app for it. */
export function openLink(url: string): void {
  Linking.openURL(url).catch(cantOpen);
}

/** This app's page in the phone's settings (permissions). */
export function openAppSettings(): void {
  Linking.openSettings().catch(cantOpen);
}

/** The system share sheet with a text. */
export function shareText(message: string): void {
  Share.share({ message }).catch(cantOpen);
}
