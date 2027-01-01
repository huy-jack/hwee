/**
 * Makes the one file that a friend installs: `npm run package` writes out/hwee-<version>.tgz.
 * Node does not run TypeScript below node_modules, so the package has JavaScript. The list below is all that goes in:
 * nothing of the tests, and nothing personal.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loads, TERM_PACKAGES, type Build } from "../src/part.ts";
import { EXTENSION, unitPrint } from "../src/release.ts";
import { privateWords } from "./private.ts";
import { zip } from "./zip.ts";

const ROOT = join(import.meta.dirname, ".."), OUT = join(ROOT, "out"), STAGE = join(OUT, "package"), APP = join(STAGE, "app");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")), lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")).packages;
const tool = (name: string, ...args: string[]) => execFileSync(process.execPath, [join(ROOT, "node_modules", name), ...args], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
/** The server and the command `hwee` need only these. The rest of `dependencies` is inside the built page, and `qr` is in both. */
const SERVER = ["@anthropic-ai/claude-agent-sdk", "web-push", "sherpa-onnx-node", "@simplewebauthn/server", "qr", "@playwright/mcp", ...TERM_PACKAGES];

rmSync(OUT, { recursive: true, force: true }); mkdirSync(APP, { recursive: true });
tool("vite/bin/vite.js", "build", "--logLevel", "error");
const config = join(OUT, "tsconfig.json");
writeFileSync(config, JSON.stringify({ extends: "../tsconfig.json", compilerOptions: { noEmit: false, rewriteRelativeImportExtensions: true, rootDir: "..", outDir: APP, typeRoots: ["../node_modules/@types"] }, include: [], files: ["server.ts", "host.ts", "terminals.ts", "cli.ts", "src/browser-view.ts", "src/voice-worker.ts", "src/tiny-helper.ts", "src/speak-worker.ts"].map((f) => `../${f}`) }));
tool("typescript/bin/tsc", "-p", config);
// The first file has no imports, so an old Node still says what is wrong. npm only warns about that.
const first = join(APP, "hwee.js");
writeFileSync(first, `#!/usr/bin/env node
if (parseInt(process.versions.node) < ${parseInt(pkg.engines.node.replace(/\D+/, ""))}) {
  console.error("Hwee needs Node.js ${parseInt(pkg.engines.node.replace(/\D+/, ""))} or newer. This is " + process.version + ". Get a new one from https://nodejs.org, then install Hwee again.");
  process.exitCode = 1;
} else import("./cli.js");
`); chmodSync(first, 0o755);
for (const dir of ["public", "dist"]) cpSync(join(ROOT, dir), join(APP, dir), { recursive: true });
mkdirSync(join(APP, "scripts")); cpSync(join(ROOT, "scripts/devmem"), join(APP, "scripts/devmem")); chmodSync(join(APP, "scripts/devmem"), 0o755);

/** The same as long as nothing changed that this service loads: then an update does not stop what it holds. */
function part(entry: string, packages: string): string {
  const hash = createHash("sha256").update(packages);
  for (const [file, text] of [...loads(join(ROOT, entry))].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`\0${file.slice(ROOT.length)}\0${text}`);
  return hash.digest("hex").slice(0, 12);
}
const build: Build & { unit: string } = { version: pkg.version, date: new Date().toISOString().slice(0, 10), part: part("host.ts", `${pkg.dependencies[SERVER[0]]} ${pkg.dependencies["@playwright/mcp"]}`), terminals: part("terminals.ts", TERM_PACKAGES.map((d) => pkg.dependencies[d]).join(" ")), unit: unitPrint() };
writeFileSync(join(APP, "build.json"), JSON.stringify(build));

