import { cpSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const FROM = process.env.DASHBOARD_URL ?? "http://127.0.0.1:5297";
/** What PDF.js asks for while it reads a file, with the licences: letter tables, the fonts that a PDF leaves out, the signs of notes, and two decoders for pictures. These are the ones in plain JavaScript, because the policy of the page allows no WebAssembly. The version is in the address, so a browser can keep them. */
const pdfParts = (): Plugin => ({ name: "pdf-parts", apply: "build", writeBundle({ dir }) {
  const from = join(import.meta.dirname, "node_modules/pdfjs-dist"), to = join(dir!, "pdf", JSON.parse(readFileSync(join(from, "package.json"), "utf8")).version);
  for (const [folder, which] of [["cmaps", /./], ["standard_fonts", /./], ["wasm", /_nowasm_fallback\.js$|^LICENSE_(PDFJS_)?(JBIG2|OPENJPEG)$/], ["web/images", /^annotation-/]] as const) for (const name of readdirSync(join(from, folder))) if (which.test(name)) cpSync(join(from, folder, name), join(to, folder, name));
} });
/** `npm run build` makes `dist/`, and the server sends it. Files in `public/` keep their own address and are not built. */
export default defineConfig({
  root: "web",
  publicDir: false,
  plugins: [react(), pdfParts()],
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false,
    // The terminal is a document of its own: it needs a looser rule for styles than the page has.
    rolldownOptions: { input: ["web/index.html", "web/terminal.html"] } },
  // What draws the diagrams and what colours code, in many small files: a browser loads only those of the kinds of diagram and the languages that it meets. Their own folder.
  worker: { format: "es", rolldownOptions: { output: { entryFileNames: "assets/draw/[name]-[hash].js", chunkFileNames: "assets/draw/[name]-[hash].js" } } },
  // `npm run dev`: the page with instant updates. The rest comes from a server on another port, never from the live one.
  server: { proxy: Object.fromEntries(["/app.css", "/look", "/fonts", "/sw.js", "/icon", "/offline", "/pdf", "/manifest.webmanifest"].map((path): [string, string | object] => [path, FROM]).concat([["/api", { target: FROM, ws: true }]])) },
});
