import { useCallback, useEffect, useState } from "react";
import * as Location from "expo-location";

export interface Coords {
  lat: number;
  lng: number;
}

export type LocationState =
  | { status: "loading" }
  | { status: "denied"; canAskAgain: boolean }
  | { status: "error"; message: string }
  | { status: "ready"; coords: Coords };

/**
 * The phone's current position, for the nearby feed and for pinning a new gig.
 * Asks for "while using the app" permission only; never background location.
 */
export function useCurrentLocation() {
  const [state, setState] = useState<LocationState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setState({ status: "denied", canAskAgain: perm.canAskAgain });
        return;
      }
      // A recent fix is good enough for a 10 km feed and answers instantly.
      const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
      const pos =
        last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      setState({ status: "ready", coords: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
    } catch {
      setState({ status: "error", message: "Couldn't get your location. Turn on GPS and try again." });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { state, retry: load };
}

/** A neighbourhood name for the public label ("Indiranagar"), or null if the phone can't tell. */
export async function areaNameFor(coords: Coords): Promise<string | null> {
  try {
    const [place] = await Location.reverseGeocodeAsync({
      latitude: coords.lat,
      longitude: coords.lng,
    });
    return place?.district ?? place?.subregion ?? place?.city ?? null;
  } catch {
    return null;
  }
}

/** Exact precise fix for posting a gig (the worker navigates to it). */
export async function preciseFix(): Promise<Coords> {
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

/** One approximate fix, asking for permission first. City level is enough for its caller. */
export async function locateOnce(): Promise<Coords | "denied" | "unavailable"> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== "granted") return "denied";
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 60 * 60_000 })) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return "unavailable";
  }
}
