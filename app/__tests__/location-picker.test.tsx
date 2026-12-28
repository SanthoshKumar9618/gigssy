import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "../src/api/errors";
import { LocationSearch, TYPING_PAUSE_MS } from "../src/components/maps/LocationSearch";
import { PlaceCard, SETTLE_MS } from "../src/components/PlacePicker";

/** M3: the MapLibre picker and its search box. */
const mockSearch = jest.fn();
const mockAddressAt = jest.fn();
const mockGoTo = jest.fn();
const mockMap: { moved?: (v: unknown) => void } = {};

jest.mock("../src/api/client", () => jest.requireActual("../src/api/errors"));
jest.mock("../src/lib/addresses", () => ({
  MIN_SEARCH: 3,
  searchAddresses: (...a: unknown[]) => mockSearch(...a),
  addressAt: (...a: unknown[]) => mockAddressAt(...a),
}));
jest.mock("../src/lib/location", () => ({ preciseFix: jest.fn() }));
jest.mock("../src/lib/mapKit", () => ({ mapReady: () => true }));
jest.mock("../src/lib/mapSupport", () => ({ MAP_AVAILABLE: false }));
jest.mock("react-native-maps", () => ({ __esModule: true, default: () => null, Marker: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("../src/components/maps/MapScreen", () => {
  const { useImperativeHandle } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return {
    MapScreen: ({ ref, still, onMoved }: { ref: unknown; still?: boolean; onMoved?: (v: unknown) => void }) => {
      useImperativeHandle(ref, () => ({ goTo: mockGoTo }));
      if (!still) mockMap.moved = onMoved;
      return <View testID={still ? "still-map" : "big-map"} />;
    },
  };
});

/** The preview is a picture, hidden from screen readers. */
const HIDDEN = { includeHiddenElements: true };
const HOME = { lat: 12.9784, lng: 77.6408 };
const MALL = { at: { lat: 12.9345, lng: 77.6113 }, area: "Koramangala", address: "Forum Mall, Hosur Road, Koramangala" };
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const move = (lat: number, lng: number) => act(async () => mockMap.moved!({ center: { lat, lng }, zoom: 16, byHand: true }));
const type = (text: string) => fireEvent.changeText(screen.getByLabelText("Search an address"), text);

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  mockAddressAt.mockResolvedValue({ area: "Indiranagar", address: "12th Main, Indiranagar, Bengaluru" });
});
afterEach(() => jest.useRealTimers());

describe("the search box", () => {
  const onPick = jest.fn();
  const show = () => render(<LocationSearch near={HOME} onPick={onPick} />);

  it("waits for a pause in typing and asks once", async () => {
    mockSearch.mockResolvedValue([MALL]);
    await show();
    await type("for");
    await wait(TYPING_PAUSE_MS - 1);
    await type("forum");
    await wait(TYPING_PAUSE_MS - 1);
    expect(mockSearch).not.toHaveBeenCalled();
    await wait(1);
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockSearch.mock.calls[0].slice(0, 2)).toEqual(["forum", HOME]);
    await fireEvent.press(screen.getByRole("button", { name: MALL.address }));
    expect(onPick).toHaveBeenCalledWith(MALL);
    expect(screen.queryByText("© OpenStreetMap contributors")).toBeNull(); // the list closed
  });

  it("a slow old answer never replaces a newer one", async () => {
    let slow: (v: unknown) => void = () => undefined;
    mockSearch.mockReturnValueOnce(new Promise((r) => (slow = r))).mockResolvedValueOnce([MALL]);
    await show();
    await type("indira");
    await wait(TYPING_PAUSE_MS);
    await type("forum");
    expect((mockSearch.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
    await wait(TYPING_PAUSE_MS);
    await act(async () => slow([{ ...MALL, address: "Old answer" }]));
    expect(screen.queryByText("Old answer")).toBeNull();
    expect(screen.getByText("Forum Mall")).toBeTruthy();
  });

  it("says 'not found' only when the search worked, and the reason when it didn't", async () => {
    mockSearch.mockResolvedValueOnce([]).mockRejectedValueOnce(new ApiError(503, "MAPS_UNAVAILABLE"));
    await show();
    await type("zzzz");
    await wait(TYPING_PAUSE_MS);
    expect(screen.getByText(/Couldn't find that place/)).toBeTruthy();
    await type("yyyy");
    await wait(TYPING_PAUSE_MS);
    expect(screen.getByText(/Address search isn't working right now/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Clear the search"));
    expect(screen.queryByText(/isn't working/)).toBeNull();
  });
});

describe("the picker", () => {
  const onPick = jest.fn();
  async function open() {
    await render(<PlaceCard pin={HOME} address="CMH Road, Indiranagar" onPick={onPick} />);
    expect(screen.getByTestId("still-map", HIDDEN)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Choose on map" }));
    expect(screen.queryByTestId("still-map", HIDDEN)).toBeNull(); // one live map at a time
  }
  const use = () => fireEvent.press(screen.getByRole("button", { name: "Use this place" }));

  it("opening it and pressing Use changes nothing and asks nobody", async () => {
    await open();
    await move(HOME.lat, HOME.lng); // the map reports where it opened
    await wait(SETTLE_MS);
    expect(screen.getByText("CMH Road")).toBeTruthy();
    await use();
    expect(onPick).not.toHaveBeenCalled();
    expect(mockAddressAt).not.toHaveBeenCalled();
  });

  it("names the place under the pin once the map rests, and hands that address over", async () => {
    await open();
    await move(12.97, 77.64);
    await wait(SETTLE_MS - 1);
    await move(12.971, 77.641); // still dragging
    expect(screen.getByText("Finding the address…")).toBeTruthy();
    await wait(SETTLE_MS);
    expect(mockAddressAt).toHaveBeenCalledTimes(1);
    expect(screen.getByText("12th Main")).toBeTruthy();
    await use();
    expect(onPick).toHaveBeenCalledWith({ lat: 12.971, lng: 77.641 }, { area: "Indiranagar", address: "12th Main, Indiranagar, Bengaluru" });
  });

  it("Use before the address is known still works: the form looks it up", async () => {
    await open();
    await move(12.97, 77.64);
    await use();
    expect(onPick).toHaveBeenCalledWith({ lat: 12.97, lng: 77.64 }, undefined);
  });

  it("a search result moves the map there and keeps its own address", async () => {
    mockSearch.mockResolvedValue([MALL]);
    await open();
    await type("forum");
    await wait(TYPING_PAUSE_MS);
    await fireEvent.press(screen.getByRole("button", { name: MALL.address }));
    expect(mockGoTo).toHaveBeenCalledWith(MALL.at);
    await move(MALL.at.lat + 0.000001, MALL.at.lng); // the map arrives, rounded
    await wait(SETTLE_MS);
    expect(mockAddressAt).not.toHaveBeenCalled();
    await use();
    expect(onPick).toHaveBeenCalledWith(MALL.at, { area: MALL.area, address: MALL.address });
  });

  it("no address there: says so and still lets the place be used", async () => {
    mockAddressAt.mockResolvedValue({ area: null, address: "" });
    await open();
    await move(12.5, 77.5);
    await wait(SETTLE_MS);
    expect(screen.getByText("12.50000, 77.50000")).toBeTruthy();
    expect(screen.getByText(/No address found here/)).toBeTruthy();
    await use();
    expect(onPick).toHaveBeenCalled();
  });
});
