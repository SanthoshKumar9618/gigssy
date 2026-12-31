import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import SuspendedScreen from "../app/suspended";

const mockRefetch = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockOpen = jest.fn();
let mockMe: Record<string, unknown>;

jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, push: mockPush }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/lib/links", () => ({ openLink: (u: string) => mockOpen(u) }));
jest.mock("../src/api/client", () => ({ friendlyMessage: (e: Error) => e.message }));
jest.mock("../src/api/queries", () => ({
  useMe: () => ({ isPending: false, isError: false, isFetching: false, refetch: mockRefetch, ...mockMe }),
  useMeta: () => ({ data: { legal: { terms_url: "https://x/terms" } } }),
}));

beforeEach(() => jest.clearAllMocks());

it("explains the suspension with the newest status, and links the rules", async () => {
  mockMe = { data: { status: "suspended" } };
  await render(<SuspendedScreen />);
  expect(mockRefetch).toHaveBeenCalled();
  expect(screen.getByText("Your account is suspended")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Read the rules" }));
  expect(mockOpen).toHaveBeenCalledWith("https://x/terms");
  await fireEvent.press(screen.getByRole("button", { name: "Ask us to look again" }));
  expect(mockPush).toHaveBeenCalledWith("/help/account?kind=appeal");
});

it("an old alert: waits for the server, then says the account is active", async () => {
  mockMe = { data: { status: "active" }, isFetching: true };
  const { rerender } = await render(<SuspendedScreen />);
  expect(screen.queryByText("Your account is active")).toBeNull();
  mockMe = { data: { status: "active" } };
  await rerender(<SuspendedScreen />);
  expect(screen.getByText("Your account is active")).toBeTruthy();
});
