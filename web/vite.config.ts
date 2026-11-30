import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Proxy only API paths. "/admin" alone would also swallow the console's own pages
    // (/admin, /admin/kyc, /admin/login) and send them to the API, which returns 404.
    proxy: {
      "/v1": "http://localhost:8080",
      "/admin/v1": "http://localhost:8080",
      "/healthz": "http://localhost:8080",
    },
  },
});
