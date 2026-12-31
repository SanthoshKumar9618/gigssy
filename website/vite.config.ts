import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: { setupFiles: ["./src/testSetup.ts"], testTimeout: 15_000, css: true },
  server: {
    port: 5174, // the staff console (admin/) uses 5173
    // The live API. For the one on this PC: $env:API_PROXY="http://localhost:8080"; npm run dev
    proxy: {
      "/v1": { target: process.env.API_PROXY ?? "https://gigssy-production.up.railway.app", changeOrigin: true },
    },
  },
});
