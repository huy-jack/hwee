import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** `npm run build` makes `dist/`, and the server sends it. Files in `public/` keep their own address and are not built. */
export default defineConfig({
  root: "web",
  publicDir: false,
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false },
  // What draws the diagrams and what colours code, in many small files: a browser loads only those of the kinds of diagram and the languages that it meets. Their own folder.
  worker: { format: "es", rolldownOptions: { output: { entryFileNames: "assets/draw/[name]-[hash].js", chunkFileNames: "assets/draw/[name]-[hash].js" } } },
  // `npm run dev`: the page with instant updates. The rest comes from a server on another port, never from the live one.
  server: { proxy: Object.fromEntries(["/api", "/app.css", "/look", "/fonts", "/sw.js", "/icon", "/offline", "/manifest.webmanifest"].map((path) => [path, process.env.DASHBOARD_URL ?? "http://127.0.0.1:5297"])) },
});
