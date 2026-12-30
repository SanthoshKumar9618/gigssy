/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Gigssy API origin, e.g. https://api.gigssy.com. Empty = the page's own address. */
  readonly VITE_API_BASE_URL?: string;
  /** The app on Google Play. Empty = the site says "Coming soon on Google Play". */
  readonly VITE_PLAY_STORE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
