/** Builds the extension for your own Chrome: `npm run extension` writes the folder out/extension. */
import { join } from "node:path";
import { build } from "vite";

const from = join(import.meta.dirname, "../extension"), to = process.argv[2] ?? join(import.meta.dirname, "../out/extension");
await build({
  configFile: false, root: from, base: "./", publicDir: "public", logLevel: "warn",
  build: {
    outDir: to, emptyOutDir: true, modulePreload: false, target: "chrome125", minify: false, // the shop of Google wants code that a person can read
    rolldownOptions: { input: { background: join(from, "src/background.ts"), popup: join(from, "popup.html"), ask: join(from, "ask.html") }, output: { entryFileNames: "[name].js", chunkFileNames: "[name].js", assetFileNames: "[name][extname]" } },
  },
});
console.log(to);
