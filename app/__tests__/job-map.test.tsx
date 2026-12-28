import React from "react";
import { TurboModuleRegistry } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { JobMap } from "../src/components/maps/JobMap";
import { ApiError } from "../src/api/errors";
import { gigSpots, kmBetween, mapQuery, priceTag, spotKey } from "../src/lib/clusterMap";

/** M5: gigs on the worker's map. The drawing itself is checked on a phone. */

const mockGet = jest.fn();
const mockPush = jest.fn();
const mockEase = jest.fn();

const BLR = { center: [77.5946, 12.9716], zoom: 11, bearing: 0, pitch: 0, bounds: [77.5, 12.8, 77.7, 13.1] };
const gig = (job_id: string, over: object = {}) => ({
  job_id,
  title: `Gig ${job_id}`,
  category: "delivery",
  pay_paise: 80_000,
  pay_unit: "day",
  urgency: "normal",
  area_label: "Indiranagar",
  lat: 12.9775,
  lng: 77.6425,
  approximate: true,
  ...over,
});
const FAR = { cells: [{ lat: 12.98, lng: 77.58, count: 4 }, { lat: 12.9, lng: 77.62, count: 12 }], jobs: [], more_jobs: false };
const NEAR = { cells: [], jobs: [gig("a"), gig("b", { urgency: "urgent" }), gig("c", { lat: 12.9825 })], more_jobs: false };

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
    Camera: ({ ref }: { ref: unknown }) => {
      useImperativeHandle(ref, () => ({ easeTo: mockEase, zoomTo: jest.fn() }));
      return null;
    },
    GeoJSONSource: ({ children, ...props }: { children: unknown }) => <View {...props}>{children}</View>,
    Layer: () => null,
    UserLocation: () => <View testID="me" />,
    LogManager: { onLog: jest.fn() },
    TransformRequestManager: { addHeader: jest.fn() },
  };
});

let clusters: (query: Record<string, unknown>) => unknown;
const asked = () => mockGet.mock.calls.filter(([p]) => p === "/v1/maps/clusters").map(([, o]) => o.query);

async function open(props: Partial<React.ComponentProps<typeof JobMap>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <JobMap start={{ lat: 12.97, lng: 77.6 }} categories={null} search={null} {...props} />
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
  jest.spyOn(TurboModuleRegistry, "get").mockReturnValue({} as never);
  clusters = ({ zoom }) => (Number(zoom) >= 14 ? NEAR : FAR);
  mockGet.mockImplementation(async (_path: string, opts: { query: Record<string, unknown> }) => clusters(opts.query));
});

const CLOSE = { zoom: 15.2, bounds: [77.63, 12.97, 77.65, 12.99] };
const tap = (lat: number, lng: number) =>
  act(async () =>
    void fireEvent(screen.getByTestId("circles"), "press", {
      nativeEvent: { features: [{ geometry: { type: "Point", coordinates: [lng, lat] } }] },
    }),
  );
const labels = () => drawn().map((f: { properties: { label: string } }) => f.properties.label);

describe("what is asked and grouped", () => {
  it("asks for single gigs from zoom 14, and nothing changes closer than that", () => {
    const bounds = { west: 77.631, south: 12.971, east: 77.649, north: 12.989 };
    expect(mapQuery("gigs", { zoom: 13.9, bounds })?.zoom).toBe(13);
    expect(mapQuery("gigs", { zoom: 18, bounds })).toEqual({ bbox: "77.63,12.97,77.65,12.99", zoom: 14 });
  });

  it("puts gigs of one approximate place behind one circle", () => {
    const spots = gigSpots(NEAR.jobs as never);
    expect(spots.map((s) => [s.count, s.gigs.length])).toEqual([[2, 2], [1, 1]]);
    expect(spotKey({ lat: 12.97750001, lng: 77.6424999 })).toBe(spotKey(spots[0]));
  });
});

