import React from "react";
import { TurboModuleRegistry } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import WorkersMapScreen from "../app/workers-map";
import { ApiError } from "../src/api/errors";
import { mapQuery, onScreen } from "../src/lib/clusterMap";

/** M4: the client's map of worker counts. The drawing itself is checked on a phone. */

const mockGet = jest.fn();
const mockPush = jest.fn();
const mockEase = jest.fn();
const mockHome = { city: "blr" as string | null };
let mockStart: unknown;

const BLR = { center: [77.5946, 12.9716], zoom: 11, bearing: 0, pitch: 0, bounds: [77.5, 12.8, 77.7, 13.1] };
const CELLS = [
  { lat: 12.98, lng: 77.58, count_band: "5+" },
  { lat: 12.9, lng: 77.62, count_band: "50+" },
  { lat: 13.3, lng: 77.62, count_band: "3+" }, // outside the screen
];

jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/config/env", () => ({
  ...jest.requireActual("../src/config/env"),
  MAP_STYLE_URL: "https://api.maptiler.com/maps/streets-v2/style.json?key=test-key",
}));
jest.mock("../src/auth/SessionContext", () => ({ useSession: () => ({ status: "signedIn" }) }));
jest.mock("../src/realtime/ChatSocketProvider", () => ({ useChatSocket: () => ({}) }));
jest.mock("../src/api/instance", () => ({ api: { get: (path: string, opts: unknown) => mockGet(path, opts) } }));
jest.mock("@maplibre/maplibre-react-native", () => {
  const { useImperativeHandle } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return {
    Map: ({ ref, children, ...props }: { ref: unknown; children: unknown }) => {
      useImperativeHandle(ref, () => ({ getViewState: async () => BLR }));
      return <View {...props}>{children}</View>;
    },
    Camera: ({ ref, initialViewState }: { ref: unknown; initialViewState: unknown }) => {
      useImperativeHandle(ref, () => ({ easeTo: mockEase, zoomTo: jest.fn() }));
      mockStart = initialViewState;
      return null;
    },
    GeoJSONSource: ({ children, ...props }: { children: unknown }) => <View {...props}>{children}</View>,
    Layer: () => null,
    LogManager: { onLog: jest.fn() },
    TransformRequestManager: { addHeader: jest.fn() },
  };
});

let clusters: (query: Record<string, unknown>) => unknown;
const asked = () => mockGet.mock.calls.filter(([p]) => p === "/v1/maps/clusters").map(([, o]) => o.query);

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <WorkersMapScreen />
    </QueryClientProvider>,
  );
  await waitFor(() => screen.getByTestId("map"));
  await act(async () => void fireEvent(screen.getByTestId("map"), "didFinishLoadingMap", {}));
}
const move = (view: object) =>
  act(async () => void fireEvent(screen.getByTestId("map"), "regionDidChange", { nativeEvent: { ...BLR, userInteraction: true, ...view } }));
const drawn = () => screen.getByTestId("circles").props.data.features;

beforeEach(() => {
  jest.clearAllMocks();
  mockHome.city = "blr";
  jest.spyOn(TurboModuleRegistry, "get").mockReturnValue({} as never);
  clusters = () => ({ cells: CELLS });
  mockGet.mockImplementation(async (path: string, opts: { query: Record<string, unknown> }) => {
    if (path === "/v1/me") return { home_city_code: mockHome.city };
    if (path === "/v1/meta")
      return {
        categories: [{ code: "delivery", name: "Delivery" }],
        cities: [{ code: "blr", name: "Bengaluru", is_live: true, lat: 12.95, lng: 77.6 }],
      };
    return clusters(opts.query);
  });
});

describe("what is asked", () => {
  const bounds = { west: 77.501, south: 12.801, east: 77.699, north: 13.099 };

  it("rounds the box outwards, so a small nudge asks nothing new", () => {
    const first = mapQuery("workers", { zoom: 11.7, bounds });
    expect(first).toEqual({ bbox: "77.50,12.80,77.70,13.10", zoom: 11 });
    expect(mapQuery("workers", { zoom: 11.2, bounds: { ...bounds, west: 77.503 } })).toEqual(first);
  });

  it("asks nothing when too far out, and treats every close zoom as 12", () => {
    expect(mapQuery("workers", null)).toBeNull();
    expect(mapQuery("workers", { zoom: 8.9, bounds })).toBeNull();
    expect(mapQuery("workers", { zoom: 17, bounds })?.zoom).toBe(12);
  });

  it("counts only the squares on screen", () => {
    expect(onScreen(CELLS, { west: 77.5, south: 12.8, east: 77.7, north: 13.1 })).toHaveLength(2);
  });
});

