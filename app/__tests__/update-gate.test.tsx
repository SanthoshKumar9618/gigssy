import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
import appJson from "../app.json";
import { APP_VERSION, createApiClient } from "../src/api/client";
import { isTooOld, reportTooOld } from "../src/api/upgrade";
import { memoryTokenStore } from "../src/auth/tokenStore";
import { UpdateGate } from "../src/components/UpdateGate";

const mockGet = jest.fn();
const mockOpen = jest.fn();
const mockInvalidate = jest.fn();
jest.mock("../src/api/instance", () => ({ api: { get: (...a: unknown[]) => mockGet(...a) } }));
jest.mock("../src/lib/links", () => ({ openLink: (u: string) => mockOpen(u) }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { android: { package: "com.gigssy.app" } } } }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

const realOS = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks();
  reportTooOld(false);
  Platform.OS = "android";
});
afterAll(() => {
  Platform.OS = realOS;
});

const answer = (status: number, body: unknown) =>
  ({ status, ok: status < 300, text: async () => JSON.stringify(body) }) as unknown as Response;

it("the server refusing the version is noticed on any request, and a good answer clears it", async () => {
  const replies = [answer(426, { code: "UPGRADE_REQUIRED" }), answer(500, { code: "INTERNAL" }), answer(200, {})];
  const client = createApiClient({
    baseUrl: "http://api",
    store: memoryTokenStore("refresh-0"),
    fetchImpl: (async () => replies.shift()!) as unknown as typeof fetch,
    onTooOld: reportTooOld,
  });
  const ask = () => client.get("/v1/meta", { anonymous: true });
  await expect(ask()).rejects.toMatchObject({ code: "UPGRADE_REQUIRED" });
  expect(isTooOld()).toBe(true);
  await expect(ask()).rejects.toBeTruthy(); // a server problem proves nothing about the version
  expect(isTooOld()).toBe(true);
  await ask();
  expect(isTooOld()).toBe(false);
});

it("covers the app only while the version is too old, and opens this app's Play Store page", async () => {
  await render(<UpdateGate />);
  expect(screen.queryByText("Update Gigssy")).toBeNull();
  await act(async () => reportTooOld(true));
  expect(screen.getByText("Update Gigssy")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Open Play Store" }));
  expect(mockOpen).toHaveBeenCalledWith("https://play.google.com/store/apps/details?id=com.gigssy.app");
});

it("Check again: says it is still old, or goes away and loads everything again", async () => {
  reportTooOld(true);
  await render(<UpdateGate />);
  mockGet.mockRejectedValueOnce(new Error("426"));
  await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
  expect(screen.getByText("This is still the old version. Update it first.")).toBeOnTheScreen();
  mockGet.mockImplementationOnce(async () => reportTooOld(false));
  await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
  expect(screen.queryByText("Update Gigssy")).toBeNull();
  expect(mockInvalidate).toHaveBeenCalledTimes(1);
});

it("on iPhone there is no store link yet, so it says how to do it by hand", async () => {
  Platform.OS = "ios";
  reportTooOld(true);
  await render(<UpdateGate />);
  expect(screen.queryByRole("button", { name: "Open Play Store" })).toBeNull();
  expect(screen.getByText(/app store, search for Gigssy/)).toBeOnTheScreen();
});

it("the version sent to the server is the version in the store build", () => {
  // If only app.json were raised, a fresh install would still be refused as too old.
  expect(APP_VERSION).toBe(appJson.expo.version);
});
