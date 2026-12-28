import React from "react";
import { TurboModuleRegistry } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { MAP_PATIENCE_MS, MapScreen, type MapScreenHandle } from "../src/components/maps/MapScreen";
import { mapStyleFrom } from "../src/config/env";
import { hideKeys, mapKit } from "../src/lib/mapKit";

/** M2: the map draws, or says in plain words why not. The real drawing is checked on a phone. */

const STYLE = "https://api.maptiler.com/maps/streets-v2/style.json?key=test-key";
const mockSetup = { style: STYLE as string | null };
const mockCamera = { easeTo: jest.fn(), zoomTo: jest.fn() };
const mockAttribution = jest.fn();
const mockLogs = { handler: null as null | ((e: { level: string; tag: string; message: string }) => boolean) };
const mockHeaders: { name: string; match: string; value: string }[] = [];
const mockFix = jest.fn();

jest.mock("../src/config/env", () => {
  const env = { ...jest.requireActual("../src/config/env") };
  return Object.defineProperty(env, "MAP_STYLE_URL", { get: () => mockSetup.style });
});
jest.mock("../src/lib/location", () => ({ preciseFix: () => mockFix() }));
jest.mock("@maplibre/maplibre-react-native", () => {
  const { useImperativeHandle } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return {
    Map: ({ ref, children, ...props }: { ref: unknown; children: unknown }) => {
      useImperativeHandle(ref, () => ({ showAttribution: mockAttribution }));
      return <View {...props}>{children}</View>;
    },
    Camera: ({ ref, ...props }: { ref: unknown }) => {
      useImperativeHandle(ref, () => mockCamera);
      return <View testID="camera" {...props} />;
    },
    UserLocation: () => <View testID="me" />,
    LogManager: { onLog: (h: never) => (mockLogs.handler = h) },
    TransformRequestManager: { addHeader: (h: never) => mockHeaders.push(h) },
  };
});

const native = jest.spyOn(TurboModuleRegistry, "get");
const START = { lat: 12.9716, lng: 77.5946 };
const show = (onMoved?: jest.Mock) => render(<MapScreen start={START} onMoved={onMoved} />);
const map = () => screen.getByTestId("map");
const say = (event: string, nativeEvent: unknown = null) => fireEvent(map(), event, { nativeEvent });
const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockSetup.style = STYLE;
  native.mockReturnValue({} as never);
});
afterEach(() => jest.useRealTimers());

describe("no map possible", () => {
  it("Expo Go and older builds: says so, and never loads MapLibre", async () => {
    native.mockReturnValue(null);
    expect(mapKit()).toBeNull();
    await show();
    expect(screen.getByText("This version of the app can't draw a map.")).toBeTruthy();
    expect(screen.queryByTestId("map")).toBeNull();
  });

  it("no style address: says the map isn't set up", async () => {
    mockSetup.style = null;
    await show();
    expect(screen.getByText("The map isn't set up in this version yet.")).toBeTruthy();
    expect(screen.queryByTestId("map")).toBeNull();
  });

  it("accepts only an https style address that has been filled in", () => {
    expect(mapStyleFrom(` ${STYLE} `)).toBe(STYLE);
    for (const bad of [undefined, "", "  ", "not a url", STYLE.replace("https", "http"), STYLE.replace("test-key", "YOUR_KEY")])
      expect(mapStyleFrom(bad)).toBeNull();
  });
});

