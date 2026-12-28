import { ApiError } from "../src/api/errors";
import { addressAt, searchAddresses } from "../src/lib/addresses";

const mockGet = jest.fn();
const mockFind = jest.fn();
const mockPlace = jest.fn();
jest.mock("../src/api/instance", () => ({ api: { get: (...a: unknown[]) => mockGet(...a) } }));
jest.mock("../src/api/client", () => jest.requireActual("../src/api/errors"));
jest.mock("../src/lib/location", () => ({
  findAddress: (t: string) => mockFind(t),
  placeFor: (at: unknown) => mockPlace(at),
}));

const AT = { lat: 12.97163, lng: 77.59462 };
const DOWN = new ApiError(503, "MAPS_UNAVAILABLE");
beforeEach(() => jest.resetAllMocks());

describe("address search", () => {
  it("asks our API, sending only a rough position", async () => {
    mockGet.mockResolvedValue({ items: [{ label: "Forum, Koramangala", area: "Koramangala", lat: 12.9, lng: 77.6 }] });
    expect(await searchAddresses(" forum ", AT)).toEqual([
      { at: { lat: 12.9, lng: 77.6 }, address: "Forum, Koramangala", area: "Koramangala" },
    ]);
    expect(mockGet.mock.calls[0][0]).toBe("/v1/geocoding/autocomplete");
    expect(mockGet.mock.calls[0][1].query).toEqual({ q: "forum", lat: 12.97, lng: 77.59 });
    expect(mockFind).not.toHaveBeenCalled();
  });

  it("never offers a street or door as the public area", async () => {
    mockGet.mockResolvedValue({ items: [{ label: "x", area: "5th Cross", lat: 1, lng: 2 }] });
    expect((await searchAddresses("abc", null))[0].area).toBeNull();
  });

  it("does not ask for fewer than 3 letters", async () => {
    expect(await searchAddresses("  ab ", AT)).toEqual([]);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("map provider down: the phone searches, and the row says what the phone really found", async () => {
    mockGet.mockRejectedValue(DOWN);
    mockFind.mockResolvedValue({ lat: 12.9, lng: 77.6 });
    mockPlace.mockResolvedValue({ area: "BTM", address: "BTM Layout, Bengaluru" });
    expect(await searchAddresses("btm", AT)).toEqual([
      { at: { lat: 12.9, lng: 77.6 }, area: "BTM", address: "BTM Layout, Bengaluru" },
    ]);
  });

  it("neither can answer: the API's reason, not a false 'nothing found'", async () => {
    mockGet.mockRejectedValue(DOWN);
    mockFind.mockResolvedValue(null);
    await expect(searchAddresses("btm", AT)).rejects.toBe(DOWN);
  });

  it("cancelled or offline: no second search", async () => {
    for (const code of ["CANCELLED", "NETWORK_ERROR"]) {
      mockGet.mockRejectedValue(new ApiError(0, code));
      await expect(searchAddresses("btm", AT)).rejects.toMatchObject({ code });
    }
    expect(mockFind).not.toHaveBeenCalled();
  });
});

describe("the address of a pin", () => {
  it("comes from our API; the phone helps when that has none or is down", async () => {
    mockGet.mockResolvedValueOnce({ address: "MG Road, Bengaluru", area: "Ashokanagar" });
    expect(await addressAt(AT)).toEqual({ address: "MG Road, Bengaluru", area: "Ashokanagar" });
    expect(mockPlace).not.toHaveBeenCalled();

    const phone = { address: "1, MG Road", area: null };
    mockPlace.mockResolvedValue(phone);
    mockGet.mockResolvedValueOnce({ address: null, area: null }).mockRejectedValueOnce(DOWN);
    expect(await addressAt(AT)).toBe(phone);
    expect(await addressAt(AT)).toBe(phone);
  });

  it("a pin that moved on is not looked up by the phone", async () => {
    mockGet.mockRejectedValue(new ApiError(0, "CANCELLED"));
    expect(await addressAt(AT)).toEqual({ address: "", area: null });
    expect(mockPlace).not.toHaveBeenCalled();
  });
});
