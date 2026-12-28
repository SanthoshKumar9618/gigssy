import * as Location from "expo-location";
import { AppState } from "react-native";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { preciseFix, useCurrentLocation } from "../src/lib/location";

jest.mock("expo-location", () => ({
  Accuracy: { Balanced: 3, High: 4 },
  requestForegroundPermissionsAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));
const loc = jest.mocked(Location);
const HERE = { coords: { latitude: 12.97, longitude: 77.64 } } as never;
const NO = { status: "denied", granted: false, canAskAgain: false } as never;
const YES = { status: "granted", granted: true, canAskAgain: true } as never;

beforeEach(() => jest.resetAllMocks());

it("location switched on in the phone's settings is noticed on return", async () => {
  let change: (s: string) => void = () => undefined;
  jest.spyOn(AppState, "addEventListener").mockImplementation((_t, fn) => {
    change = fn as never;
    return { remove: jest.fn() } as never;
  });
  loc.getForegroundPermissionsAsync.mockResolvedValueOnce(NO).mockResolvedValueOnce(NO).mockResolvedValue(YES);
  loc.getLastKnownPositionAsync.mockResolvedValue(HERE);
  const { result } = await renderHook(() => useCurrentLocation());
  await waitFor(() => expect(result.current.state).toEqual({ status: "denied", canAskAgain: false }));
  await act(async () => change("active")); // came back without changing it
  expect(result.current.state.status).toBe("denied");
  await act(async () => change("active"));
  await waitFor(() => expect(result.current.state).toEqual({ status: "ready", coords: { lat: 12.97, lng: 77.64 } }));
});

it("never asked: waits for the reason to be read, and only the button opens the phone's question", async () => {
  loc.getForegroundPermissionsAsync.mockResolvedValue({ status: "undetermined", granted: false, canAskAgain: true } as never);
  loc.requestForegroundPermissionsAsync.mockResolvedValueOnce(YES);
  loc.getLastKnownPositionAsync.mockResolvedValue(HERE);
  const { result } = await renderHook(() => useCurrentLocation());
  await waitFor(() => expect(result.current.state).toEqual({ status: "ask" }));
  expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  await act(async () => result.current.retry());
  expect(loc.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(result.current.state).toEqual({ status: "ready", coords: { lat: 12.97, lng: 77.64 } });
});

it("preciseFix asks for permission first", async () => {
  loc.requestForegroundPermissionsAsync.mockResolvedValueOnce(YES).mockResolvedValueOnce(NO);
  loc.getCurrentPositionAsync.mockResolvedValue(HERE);
  await expect(preciseFix()).resolves.toEqual({ lat: 12.97, lng: 77.64 });
  await expect(preciseFix()).rejects.toThrow("LOCATION_DENIED");
  expect(loc.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
});
