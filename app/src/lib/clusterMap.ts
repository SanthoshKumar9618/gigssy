import type { Schemas } from "../api/types";
import type { MapBounds, MapView } from "../components/maps/MapScreen";
import type { Coords } from "./location";

/** Below this the squares would be city-sized; the API refuses it too. */
export const MAP_MIN_ZOOM = 9;
/** From here on the API sends single gigs instead of counts. */
export const GIG_PINS_ZOOM = 14;

export interface MapQuery {
  bbox: string;
  zoom: number;
}

/** What each map asks for: the zoom after which nothing changes, and its smallest square. */
const KINDS = {
  workers: { closest: 12, perDegree: 50 },
  gigs: { closest: GIG_PINS_ZOOM, perDegree: 100 },
};

/**
 * What to ask for a view of the map, or null when it is too far out. The box is rounded outwards
 * to the smallest square, so a small nudge of the map reuses the last answer.
 */
export function mapQuery(kind: keyof typeof KINDS, view: Pick<MapView, "zoom" | "bounds"> | null): MapQuery | null {
  if (!view || view.zoom < MAP_MIN_ZOOM) return null;
  const { closest, perDegree } = KINDS[kind];
  const { west, south, east, north } = view.bounds;
  const out = (v: number, round: (n: number) => number) => (round(v * perDegree) / perDegree).toFixed(2);
  return {
    bbox: [out(west, Math.floor), out(south, Math.floor), out(east, Math.ceil), out(north, Math.ceil)].join(","),
    zoom: Math.min(closest, Math.floor(view.zoom)),
  };
}

/** The API sends whole squares, also those that only touch the edge; count what is on screen. */
export const onScreen = <T extends Coords>(points: T[], b: MapBounds): T[] =>
  points.filter((p) => p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east);

export type GigPin = Schemas["MapJobOut"];
export interface GigSpot extends Coords {
  count: number;
  /** Empty when the map is too far out for single gigs. */
  gigs: GigPin[];
}

/** Gigs in one approximation square share one point, so they become one circle with a list behind it. */
export function gigSpots(pins: GigPin[]): GigSpot[] {
  const spots = new Map<string, GigSpot>();
  for (const pin of pins) {
    const key = spotKey(pin);
    const spot = spots.get(key);
    if (spot) {
      spot.gigs.push(pin);
      spot.count += 1;
    } else spots.set(key, { lat: pin.lat, lng: pin.lng, count: 1, gigs: [pin] });
  }
  return [...spots.values()];
}

/** The drawing engine may hand a point back with a slightly different last digit. */
export const spotKey = (at: Coords) => `${at.lat.toFixed(4)},${at.lng.toFixed(4)}`;

/** Short enough for a circle. From ₹10,000 in thousands, rounded down: never promise more pay than there is. */
export function priceTag(paise: number): string {
  const rupees = Math.floor(paise / 100);
  return rupees < 10_000 ? `₹${rupees}` : `₹${Math.floor(rupees / 100) / 10}k`;
}

/** Straight line. The gig's place is approximate, so this is too: always shown with "~". */
export function kmBetween(a: Coords, b: Coords): number {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371;
}
