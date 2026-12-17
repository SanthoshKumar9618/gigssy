import * as Location from "expo-location";
import { findAddress, placeFor } from "../src/lib/location";
import { canShowMap } from "../src/lib/mapSupport";

jest.mock("expo-location", () => ({ reverseGeocodeAsync: jest.fn(), geocodeAsync: jest.fn() }));
const reverse = Location.reverseGeocodeAsync as jest.Mock;
const geocode = Location.geocodeAsync as jest.Mock;
const AT = { lat: 12.97, lng: 77.64 };

describe("placeFor", () => {
  it("uses Android's address line and never puts a street in the public area", async () => {
    reverse.mockResolvedValue([{ district: "5th Cross", subregion: "Indiranagar", formattedAddress: "12, 5th Cross, Bengaluru" }]);
    expect(await placeFor(AT)).toEqual({ area: "Indiranagar", address: "12, 5th Cross, Bengaluru" });
  });

  it("builds the line from its parts on iPhone, each once", async () => {
    reverse.mockResolvedValue([{ name: "CMH Road", street: "CMH Road", district: "Indiranagar", city: "Bengaluru", postalCode: "560038", formattedAddress: null }]);
    expect((await placeFor(AT)).address).toBe("CMH Road, Indiranagar, Bengaluru, 560038");
  });

  it("is empty, not an error, when the lookup fails", async () => {
    reverse.mockRejectedValue(new Error("offline"));
    expect(await placeFor(AT)).toEqual({ area: null, address: "" });
  });
});

it("searches addresses in India and says when there is none", async () => {
  geocode.mockResolvedValueOnce([{ latitude: 12.9, longitude: 77.6 }]).mockResolvedValueOnce([]);
  expect(await findAddress("Forum Mall")).toEqual({ lat: 12.9, lng: 77.6 });
  expect(geocode).toHaveBeenCalledWith("Forum Mall, India");
  expect(await findAddress("zzz")).toBeNull();
});

it("draws a map only where it can't close the app", () => {
  expect(canShowMap("ios", false, false)).toBe(true);
  expect(canShowMap("android", true, false)).toBe(true);
  expect(canShowMap("android", false, true)).toBe(true);
  expect(canShowMap("android", false, false)).toBe(false);
});
