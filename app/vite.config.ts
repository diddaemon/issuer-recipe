import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `npm run demo` serves the built app with the API; `vite` alone proxies to it.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", sourcemap: false },
  server: { port: 8792, proxy: { "/api": "http://127.0.0.1:8791", "/oobi": "http://127.0.0.1:8791" } },
});
