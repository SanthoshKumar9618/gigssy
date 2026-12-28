import { renderHook } from "@testing-library/react-native";
import { isPublicRoute, useSessionGate } from "../src/lib/sessionGate";

const mockDismissAll = jest.fn();
const mockReplace = jest.fn();
let mockStatus = "signedIn";
let mockSegments: string[] = [];
let mockCanDismiss = true;
const mockRouter = { canDismiss: () => mockCanDismiss, dismissAll: mockDismissAll, replace: mockReplace };

jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useSegments: () => mockSegments }));
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: mockStatus }) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = "signedOut";
  mockCanDismiss = true;
});

describe("useSessionGate", () => {
  it("session ends on a page above the tabs: closes it, and the tabs open sign-in", async () => {
    mockStatus = "signedIn";
    mockSegments = ["jobs", "[id]"];
    const { rerender } = await renderHook(() => useSessionGate());
    expect(mockDismissAll).not.toHaveBeenCalled();
    mockStatus = "signedOut";
    await rerender(undefined);
    expect(mockDismissAll).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("a link opened without an account: nothing underneath, so sign-in opens", async () => {
    mockSegments = ["chat", "[conversationId]"];
    mockCanDismiss = false;
    await renderHook(() => useSessionGate());
    expect(mockReplace).toHaveBeenCalledWith("/(auth)/login");
  });

  it.each([[["(auth)", "signup"]], [["(auth)", "forgot-password"]], [["(tabs)", "feed"]], [["language"]], [[]]])(
    "leaves %j alone",
    async (segments) => {
      mockSegments = segments;
      await renderHook(() => useSessionGate());
      expect(mockDismissAll).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    },
  );

  it("ID verification needs an account although it sits next to the sign-in screens", () => {
    expect(isPublicRoute(["(auth)", "kyc"])).toBe(false);
  });
});
