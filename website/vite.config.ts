import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: { setupFiles: ["./src/testSetup.ts"], testTimeout: 15_000, css: true },
  server: {
    port: 5174, // the staff console (admin/) uses 5173
    proxy: { "/v1": process.env.API_PROXY ?? "http://localhost:8080" },
  },
});
