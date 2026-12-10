/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Gigssy API origin, e.g. http://localhost:8080 locally or https://api.gigssy.com. */
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_ENV?: "local" | "staging" | "production";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