/** What is built into the page keeps its licence. A package without a licence file is named with its licence. */
function notices(): string {
  const all = new Map<string, string>(), todo = Object.keys(pkg.dependencies).filter((d) => d === "qr" || !SERVER.includes(d)).map((name) => ({ name, from: "" }));
  for (let one; (one = todo.pop()); ) {
    let at = one.from, path = "";
    for (;;) { path = `${at ? `${at}/` : ""}node_modules/${one.name}`; if (lock[path] || !at) break; at = at.includes("/node_modules/") ? at.slice(0, at.lastIndexOf("/node_modules/")) : ""; }
    const is = lock[path];
    if (!is || all.has(path)) continue;
    const dir = join(ROOT, path), file = existsSync(dir) ? readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f)) : undefined;
    all.set(path, `${one.name} ${is.version} (${is.license ?? "see the text"})\n\n${file ? readFileSync(join(dir, file), "utf8").trim() : `Licence: ${is.license}. The package has no licence file.`}`);
    for (const name of Object.keys({ ...is.dependencies })) todo.push({ name, from: path });
  }
  return `The page of Hwee contains these packages.\n\n${[...all.values()].sort().join(`\n\n${"-".repeat(72)}\n\n`)}\n`;
}
writeFileSync(join(STAGE, "THIRD-PARTY.txt"), notices());
cpSync(join(ROOT, "README.md"), join(STAGE, "README.md"));
writeFileSync(join(STAGE, "package.json"), JSON.stringify({
  name: pkg.name, version: pkg.version, description: pkg.description, private: true, license: "UNLICENSED", type: "module", bin: { hwee: "app/hwee.js" }, os: ["darwin", "linux", "win32"], engines: pkg.engines,
  dependencies: Object.fromEntries(SERVER.map((d) => [d, lock[`node_modules/${d}`].version])), files: ["app", "THIRD-PARTY.txt", "npm-shrinkwrap.json"],
}, null, 2));
/** The exact version and sum of every package below ours, taken from the tested lock file. The update job installs from it with `npm ci`. `npm install -g` reads such a list only for a package from npm's registry, so there only our own packages, with an exact version above, are the tested ones. */
function shrinkwrap(): object {
  const keep: Record<string, any> = {}, todo = SERVER.map((name) => ({ name, from: "", must: true }));
  for (let one; (one = todo.pop()); ) {
    let at = one.from, path = "";
    for (;;) { path = `${at ? `${at}/` : ""}node_modules/${one.name}`; if (lock[path] || !at) break; at = at.includes("/node_modules/") ? at.slice(0, at.lastIndexOf("/node_modules/")) : ""; }
    const is = lock[path];
    if (!is) { if (one.must) throw new Error(`${one.name} is not in the lock file.`); continue; }
    if (keep[path]) continue;
    const { dev, devOptional, peer, ...rest } = is; keep[path] = rest;
    const peers = is.peerDependenciesMeta ?? {};
    for (const [deps, must] of [[is.dependencies, true], [is.optionalDependencies, false]] as const) for (const name of Object.keys({ ...deps })) todo.push({ name, from: path, must });
    for (const name of Object.keys({ ...is.peerDependencies })) todo.push({ name, from: path, must: !peers[name]?.optional });
  }
  const { name, version, license, dependencies, engines, os, bin } = JSON.parse(readFileSync(join(STAGE, "package.json"), "utf8"));
  return { name, version, lockfileVersion: 3, requires: true, packages: { "": { name, version, license, dependencies, bin, engines, os }, ...Object.fromEntries(Object.entries(keep).sort(([a], [b]) => (a < b ? -1 : 1))) } };
}
writeFileSync(join(STAGE, "npm-shrinkwrap.json"), JSON.stringify(shrinkwrap(), null, 1));
const [made] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", OUT], { cwd: STAGE, encoding: "utf8" }));

// The last look: a name from this computer must not go to somebody else.
const found = made.files.flatMap(({ path }: { path: string }) => { return privateWords(readFileSync(join(STAGE, path), "latin1")).map((w) => `${path}: ${w}`); });
if (found.length) { rmSync(join(OUT, made.filename)); console.error(`Not made. Private words are in it:\n  ${found.join("\n  ")}`); process.exit(1); }
// The extension is a file of its own on the page of the release, and not in the package: Claude can change the files of a Hwee, and the extension is what holds Claude back.
const chrome = join(OUT, "extension"); execFileSync(process.execPath, [join(ROOT, "scripts/extension.ts"), chrome], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
const inside = readdirSync(chrome, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort().map((path) => ({ name: `hwee-extension/${path.slice(chrome.length + 1)}`, data: readFileSync(path) }));
const named = inside.flatMap(({ name, data }) => privateWords(data.toString("latin1")).map((w) => `${name}: ${w}`));
if (named.length) { console.error(`Not made. Private words are in the extension:\n  ${named.join("\n  ")}`); process.exit(1); }
writeFileSync(join(OUT, EXTENSION), zip(inside));
console.log(`${join(OUT, made.filename)}\n${made.entryCount} files, ${(made.size / 1e6).toFixed(1)} MB, version ${build.version}, session part ${build.part}`);
