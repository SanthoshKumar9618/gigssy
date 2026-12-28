/**
 * F2.6 push registration: when the app may ask, what it sends to the server, and what it
 * tells the person. The phone side (expo-notifications) is replaced by fakes.
 */
jest.mock("../src/api/instance", () => ({ api: { post: jest.fn(), delete: jest.fn() } }));
jest.mock("expo-notifications", () => ({}));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));

import { createPush, isMissingFirebase, pushStateKey, pushSupport, type PushDeps } from "../src/lib/push";
import { ApiError } from "../src/api/errors";

type Perm = { granted: boolean; canAskAgain: boolean };

function fakeDeps(over: Partial<PushDeps> & { perm?: Perm; afterAsk?: Perm } = {}) {
  const calls = { asked: 0, registered: [] as unknown[], unregistered: [] as string[] };
  const deps: PushDeps = {
    platform: "android",
    isExpoGo: false,
    appVersion: "1.0.0",
    getPermission: async () => over.perm ?? { granted: true, canAskAgain: true },
    requestPermission: async () => {
      calls.asked += 1;
      return over.afterAsk ?? { granted: true, canAskAgain: true };
    },
    ensureChannel: async () => undefined,
    getToken: async () => "fcm-token-1",
    register: async (body) => {
      calls.registered.push(body);
    },
    unregister: async (token) => {
      calls.unregistered.push(token);
    },
    ...over,
  };
  return { deps, calls };
}

describe("where push can work", () => {
  it("Android builds only: not iPhone yet, not Expo Go, not web", () => {
    expect(pushSupport("android", false)).toBeNull();
    expect(pushSupport("android", true)).toEqual({ kind: "unsupported", reason: "expo_go" });
    expect(pushSupport("ios", false)).toEqual({ kind: "unsupported", reason: "ios_later" });
    expect(pushSupport("web", false)).toEqual({ kind: "unsupported", reason: "web" });
  });

  it("never asks or registers where push can't work", async () => {
    const { deps, calls } = fakeDeps({ platform: "ios" });
    expect(await createPush(deps).enable({ ask: true })).toEqual({ kind: "unsupported", reason: "ios_later" });
    expect(calls.asked).toBe(0);
    expect(calls.registered).toEqual([]);
  });
});

describe("enable", () => {
  it("already allowed: registers the FCM token with the server, no prompt", async () => {
    const { deps, calls } = fakeDeps();
    const p = createPush(deps);
    expect(await p.enable({ ask: false })).toEqual({ kind: "on" });
    expect(calls.asked).toBe(0);
    expect(calls.registered).toEqual([{ platform: "android", push_token: "fcm-token-1", app_version: "1.0.0" }]);
    expect(p.registeredToken).toBe("fcm-token-1");
  });

  it("app start never shows the system prompt", async () => {
    const { deps, calls } = fakeDeps({ perm: { granted: false, canAskAgain: true } });
    expect(await createPush(deps).enable({ ask: false })).toEqual({ kind: "off" });
    expect(calls.asked).toBe(0);
    expect(calls.registered).toEqual([]);
  });

  it("'Turn on' asks once; yes registers, no stays off", async () => {
    const yes = fakeDeps({ perm: { granted: false, canAskAgain: true } });
    expect(await createPush(yes.deps).enable({ ask: true })).toEqual({ kind: "on" });
    expect(yes.calls.asked).toBe(1);

    const no = fakeDeps({
      perm: { granted: false, canAskAgain: true },
      afterAsk: { granted: false, canAskAgain: true },
    });
    expect(await createPush(no.deps).enable({ ask: true })).toEqual({ kind: "off" });
    expect(no.calls.registered).toEqual([]);
  });

  it("refused for good: says to use phone settings and doesn't ask", async () => {
    const { deps, calls } = fakeDeps({ perm: { granted: false, canAskAgain: false } });
    expect(await createPush(deps).enable({ ask: true })).toEqual({ kind: "blocked" });
    expect(calls.asked).toBe(0);
    const later = fakeDeps({
      perm: { granted: false, canAskAgain: true },
      afterAsk: { granted: false, canAskAgain: false },
    });
    expect(await createPush(later.deps).enable({ ask: true })).toEqual({ kind: "blocked" });
  });

  it("a build without Firebase says so instead of a raw error", async () => {
    const { deps, calls } = fakeDeps({
      getToken: async () => {
        throw new Error("Default FirebaseApp is not initialized in this process com.gigssy.app");
      },
    });
    expect(await createPush(deps).enable({ ask: false })).toEqual({ kind: "no_firebase" });
    expect(calls.registered).toEqual([]);
  });

  it("server or network failure is reported and the token isn't remembered", async () => {
    const { deps } = fakeDeps({
      register: async () => {
        throw new Error("No connection");
      },
    });
    const p = createPush(deps);
    expect(await p.enable({ ask: false })).toEqual({ kind: "failed", message: "No connection" });
    expect(p.registeredToken).toBeNull();
  });
});

