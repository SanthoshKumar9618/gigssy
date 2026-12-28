/**
 * The link that opens a point in the phone's maps app.
 *
 * iPhone: Apple Maps' https link (Apple documents https; the old http form is redirected and
 * leaves the coordinates in clear text on the way). Android: Google Maps' https link, which
 * the Maps app picks up, or the browser if Maps isn't installed.
 */
export function mapsUrl(lat: number, lng: number, os: string): string {
  return os === "ios" ? `https://maps.apple.com/?ll=${lat},${lng}` : `https://maps.google.com/?q=${lat},${lng}`;
}

/** The link that starts directions to a point in the phone's maps app (a link, not a map SDK). */
export function directionsUrl(lat: number, lng: number, os: string): string {
  return os === "ios"
    ? `https://maps.apple.com/?daddr=${lat},${lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

/** Metres between two nearby points. Exact enough for "did the map really move?". */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = a.lat - b.lat;
  const dLng = (a.lng - b.lng) * Math.cos((b.lat * Math.PI) / 180);
  return 111_200 * Math.hypot(dLat, dLng);
}
