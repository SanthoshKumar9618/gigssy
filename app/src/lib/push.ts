import { useEffect } from "react";
import { Platform } from "react-native";
import { type Href, router } from "expo-router";
import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import { friendlyMessage, isApiError } from "../api/errors";
import { api } from "../api/instance";
import { type StringKey, translate } from "../i18n";
import { colors } from "../theme/tokens";
import { isTab, pushTarget } from "./notifications";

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
        if (isApiError(err)) return { kind: "failed", message: friendlyMessage(err) }; // never "NETWORK_ERROR"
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

/**
 * One line each in the phone's own notification settings, so news can be silenced and messages kept.
 * The server names the channel of every push (backend: notifications/domain/push.py); the names must
 * match. `loud` also drops down over what is open. Android keeps a channel's loudness once it exists,
 * so changing it later needs a new id. `default` is for a server that names none yet.
 */
export const CHANNELS: readonly { id: string; name: StringKey; level: "HIGH" | "DEFAULT" | "LOW" }[] = [
  { id: "messages", name: "push.messages", level: "HIGH" },
  { id: "gigs", name: "push.gigs", level: "HIGH" },
  { id: "reminders", name: "push.reminders", level: "HIGH" },
  { id: "nearby", name: "push.nearby", level: "DEFAULT" },
  { id: "account", name: "push.account", level: "DEFAULT" },
  { id: "news", name: "push.news", level: "LOW" },
  { id: "default", name: "push.other", level: "DEFAULT" },
];
// The same check expo-notifications uses before it throws in Expo Go. Constants.executionEnvironment
// let Expo Go through on SDK 58 (the push listener then crashed the app after sign-in).
const IS_EXPO_GO = isRunningInExpoGo();

/**
 * Loaded on first use, not with the file: just importing expo-notifications prints two warnings
 * in Expo Go, where push can't work anyway. Every caller below runs only after pushSupport().
 */
function notifications(): typeof import("expo-notifications") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- must stay out of start-up
  return require("expo-notifications");
}

/** The app's one push instance, wired to expo-notifications and the API. */
export const push = createPush({
  platform: Platform.OS,
  isExpoGo: IS_EXPO_GO,
  appVersion: Constants.expoConfig?.version ?? null,
  getPermission: () => notifications().getPermissionsAsync(),
  requestPermission: () => notifications().requestPermissionsAsync(),
  ensureChannel: async () => {
    // Android 8+ shows nothing without a channel. Again = only the name changes (another language).
    const n = notifications();
    for (const c of CHANNELS) {
      await n.setNotificationChannelAsync(c.id, {
        name: translate(c.name),
        importance: n.AndroidImportance[c.level],
        lightColor: colors.brand,
      });
    }
  },
  getToken: async () => (await notifications().getDevicePushTokenAsync()).data as string,
  register: async (body) => {
    await api.post("/v1/me/devices", { body });
  },
  unregister: async (pushToken) => {
    await api.delete("/v1/me/devices", { body: { push_token: pushToken } });
  },
});

function openPush(response: { notification: { request: { content: { data?: unknown }; trigger?: unknown } } }): void {
  const { content, trigger } = response.notification.request;
  // Where Android puts the data depends on whether the app was open when the push came.
  const remote = (trigger as { remoteMessage?: { data?: object } } | null)?.remoteMessage?.data;
  const target = pushTarget({ ...remote, ...(content.data as object | undefined) });
  if (isTab(target)) router.dismissTo(target as Href);
  else router.push(target as Href);
}

/**
 * Signed-in app start: quiet registration plus token-rotation updates (no prompt). Tapping a
 * push opens the page it is about, like tapping the same alert in the inbox (pushTarget). The push
 * carries its kind and ids for that, never chat text, a phone number or an address.
 */
export function usePushRegistration(signedIn: boolean): void {
  useEffect(() => {
    if (!signedIn || pushSupport(Platform.OS, IS_EXPO_GO)) return;
    // With the app open, still show the banner: the alert may be about this gig. On Android
    // the drop-down banner only shows when sound is allowed (expo-notifications docs).
    notifications().setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    void push.enable({ ask: false });
    const tokenSub = notifications().addPushTokenListener((t) => {
      if (typeof t.data === "string") void push.tokenChanged(t.data).catch(() => undefined);
    });
    const tapSub = notifications().addNotificationResponseReceivedListener(openPush);
    // Opened from a push while the app was closed.
    void notifications().getLastNotificationResponseAsync().then((r) => {
      if (r) {
        openPush(r);
        void notifications().clearLastNotificationResponseAsync();
      }
    });
    return () => {
      tokenSub.remove();
      tapSub.remove();
    };
  }, [signedIn]);
}
