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
