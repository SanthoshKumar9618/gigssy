import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import AllowNotificationsScreen from "../app/allow-notifications";

const mockEnable = jest.fn();
const mockRouter = { replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("../src/lib/push", () => ({ push: { enable: (o: unknown) => mockEnable(o) } }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

beforeEach(() => jest.resetAllMocks());

it("gives the reasons first; the phone's question opens only from the button", async () => {
  mockEnable.mockResolvedValue({ kind: "off" });
  await render(<AllowNotificationsScreen />);
  await waitFor(() => expect(screen.getByText("Don't miss a gig")).toBeOnTheScreen());
  expect(mockEnable.mock.calls).toEqual([[{ ask: false }]]);
  await fireEvent.press(screen.getByRole("button", { name: "Turn on phone notifications" }));
  expect(mockEnable).toHaveBeenLastCalledWith({ ask: true });
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)/feed"));
});

it("Not now goes on to the app without asking", async () => {
  mockEnable.mockResolvedValue({ kind: "off" });
  await render(<AllowNotificationsScreen />);
  await fireEvent.press(await screen.findByRole("button", { name: "Not now" }));
  expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)/feed");
  expect(mockEnable).toHaveBeenCalledTimes(1);
});

it.each([{ kind: "on" }, { kind: "blocked" }, { kind: "no_firebase" }, { kind: "unsupported", reason: "expo_go" }])(
  "is skipped where a yes could change nothing: %j",
  async (state) => {
    mockEnable.mockResolvedValue(state);
    await render(<AllowNotificationsScreen />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)/feed"));
    expect(screen.queryByText("Don't miss a gig")).toBeNull();
  },
);

it("a sign-up is never stuck here when the push check itself fails", async () => {
  mockEnable.mockRejectedValue(new Error("boom"));
  await render(<AllowNotificationsScreen />);
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)/feed"));
});
