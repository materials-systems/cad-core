import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const demoRoot = dirname(fileURLToPath(import.meta.url));

/** Apply `public/_headers` on `vite preview` so local CSP matches Pages. */
function cloudflarePagesHeaders(): Plugin {
  const text = readFileSync(resolve(demoRoot, "public/_headers"), "utf8");
  const headers: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = /^\s+([^:#][^:]*):\s*(.+)$/.exec(line);
    if (match) headers[match[1].trim()] = match[2].trim();
  }
  return {
    name: "cloudflare-pages-headers",
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        for (const [name, value] of Object.entries(headers)) {
          res.setHeader(name, value);
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflarePagesHeaders()],
  server: {
    port: 5174,
    host: true,
    fs: {
      allow: ["../.."],
    },
  },
  preview: {
    port: 4174,
    host: true,
  },
  assetsInclude: ["**/*.wasm"],
  optimizeDeps: {
    exclude: ["occt-wasm", "@materialssystems/cad-core"],
  },
  worker: {
    format: "es",
  },
  build: {
    chunkSizeWarningLimit: 25_000,
    assetsInlineLimit: 0,
  },
});
