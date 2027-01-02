/**
 * Regression (15 Dec 2026): in Expo Go on Android, expo-notifications throws from
 * addPushTokenListener, which crashed the app after sign-in. The hook must not touch it there.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { renderHook } from "@testing-library/react-native";

const mockAddTokenListener = jest.fn();
const mockSetHandler = jest.fn();
const mockLoaded = jest.fn();
const mockPush = jest.fn();
const mockChannel = jest.fn();
let mockTap: (r: unknown) => void = () => undefined;
let mockAllowed = false;

jest.mock("../src/api/instance", () => ({ api: { post: jest.fn(), delete: jest.fn() } }));
jest.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined }));
jest.mock("expo-router", () => ({ router: { push: (...a: unknown[]) => mockPush(...a), dismissTo: jest.fn() } }));
jest.mock("expo-notifications", () => (mockLoaded(), {
  addPushTokenListener: (...args: unknown[]) => {
    mockAddTokenListener(...args);
    return { remove: jest.fn() };
  },
  setNotificationHandler: (...args: unknown[]) => mockSetHandler(...args),
  addNotificationResponseReceivedListener: (fn: (r: unknown) => void) => {
    mockTap = fn;
    return { remove: jest.fn() };
  },
  setNotificationChannelAsync: async (...a: unknown[]) => void mockChannel(...a),
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
  getDevicePushTokenAsync: async () => ({ data: "tok" }),
  getLastNotificationResponseAsync: async () => null,
  getPermissionsAsync: async () => ({ granted: mockAllowed, canAskAgain: true }),
}));

/** Loads push.ts fresh, because it checks for Expo Go once, when the file loads. */
async function startSignedIn(inExpoGo: boolean): Promise<void> {
  let hook: (signedIn: boolean) => void = () => undefined;
  jest.isolateModules(() => {
    jest.doMock("react", () => mockReact);
    jest.doMock("react-native", () => ({ Platform: { OS: "android" } }));
    jest.doMock("expo", () => ({ isRunningInExpoGo: () => inExpoGo }));
    // What the phone reported: not "storeClient", even though it was Expo Go.
    jest.doMock("expo-constants", () => ({
      __esModule: true,
      default: { executionEnvironment: "bare", expoConfig: { version: "1.0.0" } },
      ExecutionEnvironment: { StoreClient: "storeClient" },
    }));
    hook = jest.requireActual<typeof import("../src/lib/push")>("../src/lib/push").usePushRegistration;
  });
  await renderHook(() => hook(true));
}

// The hook must share the renderer's React, not a fresh copy from isolateModules.
const mockReact = jest.requireActual<typeof import("react")>("react");

beforeEach(() => jest.clearAllMocks());

it("Expo Go: never loads expo-notifications (it warns on load) or adds its listener", async () => {
  await startSignedIn(true);
  expect(mockAddTokenListener).not.toHaveBeenCalled();
  expect(mockLoaded).not.toHaveBeenCalled();
  expect(mockSetHandler).not.toHaveBeenCalled();
});

it("the Gigssy build: still listens for token changes", async () => {
  await startSignedIn(false);
  expect(mockAddTokenListener).toHaveBeenCalledTimes(1);
});

it("a tap opens the page, whether the app was open or closed when the push came", async () => {
  await startSignedIn(false);
  const tap = (data: unknown, trigger?: unknown) => mockTap({ notification: { request: { content: { data }, trigger } } });
  tap({ type: "chat_message", conversation_id: "c1" });
  expect(mockPush).toHaveBeenLastCalledWith("/chat/c1");
  tap(undefined, { type: "push", remoteMessage: { data: { type: "gig_soon", job_id: "j1" } } });
  expect(mockPush).toHaveBeenLastCalledWith("/gig-day/j1");
  tap(null, null);
  expect(mockPush).toHaveBeenLastCalledWith("/inbox");
});

it("makes the same channels as the server sends to", async () => {
  mockAllowed = true;
  await startSignedIn(false);
  await new Promise((done) => setTimeout(done, 0));
  const made = mockChannel.mock.calls.map((c) => c[0] as string);
  const server = readFileSync(join(__dirname, "../../backend/gigssy/modules/notifications/domain/push.py"), "utf8");
  const sent = [...server.matchAll(/PushLook\("(\w+)"/g)].map((m) => m[1]);
  expect(sent.length).toBeGreaterThan(5);
  expect(made).toEqual(expect.arrayContaining(sent));
  expect(mockChannel).toHaveBeenCalledWith("messages", expect.objectContaining({ name: "Messages", importance: 4 }));
});