describe("loading and failing", () => {
  it("covers the empty map until the style is there, then shows controls and the data credit", async () => {
    await show();
    expect(map().props.mapStyle).toBe(STYLE);
    expect(screen.getByTestId("camera").props.initialViewState).toEqual({ center: [77.5946, 12.9716], zoom: 12 });
    expect(screen.getByText("Loading the map…")).toBeTruthy();
    expect(screen.queryByLabelText("Zoom in")).toBeNull();
    await say("didFinishLoadingMap");
    expect(screen.queryByText("Loading the map…")).toBeNull();
    await fireEvent.press(screen.getByText("© MapTiler © OpenStreetMap contributors"));
    expect(mockAttribution).toHaveBeenCalled();
  });

  it("a style that fails shows the reason, and Try again starts a new map", async () => {
    await show();
    await say("didFailLoadingMap");
    expect(screen.getByText("The map didn't load")).toBeTruthy();
    expect(screen.queryByTestId("map")).toBeNull();
    await fireEvent.press(screen.getByText("Try again"));
    expect(screen.getByText("Loading the map…")).toBeTruthy();
  });

  it("a style that never answers is a failure too, not an endless spinner", async () => {
    await show();
    await wait(MAP_PATIENCE_MS - 1);
    expect(screen.getByText("Loading the map…")).toBeTruthy();
    await wait(1);
    expect(screen.getByText("The map didn't load")).toBeTruthy();
  });

  it("missing tiles: keeps the map, says part is missing, and clears it when they arrive", async () => {
    await show();
    await say("didFinishLoadingMap");
    await wait(MAP_PATIENCE_MS);
    expect(screen.getByText(/Some of the map didn't load/)).toBeTruthy();
    expect(map()).toBeTruthy();
    await say("didFinishRenderingMapFully");
    expect(screen.queryByText(/Some of the map didn't load/)).toBeNull();
  });
});

describe("controls", () => {
  it("each tap zooms one step from where the map is now", async () => {
    const onMoved = jest.fn();
    await show(onMoved);
    await say("didFinishLoadingMap");
    await say("regionDidChange", { center: [77.6, 12.9], zoom: 14.5, bounds: [77.5, 12.8, 77.7, 13.1], userInteraction: true });
    expect(onMoved).toHaveBeenCalledWith({ center: { lat: 12.9, lng: 77.6 }, zoom: 14.5, bounds: { west: 77.5, south: 12.8, east: 77.7, north: 13.1 }, byHand: true });
    await fireEvent.press(screen.getByLabelText("Zoom in"));
    await fireEvent.press(screen.getByLabelText("Zoom in"));
    await fireEvent.press(screen.getByLabelText("Zoom out"));
    expect(mockCamera.zoomTo.mock.calls.map((c) => c[0])).toEqual([15.5, 16.5, 15.5]);
  });

  it("asks for the phone's position only on a tap, then goes there", async () => {
    mockFix.mockResolvedValue({ lat: 12.93, lng: 77.62 });
    await show();
    await say("didFinishLoadingMap");
    expect(mockFix).not.toHaveBeenCalled();
    expect(screen.queryByTestId("me")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Show my location"));
    expect(mockCamera.easeTo).toHaveBeenCalledWith({ center: [77.62, 12.93], zoom: 15 });
    expect(screen.getByTestId("me")).toBeTruthy();
  });

  it("no permission or no GPS: says it and leaves the map alone", async () => {
    mockFix.mockRejectedValue(new Error("LOCATION_DENIED"));
    await show();
    await say("didFinishLoadingMap");
    await fireEvent.press(screen.getByLabelText("Show my location"));
    expect(screen.getByText(/Couldn't get your location/)).toBeTruthy();
    expect(mockCamera.easeTo).not.toHaveBeenCalled();
    expect(screen.queryByTestId("me")).toBeNull();
  });
});

describe("used inside the location picker", () => {
  it("goes where a search result is, never zooming out", async () => {
    const ref = React.createRef<MapScreenHandle>();
    await render(<MapScreen ref={ref} start={START} zoom={17} />);
    await act(async () => ref.current!.goTo({ lat: 12.93, lng: 77.61 }));
    expect(mockCamera.easeTo).toHaveBeenCalledWith({ center: [77.61, 12.93], zoom: 17 });
  });

  it("the small preview can't be dragged and has no buttons, but keeps the credit", async () => {
    await render(<MapScreen still start={START} />);
    await say("didFinishLoadingMap");
    expect(map().props).toMatchObject({ dragPan: false, touchZoom: false });
    expect(screen.queryByLabelText("Zoom in")).toBeNull();
    expect(screen.getByText("© MapTiler © OpenStreetMap contributors")).toBeTruthy();
    await wait(MAP_PATIENCE_MS);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the small preview fails in one quiet line", async () => {
    await render(<MapScreen still start={START} />);
    await say("didFailLoadingMap");
    expect(screen.getByText("The map didn't load")).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });
});

describe("the map key", () => {
  it("never reaches the logs, though MapLibre puts it in its warnings", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    mapKit();
    const handled = mockLogs.handler!({ level: "warn", tag: "Mbgl", message: `Failed to load ${STYLE}: 403` });
    expect(handled).toBe(true); // or MapLibre prints the original itself
    expect(warn.mock.calls.join()).toContain("key=*** 403");
    expect(warn.mock.calls.join()).not.toContain("test-key");
    warn.mockRestore();
    expect(hideKeys("a?x=1&access_token=abc&y=2")).toBe("a?x=1&access_token=***&y=2");
  });

  it("names our app to MapTiler only, once", () => {
    mapKit();
    mapKit();
    expect(mockHeaders).toHaveLength(1);
    expect(mockHeaders[0]).toMatchObject({ name: "User-Agent", value: expect.stringMatching(/^Gigssy\//) });
    expect(new RegExp(mockHeaders[0].match).test(STYLE)).toBe(true);
    expect(new RegExp(mockHeaders[0].match).test("https://api.gigssy.com/v1/feed")).toBe(false);
  });
});
