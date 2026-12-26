import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const FROM = process.env.DASHBOARD_URL ?? "http://127.0.0.1:5297";
/** `npm run build` makes `dist/`, and the server sends it. Files in `public/` keep their own address and are not built. */
export default defineConfig({
  root: "web",
  publicDir: false,
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false,
    // The terminal is a document of its own: it needs a looser rule for styles than the page has.
    rolldownOptions: { input: ["web/index.html", "web/terminal.html"] } },
  // What draws the diagrams and what colours code, in many small files: a browser loads only those of the kinds of diagram and the languages that it meets. Their own folder.
  worker: { format: "es", rolldownOptions: { output: { entryFileNames: "assets/draw/[name]-[hash].js", chunkFileNames: "assets/draw/[name]-[hash].js" } } },
  // `npm run dev`: the page with instant updates. The rest comes from a server on another port, never from the live one.
  server: { proxy: Object.fromEntries(["/app.css", "/look", "/fonts", "/sw.js", "/icon", "/offline", "/manifest.webmanifest"].map((path): [string, string | object] => [path, FROM]).concat([["/api", { target: FROM, ws: true }]])) },
});
