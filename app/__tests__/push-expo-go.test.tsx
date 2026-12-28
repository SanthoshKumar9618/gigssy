/**
 * Regression (15 Dec 2026): in Expo Go on Android, expo-notifications throws from
 * addPushTokenListener, which crashed the app after sign-in. The hook must not touch it there.
 */
import { renderHook } from "@testing-library/react-native";

const mockAddTokenListener = jest.fn();
const mockSetHandler = jest.fn();
const mockLoaded = jest.fn();

jest.mock("../src/api/instance", () => ({ api: { post: jest.fn(), delete: jest.fn() } }));
jest.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("expo-notifications", () => (mockLoaded(), {
  addPushTokenListener: (...args: unknown[]) => {
    mockAddTokenListener(...args);
    return { remove: jest.fn() };
  },
  setNotificationHandler: (...args: unknown[]) => mockSetHandler(...args),
  addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }),
  getLastNotificationResponseAsync: async () => null,
  getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }),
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
