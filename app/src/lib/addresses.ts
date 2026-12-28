import { api } from "../api/instance";
import { isApiError } from "../api/client";
import { findAddress, placeFor, type Coords, type Place } from "./location";
import { areaLabelTooExact } from "./postJob";

/** One row under the search box. */
export interface FoundAddress extends Place {
  at: Coords;
}

export const MIN_SEARCH = 3; // same as the server
const MAX_SEARCH = 120;

/** The public label is seen by everyone, so a street or door from the map is dropped here too. */
const safeArea = (area: string | null) => (area && !areaLabelTooExact(area) ? area : null);

/**
 * Addresses in India for a half-typed text, nearest city first (M3). Our API asks the map
 * provider; when that is off, busy or down, the phone's own search answers instead. Throws only
 * when neither can help, with the API's reason: "nothing found" would be untrue then.
 */
export async function searchAddresses(text: string, near: Coords | null, signal?: AbortSignal): Promise<FoundAddress[]> {
  const q = text.trim().slice(0, MAX_SEARCH);
  if (q.length < MIN_SEARCH) return [];
  try {
    const { items } = await api.get("/v1/geocoding/autocomplete", {
      // About 1 km: enough to rank nearby places, and no exact position leaves the phone.
      query: { q, ...(near ? { lat: Number(near.lat.toFixed(2)), lng: Number(near.lng.toFixed(2)) } : {}) },
      signal,
    });
    return items.map((i) => ({ at: { lat: i.lat, lng: i.lng }, address: i.label, area: safeArea(i.area) }));
  } catch (err) {
    if (isApiError(err, "CANCELLED") || isApiError(err, "NETWORK_ERROR")) throw err;
    const at = await findAddress(q);
    if (!at) throw err;
    const place = await placeFor(at);
    return [{ at, area: place.area, address: place.address || q }];
  }
}

/** The address a pin stands on: our API first, then the phone. Empty when nobody knows. */
export async function addressAt(at: Coords, signal?: AbortSignal): Promise<Place> {
  try {
    const found = await api.get("/v1/geocoding/reverse", { query: { lat: at.lat, lng: at.lng }, signal });
    if (found.address) return { area: safeArea(found.area), address: found.address };
  } catch (err) {
    if (isApiError(err, "CANCELLED")) return { area: null, address: "" };
  }
  return placeFor(at);
}
