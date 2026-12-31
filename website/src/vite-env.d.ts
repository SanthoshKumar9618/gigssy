/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Another API than the live one on Railway (src/api/client.ts). */
  readonly VITE_API_BASE_URL?: string;
  /** The app on Google Play. Empty = the site says "Coming soon on Google Play". */
  readonly VITE_PLAY_STORE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