describe("the map", () => {
  it("opens on the home city, asks once and draws one circle per area", async () => {
    await open();
    expect(mockStart).toEqual({ center: [77.6, 12.95], zoom: 11 });
    await screen.findByText("2 areas with workers here");
    expect(asked()).toEqual([{ kind: "workers", bbox: "77.50,12.80,77.70,13.10", zoom: 11 }]);
    expect(drawn().map((f: { properties: { label: string } }) => f.properties.label)).toEqual(["5+", "50+", "3+"]);
    expect(screen.getByText(/not one person's place/)).toBeTruthy();
  });

  it("opens on the pilot city when no home city is known", async () => {
    mockHome.city = null;
    await open();
    expect(mockStart).toEqual({ center: [77.5946, 12.9716], zoom: 11 });
  });

  it("says so when no area has enough workers", async () => {
    clusters = () => ({ cells: [] });
    await open();
    expect(await screen.findByText("No area here has 3 or more workers yet")).toBeTruthy();
  });

  it("asks to zoom in, without calling the server, when the map is too far out", async () => {
    await open();
    await screen.findByText("2 areas with workers here");
    await move({ zoom: 6 });
    expect(screen.getByText("Zoom in to see workers")).toBeTruthy();
    expect(drawn()).toEqual([]);
    expect(asked()).toHaveLength(1);
  });

  it("asks to zoom in when the server finds the area too large", async () => {
    clusters = () => Promise.reject(new ApiError(422, "MAP_AREA_TOO_LARGE"));
    await open();
    expect(await screen.findByText("Zoom in to see workers")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("never lets a late answer for the old place replace the new one", async () => {
    let answerOld: (v: unknown) => void = () => {};
    clusters = ({ bbox }) =>
      String(bbox).startsWith("77.50") ? new Promise((done) => (answerOld = done)) : { cells: [{ lat: 12.3, lng: 76.65, count_band: "10+" }] };
    await open();
    await move({ bounds: [76.6, 12.2, 76.7, 12.4] });
    await screen.findByText("1 area with workers here");
    await act(async () => answerOld({ cells: CELLS }));
    expect(drawn()).toHaveLength(1);
    expect(drawn()[0].properties.label).toBe("10+");
  });

  it("filters by kind of work, and doesn't show the old circles meanwhile", async () => {
    await open();
    await screen.findByText("2 areas with workers here");
    clusters = () => new Promise(() => {});
    await fireEvent.press(screen.getByRole("button", { name: "Delivery" }));
    expect(asked()[1]).toMatchObject({ category: "delivery" });
    expect(drawn()).toEqual([]);
    expect(screen.getByText("Looking for workers…")).toBeTruthy();
  });

  it("offers another try after a failure", async () => {
    clusters = () => Promise.reject(new ApiError(0, "NETWORK_ERROR"));
    await open();
    const again = await screen.findByRole("button", { name: "Try again" });
    clusters = () => ({ cells: CELLS });
    await fireEvent.press(again);
    expect(await screen.findByText("2 areas with workers here")).toBeTruthy();
  });

  it("moves one step closer when a circle is tapped, and leads to posting", async () => {
    await open();
    await screen.findByText("2 areas with workers here");
    await act(async () =>
      void fireEvent(screen.getByTestId("circles"), "press", {
        nativeEvent: { features: [{ geometry: { type: "Point", coordinates: [77.58, 12.98] } }] },
      }),
    );
    expect(mockEase).toHaveBeenCalledWith({ center: [77.58, 12.98], zoom: 12 });
    await fireEvent.press(screen.getByRole("button", { name: "Post a new gig" }));
    expect(mockPush).toHaveBeenCalledWith("/jobs/new");
  });
});
