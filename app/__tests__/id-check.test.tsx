import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { IdCheckCard } from "../src/components/IdCheckCard";
import { idCheckState } from "../src/lib/idCheck";
import { RoleProvider, useRoleMode } from "../src/state/RoleContext";

// Phase 1 of the sign-up journey (29 Dec 2026): the ID reminder and the side a new phone opens on.
const mockPush = jest.fn();
const mockRefetch = jest.fn();
let mockMe: { data?: { kyc_status?: string; roles?: string[] } };
let mockStatus = "signedIn";
const mockStore: Record<string, string> = {};
const mockFocus: (() => void)[] = [];

jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual("react");
  return {
    useRouter: () => ({ push: mockPush }),
    useFocusEffect: (run: () => void) => {
      useEffect(() => {
        mockFocus.push(run);
        run();
      }, [run]);
    },
  };
});
jest.mock("../src/api/queries", () => ({ useMe: () => ({ ...mockMe, isLoading: false, refetch: mockRefetch }) }));
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: mockStatus }) }));
jest.mock("expo-secure-store", () => ({
  getItemAsync: (k: string) => Promise.resolve(mockStore[k] ?? null),
  setItemAsync: (k: string, v: string) => Promise.resolve(void (mockStore[k] = v)),
  deleteItemAsync: (k: string) => Promise.resolve(void delete mockStore[k]),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockFocus.length = 0;
  mockStatus = "signedIn";
  for (const k of Object.keys(mockStore)) delete mockStore[k];
});

describe("the reminder", () => {
  it("never shows for a verified person, nor while the answer is unknown", async () => {
    expect(idCheckState("verified")).toBeNull();
    expect(idCheckState(undefined)).toBeNull();
    mockMe = { data: undefined }; // offline
    const view = await render(<IdCheckCard side="client" />);
    expect(screen.queryByText("Verify your ID")).toBeNull();
    mockMe = { data: { kyc_status: "verified" } };
    await view.rerender(<IdCheckCard side="client" />);
    expect(view.toJSON()).toBeNull();
    expect(mockRefetch).not.toHaveBeenCalled(); // nothing left to wait for
  });

  it("says what it is needed for on each side, and opens the ID page", async () => {
    mockMe = { data: { kyc_status: "none" } };
    const view = await render(<IdCheckCard side="client" />);
    expect(screen.getByText(/to post gigs/)).toBeTruthy();
    await view.rerender(<IdCheckCard side="freelancer" />);
    await fireEvent.press(screen.getByText(/to apply for gigs/));
    expect(mockPush).toHaveBeenCalledWith("/why-id"); // not started: first why we ask
  });

  it("tells waiting and refused apart", async () => {
    mockMe = { data: { kyc_status: "in_review" } };
    const view = await render(<IdCheckCard side="client" />);
    await fireEvent.press(screen.getByText("Your ID is being checked"));
    expect(mockPush).toHaveBeenLastCalledWith("/(auth)/kyc");
    mockMe = { data: { kyc_status: "rejected" } };
    await view.rerender(<IdCheckCard side="client" />);
    expect(screen.getByText("Your ID check didn't pass")).toBeTruthy();
  });

  it("asks again when the page is shown again, and goes away once verified", async () => {
    mockMe = { data: { kyc_status: "in_review" } };
    const view = await render(<IdCheckCard side="client" />);
    await act(async () => mockFocus.forEach((run) => run()));
    expect(mockRefetch).toHaveBeenCalledTimes(2);
    mockMe = { data: { kyc_status: "verified" } };
    await view.rerender(<IdCheckCard side="client" />);
    expect(view.toJSON()).toBeNull();
  });
});

describe("the side the app opens on", () => {
  let pick: (side: "client" | "freelancer") => void;
  function Side() {
    const { mode, setMode } = useRoleMode();
    pick = setMode;
    return <Text>{`side:${mode}`}</Text>;
  }
  const page = () => (
    <RoleProvider>
      <Side />
    </RoleProvider>
  );

  it("follows the account on a phone with no saved side", async () => {
    mockMe = { data: { roles: ["client"] } };
    await render(page());
    expect(await screen.findByText("side:client")).toBeTruthy();
  });

  it("is Find work for somebody who does both, also with a staff role", async () => {
    mockMe = { data: { roles: ["admin", "client", "freelancer"] } };
    await render(page());
    await act(async () => undefined);
    expect(screen.getByText("side:freelancer")).toBeTruthy();
  });

  it("keeps the side saved on this phone over the account's role", async () => {
    mockStore["gigssy.active_mode"] = "freelancer";
    mockMe = { data: { roles: ["client"] } };
    await render(page());
    await act(async () => undefined);
    expect(screen.getByText("side:freelancer")).toBeTruthy();
  });

  it("forgets the last person's side when they sign out", async () => {
    mockMe = { data: { roles: ["client", "freelancer"] } };
    const view = await render(page());
    await act(async () => pick("client"));
    expect(screen.getByText("side:client")).toBeTruthy();
    mockStatus = "signedOut";
    mockMe = {};
    await view.rerender(page());
    await act(async () => undefined);
    expect(mockStore["gigssy.active_mode"]).toBeUndefined();
    mockStatus = "signedIn";
    mockMe = { data: { roles: ["freelancer"] } };
    await view.rerender(page());
    await act(async () => undefined);
    expect(screen.getByText("side:freelancer")).toBeTruthy();
  });
});
