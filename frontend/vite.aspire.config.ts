import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "app",
  cacheDir: resolve(import.meta.dirname, "app/node_modules/.vite"),
  plugins: [
    react(),
    {
      name: "domus-connected-development",
      transformIndexHtml() {
        return [
          {
            tag: "meta",
            attrs: { name: "domus-development", content: "connected-app" },
            injectTo: "head",
          },
        ];
      },
    },
  ],
  html: { cspNonce: "__DOMUS_CSP_NONCE__" },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    cors: false,
    hmr: { path: "/@domus-hmr" },
    fs: {
      strict: true,
      allow: [
        resolve(import.meta.dirname, "app"),
        resolve(import.meta.dirname, "src/OutputPreview.tsx"),
        resolve(import.meta.dirname, "node_modules"),
        resolve(import.meta.dirname, "../node_modules"),
      ],
    },
  },
});
