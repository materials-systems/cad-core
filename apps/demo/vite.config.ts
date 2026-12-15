import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    host: true,
    fs: {
      allow: ["../.."],
    },
  },
  assetsInclude: ["**/*.wasm"],
  optimizeDeps: {
    exclude: ["occt-wasm", "@materials-systems/cad-core"],
  },
  worker: {
    format: "es",
  },
  build: {
    chunkSizeWarningLimit: 25_000,
    assetsInlineLimit: 0,
  },
});
