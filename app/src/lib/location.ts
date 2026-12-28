import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import * as Location from "expo-location";
import { translate } from "../i18n";
import { areaLabelTooExact } from "./postJob";

export interface Coords {
  lat: number;
  lng: number;
}

export type LocationState =
  | { status: "loading" }
  | { status: "ask" } // never asked: say why first, then `retry` opens the phone's question
  | { status: "denied"; canAskAgain: boolean }
  | { status: "error"; message: string }
  | { status: "ready"; coords: Coords };

/**
 * The phone's current position, for the nearby feed and for pinning a new gig.
 * Never opens the phone's question by itself (step 6.1): the screen says why, and its button calls
 * `retry`. "While using the app" permission only; never background location.
 */
export function useCurrentLocation() {
  const [state, setState] = useState<LocationState>({ status: "loading" });

  const load = useCallback(async (ask: boolean) => {
    setState({ status: "loading" });
    try {
      const perm = await (ask ? Location.requestForegroundPermissionsAsync() : Location.getForegroundPermissionsAsync());
      if (perm.status !== "granted") {
        if (!ask && perm.status === "undetermined" && perm.canAskAgain) {
          setState({ status: "ask" });
          return;
        }
        setState({ status: "denied", canAskAgain: perm.canAskAgain });
        return;
      }
      // A recent fix is good enough for a 10 km feed and answers instantly.
      const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
      const pos =
        last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      setState({ status: "ready", coords: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
    } catch {
      setState({ status: "error", message: translate("nset.gpsFailed") });
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  // Refused for good: only the phone's settings can allow it. Notice it when they come back.
  const denied = state.status === "denied";
  useEffect(() => {
    if (!denied) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      Location.getForegroundPermissionsAsync()
        .then((p) => (p.granted ? load(false) : undefined))
        .catch(() => undefined);
    });
    return () => sub.remove();
  }, [denied, load]);

  const retry = useCallback(() => load(true), [load]);
  return { state, retry };
}

export interface Place {
  /** A neighbourhood for the public label ("Indiranagar"), or null. Never a street or door. */
  area: string | null;
  /** The address the pin stands on, or "" when the phone can't tell. */
  address: string;
}

/** What the phone knows about a point on the map (Android and iOS look it up themselves). */
export async function placeFor(coords: Coords): Promise<Place> {
  try {
    const [p] = await Location.reverseGeocodeAsync({ latitude: coords.lat, longitude: coords.lng });
    if (!p) return { area: null, address: "" };
    const area = [p.district, p.subregion, p.city].find((name) => name && !areaLabelTooExact(name)) ?? null;
    // iPhone has no ready-made address line, so build one from its parts, each once.
    const parts = [p.name, p.street, p.district, p.city, p.postalCode].filter((x): x is string => !!x);
    return { area, address: p.formattedAddress ?? [...new Set(parts)].join(", ") };
  } catch {
    return { area: null, address: "" };
  }
}

/** The point for a typed address in India, or null when nothing was found. */
export async function findAddress(text: string): Promise<Coords | null> {
  try {
    const [hit] = await Location.geocodeAsync(/\bindia\b/i.test(text) ? text : `${text}, India`);
    return hit ? { lat: hit.latitude, lng: hit.longitude } : null;
  } catch {
    return null;
  }
}

/** Exact precise fix for posting a gig (the worker navigates to it). Asks for permission; throws if refused. */
export async function preciseFix(): Promise<Coords> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== "granted") throw new Error("LOCATION_DENIED");
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

/** Where the phone is, only if location is already allowed: never opens a permission question. */
export async function positionIfAllowed(): Promise<Coords | null> {
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 })) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return null;
  }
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

/** Whether the app may use the location, read without asking. Null until known; looks again on return. */
export function useLocationAllowed(): boolean | null {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const look = () =>
      Location.getForegroundPermissionsAsync()
        .then((p) => alive && setAllowed(p.granted))
        .catch(() => undefined);
    void look();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void look();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return allowed;
}
