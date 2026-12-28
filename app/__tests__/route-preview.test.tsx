import React from "react";
import { TurboModuleRegistry } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ApiError } from "../src/api/client";
import { RoutePreview } from "../src/components/maps/RoutePreview";

/** M6b: the way to a gig. The drawing itself is checked on a phone. */

const mockPost = jest.fn();
const mockAllowed = jest.fn();
const mockLocate = jest.fn();

jest.mock("../src/config/env", () => ({
  ...jest.requireActual("../src/config/env"),
  MAP_STYLE_URL: "https://api.maptiler.com/maps/streets-v2/style.json?key=test-key",
}));
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a), get: jest.fn() } }));
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn" }) }));
jest.mock("../src/lib/location", () => ({
  positionIfAllowed: () => mockAllowed(),
  locateOnce: () => mockLocate(),
  preciseFix: jest.fn(),
}));
jest.mock("@maplibre/maplibre-react-native", () => {
  const { View } = jest.requireActual("react-native");
  return {
    Map: ({ children, ...props }: { children: unknown }) => <View {...props}>{children}</View>,
    Camera: (props: object) => <View testID="camera" {...props} />,
    GeoJSONSource: ({ children, ...props }: { children: unknown }) => <View {...props}>{children}</View>,
    Layer: () => null,
    UserLocation: () => null,
    LogManager: { onLog: jest.fn() },
    TransformRequestManager: { addHeader: jest.fn() },
  };
});

const native = jest.spyOn(TurboModuleRegistry, "get");
const ME = { lat: 12.975612, lng: 77.606634 };
const GIG = { lat: 12.9345, lng: 77.6113 };
const LINE = [
  [77.6066, 12.9755],
  [77.6153, 12.95],
  [77.6115, 12.9342],
];
const WAY = { distance_m: 5606, duration_s: 856, line: LINE, ...GIG, attribution: "Route: GraphHopper, © OpenStreetMap contributors" };

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <RoutePreview jobId="job-1" to={GIG} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  native.mockReturnValue({} as never);
  mockAllowed.mockResolvedValue(ME);
  mockPost.mockResolvedValue(WAY);
});

it("location already allowed: draws the way at once, with distance, time and the credit", async () => {
  await show();
  expect(await screen.findByText("5.6 km, about 14 min by car")).toBeTruthy();
  expect(screen.getByText(/Without live traffic.*GraphHopper.*OpenStreetMap/)).toBeTruthy();
  expect(mockLocate).not.toHaveBeenCalled();
  // The position goes in the body, rounded to about 50 m.
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledWith("/v1/maps/routes", { body: { job_id: "job-1", lat: 12.976, lng: 77.607 } });
  expect(screen.getByTestId("route").props.data.geometry.coordinates).toEqual(LINE);
  const ends = screen.getByTestId("route-ends").props.data.features;
  expect(ends.map((f: { geometry: { coordinates: number[] } }) => f.geometry.coordinates)).toEqual([
    [ME.lng, ME.lat],
    [GIG.lng, GIG.lat],
  ]);
  // The camera opens on the whole way.
  expect(screen.getByTestId("camera").props.initialViewState.bounds).toEqual([77.6066, 12.9342, 77.6153, 12.975612]);
});

it("reading a gig asks for nothing: only a tap opens the permission question", async () => {
  mockAllowed.mockResolvedValue(null);
  mockLocate.mockResolvedValueOnce("denied").mockResolvedValueOnce(ME);
  await show();
  const button = await screen.findByRole("button", { name: "Show the way from here" });
  expect(mockLocate).not.toHaveBeenCalled();
  expect(mockPost).not.toHaveBeenCalled();
  await fireEvent.press(button);
  expect(await screen.findByText(/Allow location/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Show the way from here" }));
  expect(await screen.findByText(/5.6 km/)).toBeTruthy();
});

it("a long way is told in hours", async () => {
  mockPost.mockResolvedValue({ ...WAY, distance_m: 98_400, duration_s: 7_830 });
  await show();
  expect(await screen.findByText("98.4 km, about 2 h 11 min by car")).toBeTruthy();
});

it("no road: says so, without a pointless retry", async () => {
  mockPost.mockRejectedValue(new ApiError(422, "NO_ROUTE"));
  await show();
  expect(await screen.findByText("No road route found from where you are.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("service down: points to Navigate and tries again only when asked", async () => {
  mockPost.mockRejectedValue(new ApiError(503, "MAPS_UNAVAILABLE"));
  await show();
  expect(await screen.findByText(/Navigate still works/)).toBeTruthy();
  expect(mockPost).toHaveBeenCalledTimes(1);
  mockPost.mockResolvedValue(WAY);
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/5.6 km/)).toBeTruthy();
});

it("a build that can't draw a map still shows distance and time", async () => {
  native.mockReturnValue(null);
  await show();
  expect(await screen.findByText(/5.6 km/)).toBeTruthy();
  expect(screen.queryByTestId("route")).toBeNull();
});

it("leaving before the position is known does nothing", async () => {
  let tell: (at: typeof ME) => void = () => undefined;
  mockAllowed.mockReturnValue(new Promise((r) => (tell = r)));
  await show();
  await screen.unmount();
  await act(async () => tell(ME));
  await waitFor(() => expect(mockPost).not.toHaveBeenCalled());
});
