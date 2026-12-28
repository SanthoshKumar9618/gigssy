import React, { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { CityPicker } from "../src/components/CityPicker";
import { nearestCity, searchCities, type City } from "../src/lib/cities";

const mockLocate = jest.fn();
const mockAllowed = jest.fn(); // where the phone is, only if location is already allowed
jest.mock("../src/lib/location", () => ({ locateOnce: () => mockLocate(), positionIfAllowed: () => mockAllowed() }));

const CITIES: City[] = [
  { code: "BLR", name: "Bengaluru", state: "Karnataka", is_live: true, lat: 12.9716, lng: 77.5946 },
  { code: "MYS", name: "Mysuru", state: "Karnataka", is_live: true, lat: 12.2958, lng: 76.6394 },
  { code: "BOM", name: "Mumbai", state: "Maharashtra", is_live: true, lat: 19.076, lng: 72.8777 },
  { code: "PNQ", name: "Pune", state: "Maharashtra", is_live: false, lat: 18.5204, lng: 73.8567 },
];
const ANDHERI = { lat: 19.1197, lng: 72.8468 };

function Host({ start = null, auto = false }: { start?: string | null; auto?: boolean }) {
  const [v, setV] = useState<string | null>(start);
  return <CityPicker cities={CITIES} value={v} onChange={setV} autoLocate={auto} />;
}

beforeEach(() => {
  mockLocate.mockReset();
  mockAllowed.mockReset().mockResolvedValue(null);
});

describe("city helpers", () => {
  it("finds the nearest open city, and none outside India", () => {
    expect(nearestCity(CITIES, ANDHERI)?.code).toBe("BOM");
    expect(nearestCity(CITIES, { lat: 18.52, lng: 73.85 })?.code).toBe("BOM"); // Pune is closed here
    expect(nearestCity(CITIES, { lat: 51.5, lng: -0.12 })).toBeNull();
    expect(nearestCity([{ code: "BLR", name: "Bengaluru", is_live: true }], ANDHERI)).toBeNull();
  });

  it("searches by name, state and old name", () => {
    expect(searchCities(CITIES, "mum").map((c) => c.code)).toEqual(["BOM"]);
    expect(searchCities(CITIES, "karna").map((c) => c.code)).toEqual(["BLR", "MYS"]);
    expect(searchCities(CITIES, "Bangalore").map((c) => c.code)).toEqual(["BLR"]);
    expect(searchCities(CITIES, "pune")).toEqual([]);
    expect(searchCities(CITIES, "m")).toEqual([]);
  });
});

describe("CityPicker", () => {
  it("picks the city by itself on first sign-up when location is already allowed", async () => {
    mockAllowed.mockResolvedValue(ANDHERI);
    await render(<Host auto />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Mumbai" })).toBeSelected());
    expect(mockLocate).not.toHaveBeenCalled();
  });

  it("never opens the phone's question by itself: it says why, and the button asks", async () => {
    mockLocate.mockResolvedValue(ANDHERI);
    await render(<Host auto />);
    expect(screen.getByText("Your location is used here only to find your city.")).toBeOnTheScreen();
    expect(mockLocate).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mumbai" })).toBeSelected());
    expect(mockLocate).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask for location when a city is already set", async () => {
    await render(<Host start="BLR" auto />);
    expect(screen.getByRole("button", { name: "Bengaluru" })).toBeSelected();
    expect(mockLocate).not.toHaveBeenCalled();
  });

  it("lets someone type their city when location is refused", async () => {
    mockLocate.mockResolvedValue("denied");
    await render(<Host auto />);
    await fireEvent.press(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(screen.getByText(/Location is off/)).toBeOnTheScreen());
    await fireEvent.changeText(screen.getByLabelText("Search city or state"), "mysore");
    await fireEvent.press(screen.getByRole("button", { name: "Mysuru, Karnataka" }));
    expect(screen.getByRole("button", { name: "Mysuru" })).toBeSelected();
    expect(screen.queryByText(/Location is off/)).toBeNull();
  });

  it("keeps a city picked by hand when the location answers late", async () => {
    let answer: (v: unknown) => void = () => undefined;
    mockAllowed.mockReturnValue(new Promise((r) => (answer = r)));
    await render(<Host auto />);
    await fireEvent.changeText(screen.getByLabelText("Search city or state"), "mysuru");
    await fireEvent.press(screen.getByRole("button", { name: "Mysuru, Karnataka" }));
    answer(ANDHERI);
    await waitFor(() => expect(screen.getByRole("button", { name: "Mysuru" })).toBeSelected());
    expect(screen.queryByRole("button", { name: "Mumbai" })).toBeNull();
  });
});