it("an API failure is worded for people, never as NETWORK_ERROR", async () => {
  const { deps } = fakeDeps({
    register: async () => {
      throw new ApiError(0, "NETWORK_ERROR");
    },
  });
  const state = await createPush(deps).enable({ ask: false });
  expect(state).toEqual({ kind: "failed", message: expect.stringMatching(/No internet connection/) });
});

describe("token changes and sign-out", () => {
  it("a rotated token is sent again, only if this phone was registered", async () => {
    const { deps, calls } = fakeDeps();
    const p = createPush(deps);
    await p.tokenChanged("fcm-token-2");
    expect(calls.registered).toEqual([]); // never registered: nothing to update
    await p.enable({ ask: false });
    await p.tokenChanged("fcm-token-1"); // same token: no call
    await p.tokenChanged("fcm-token-2");
    expect(calls.registered).toHaveLength(2);
    expect(p.registeredToken).toBe("fcm-token-2");
  });

  it("sign-out removes this phone's token from the server, once", async () => {
    const { deps, calls } = fakeDeps();
    const p = createPush(deps);
    await p.enable({ ask: false });
    await p.forgetOnSignOut();
    await p.forgetOnSignOut();
    expect(calls.unregistered).toEqual(["fcm-token-1"]);
    expect(p.registeredToken).toBeNull();
  });

  it("sign-out never fails because the server can't be reached", async () => {
    const { deps } = fakeDeps({
      unregister: async () => {
        throw new Error("offline");
      },
    });
    const p = createPush(deps);
    await p.enable({ ask: false });
    await expect(p.forgetOnSignOut()).resolves.toBeUndefined();
  });
});

describe("texts", () => {
  it("each state has its own message", () => {
    expect(pushStateKey({ kind: "on" })).toBe("nset.pushOn");
    expect(pushStateKey({ kind: "off" })).toBe("nset.pushOff");
    expect(pushStateKey({ kind: "blocked" })).toBe("nset.pushBlocked");
    expect(pushStateKey({ kind: "no_firebase" })).toBe("nset.pushNoFirebase");
    expect(pushStateKey({ kind: "failed", message: "x" })).toBe("nset.pushFailed");
    expect(pushStateKey({ kind: "unsupported", reason: "expo_go" })).toBe("nset.pushExpoGo");
    expect(pushStateKey({ kind: "unsupported", reason: "ios_later" })).toBe("nset.pushIosLater");
    expect(pushStateKey({ kind: "unsupported", reason: "web" })).toBe("nset.pushWeb");
  });

  it("recognises a missing Firebase setup", () => {
    expect(isMissingFirebase(new Error("Default FirebaseApp is not initialized"))).toBe(true);
    expect(isMissingFirebase(new Error("Network request failed"))).toBe(false);
  });
});
