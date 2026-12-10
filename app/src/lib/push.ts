import { useEffect } from "react";
import { Platform } from "react-native";
import { router } from "expo-router";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Notifications from "expo-notifications";
import { api } from "../api/instance";
import type { StringKey } from "../i18n";

/**
 * F2.6 push to the phone. The server sends through Firebase Cloud Messaging (FCM HTTP v1)
 * with the phone's raw FCM token, so:
 *
 * - Android only for now. An iPhone gives an APNs token, which FCM's `token` field refuses;
 *   iPhone push needs an APNs sender (or the Firebase iOS SDK) on the server first.
 * - Not in Expo Go: since SDK 53 Expo Go can't receive remote push on Android. It needs the
 *   Gigssy development/preview/production build (EAS) with `google-services.json`.
 * - The inbox stays the record. Push is only a doorbell pointing at it.
 *
 * Asking for permission happens only when the person taps "Turn on" (notification settings),
 * never on first launch. On every signed-in start we register quietly if permission was
 * already given (tokens can change), and the token is removed from the server at sign-out.
 */

export type PushState =
  | { kind: "on" }
  | { kind: "off" } // not asked yet, or asked and can ask again
  | { kind: "blocked" } // refused for good: only the phone's settings can turn it on
  | { kind: "unsupported"; reason: "expo_go" | "ios_later" | "web" }
  | { kind: "no_firebase" } // this build has no google-services.json
  | { kind: "failed"; message: string };

interface Permission {
  granted: boolean;
  canAskAgain: boolean;
}

export interface PushDeps {
  platform: string;
  isExpoGo: boolean;
  appVersion: string | null;
  getPermission: () => Promise<Permission>;
  requestPermission: () => Promise<Permission>;
  ensureChannel: () => Promise<void>;
  getToken: () => Promise<string>;
  register: (body: { platform: "android"; push_token: string; app_version: string | null }) => Promise<void>;
  unregister: (pushToken: string) => Promise<void>;
}

export function pushSupport(platform: string, isExpoGo: boolean): PushState | null {
  if (platform === "web") return { kind: "unsupported", reason: "web" };
  if (platform === "ios") return { kind: "unsupported", reason: "ios_later" };
  if (isExpoGo) return { kind: "unsupported", reason: "expo_go" };
  return null;
}

/** A failed token fetch on a build without Firebase says so in its message. */
export function isMissingFirebase(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /firebase|google-services|FirebaseApp|default FirebaseApp/i.test(text);
}

export function createPush(deps: PushDeps) {
  let registeredToken: string | null = null;

  async function sendToken(token: string): Promise<void> {
    await deps.register({ platform: "android", push_token: token, app_version: deps.appVersion });
    registeredToken = token;
  }

  return {
    /**
     * `ask: false` (app start): register only if permission was already given.
     * `ask: true` (the person tapped "Turn on"): may show the system prompt.
     */
    async enable({ ask }: { ask: boolean }): Promise<PushState> {
      const unsupported = pushSupport(deps.platform, deps.isExpoGo);
      if (unsupported) return unsupported;
      let perm = await deps.getPermission();
      if (!perm.granted) {
        if (!perm.canAskAgain) return { kind: "blocked" };
        if (!ask) return { kind: "off" };
        perm = await deps.requestPermission();
        if (!perm.granted) return perm.canAskAgain ? { kind: "off" } : { kind: "blocked" };
      }
      let token: string;
      try {
        await deps.ensureChannel();
        token = await deps.getToken();
      } catch (err) {
        if (isMissingFirebase(err)) return { kind: "no_firebase" };
        return { kind: "failed", message: err instanceof Error ? err.message : String(err) };
      }
      try {
        await sendToken(token);
      } catch (err) {
        return { kind: "failed", message: err instanceof Error ? err.message : String(err) };
      }
      return { kind: "on" };
    },

    /** FCM rotated the token: tell the server, but only if this phone was registered. */
    async tokenChanged(token: string): Promise<void> {
      if (registeredToken === null || token === registeredToken) return;
      await sendToken(token);
    },

    /** Just before sign-out (still signed in). Best effort: sign-out must never fail here. */
    async forgetOnSignOut(): Promise<void> {
      const token = registeredToken;
      registeredToken = null;
      if (!token) return;
      try {
        await deps.unregister(token);
      } catch {
        // Offline or expired: the token moves to the next account that signs in on this
        // phone anyway (server side), and FCM drops it when the app is uninstalled.
      }
    },

    get registeredToken(): string | null {
      return registeredToken;
    },
  };
}

/** Which notification-settings text describes a push state. */
export function pushStateKey(state: PushState): StringKey {
  switch (state.kind) {
    case "on":
      return "nset.pushOn";
    case "off":
      return "nset.pushOff";
    case "blocked":
      return "nset.pushBlocked";
    case "no_firebase":
      return "nset.pushNoFirebase";
    case "failed":
      return "nset.pushFailed";
    case "unsupported":
      return state.reason === "expo_go"
        ? ("nset.pushExpoGo")
        : state.reason === "ios_later"
          ? ("nset.pushIosLater")
          : ("nset.pushWeb");
  }
}

const CHANNEL_ID = "default";
const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/** The app's one push instance, wired to expo-notifications and the API. */
export const push = createPush({
  platform: Platform.OS,
  isExpoGo: IS_EXPO_GO,
  appVersion: Constants.expoConfig?.version ?? null,
  getPermission: () => Notifications.getPermissionsAsync(),
  requestPermission: () => Notifications.requestPermissionsAsync(),
  ensureChannel: async () => {
    // Android 8+ shows nothing without a channel; FCM messages with no channel id use this.
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: "Gigssy alerts",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  },
  getToken: async () => (await Notifications.getDevicePushTokenAsync()).data as string,
  register: async (body) => {
    await api.post("/v1/me/devices", { body });
  },
  unregister: async (pushToken) => {
    await api.delete("/v1/me/devices", { body: { push_token: pushToken } });
  },
});

/**
 * Signed-in app start: quiet registration plus token-rotation updates (no prompt). Tapping a
 * push opens the inbox, where the alert itself says where to go (inboxTarget); the server's
 * push carries only a title and text, never personal data.
 */
export function usePushRegistration(signedIn: boolean): void {
  useEffect(() => {
    if (!signedIn || pushSupport(Platform.OS, IS_EXPO_GO)) return;
    // With the app open, still show the banner: the alert may be about this gig. On Android
    // the drop-down banner only shows when sound is allowed (expo-notifications docs).
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    void push.enable({ ask: false });
    const tokenSub = Notifications.addPushTokenListener((t) => {
      if (typeof t.data === "string") void push.tokenChanged(t.data).catch(() => undefined);
    });
    const tapSub = Notifications.addNotificationResponseReceivedListener(() => router.push("/inbox"));
    // Opened from a push while the app was closed.
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) {
        router.push("/inbox");
        void Notifications.clearLastNotificationResponseAsync();
      }
    });
    return () => {
      tokenSub.remove();
      tapSub.remove();
    };
  }, [signedIn]);
}
