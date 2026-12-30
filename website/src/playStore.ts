/** The Play Store page, or null while VITE_PLAY_STORE_URL is empty or is not a Play link. */
export function playStoreUrl(): string | null {
  const url = (import.meta.env.VITE_PLAY_STORE_URL ?? "").trim();
  return url.startsWith("https://play.google.com/") ? url : null;
}