describe("pay and distance", () => {
  it("keeps the pay short and never rounds it up", () => {
    expect([80_000, 999_999, 1_000_000, 1_259_900, 12_000_000].map(priceTag)).toEqual(["₹800", "₹9999", "₹10k", "₹12.5k", "₹120k"]);
  });

  it("measures a straight line", () => {
    expect(kmBetween({ lat: 12.97, lng: 77.6 }, { lat: 12.97, lng: 77.6 })).toBe(0);
    expect(kmBetween({ lat: 12, lng: 77 }, { lat: 13, lng: 77 })).toBeCloseTo(111.2, 1);
  });
});

describe("the map", () => {
  it("shows where the person is from the start", async () => {
    await open();
    expect(screen.getByTestId("me")).toBeTruthy();
  });

  it("nothing of the chosen kind here: says so and offers all work", async () => {
    clusters = () => ({ cells: [], jobs: [], more_jobs: false });
    const onAllWork = jest.fn();
    await open({ categories: ["tuition"], onAllWork });
    expect(await screen.findByText("No gigs of this kind here")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Show all work" }));
    expect(onAllWork).toHaveBeenCalledTimes(1);
  });

  it("shows counts from afar; a tap moves closer until single gigs show", async () => {
    await open();
    await screen.findByText("16 gigs here");
    expect(asked()).toEqual([{ kind: "jobs", bbox: "77.50,12.80,77.70,13.10", zoom: 11 }]);
    expect(labels()).toEqual(["4", "12"]);
    await tap(12.98, 77.58);
    expect(mockEase).toHaveBeenCalledWith({ center: [77.58, 12.98], zoom: 13 });
    await move({ zoom: 13 });
    await tap(12.98, 77.58);
    expect(mockEase).toHaveBeenLastCalledWith({ center: [77.58, 12.98], zoom: 14 });
  });

  it("lists the gigs behind a circle and opens one", async () => {
    await open();
    await move(CLOSE);
    await screen.findByText("3 gigs here");
    expect(labels()).toEqual(["2", "₹800"]); // one gig alone shows its pay
    expect(screen.getByText(/Places are approximate/)).toBeTruthy();
    await tap(12.97750001, 77.6425);
    expect(mockEase).not.toHaveBeenCalled();
    expect(screen.getByText("Gig a")).toBeTruthy();
    expect(screen.queryByText("Gig c")).toBeNull();
    expect(screen.getByText("Indiranagar · ~4.7 km")).toBeTruthy();
    expect(drawn().map((f: { properties: { picked: boolean } }) => f.properties.picked)).toEqual([true, false]);
    await fireEvent.press(screen.getByText("Gig b"));
    expect(mockPush).toHaveBeenCalledWith("/jobs/b");
    await fireEvent.press(screen.getByRole("button", { name: "Close the list" }));
    expect(screen.queryByText("Gig a")).toBeNull();
  });

  it("closes the list when the map moves away from it", async () => {
    await open();
    await move(CLOSE);
    await screen.findByText("3 gigs here");
    await tap(12.9775, 77.6425);
    clusters = () => ({ cells: [], jobs: [], more_jobs: false });
    await move({ zoom: 15, bounds: [77.7, 12.8, 77.72, 12.82] });
    await screen.findByText("No gigs here. Move the map or zoom out.");
    expect(screen.queryByText("Gig a")).toBeNull();
  });

  it("sends the chosen kinds of work and words, in one steady order", async () => {
    await open({ categories: ["tuition", "delivery"], search: "sofa" });
    await waitFor(() => expect(asked()[0]).toMatchObject({ category: "delivery,tuition", q: "sofa" }));
  });

  it("says when there are more gigs than it shows, when to zoom in, and offers a retry", async () => {
    clusters = () => ({ ...NEAR, more_jobs: true });
    await open();
    expect(await screen.findByText(/Showing 200 gigs/)).toBeTruthy();
    await move({ zoom: 6 });
    expect(screen.getByText("Zoom in to see gigs")).toBeTruthy();
    clusters = () => Promise.reject(new ApiError(0, "NETWORK_ERROR"));
    await move(CLOSE);
    const again = await screen.findByRole("button", { name: "Try again" });
    clusters = () => NEAR;
    await fireEvent.press(again);
    expect(await screen.findByText("3 gigs here")).toBeTruthy();
  });
});
