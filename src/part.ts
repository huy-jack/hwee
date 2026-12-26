import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
/** Only in the package: scripts/pack.ts writes it. There are no sources there, and no lock file. */
export type Build = { version: string; date: string; /** The session part, still without the version of Node. */ part: string; /** The same for the terminals. */ terminals: string };
export const BUILD: Build | null = existsSync(join(ROOT, "build.json")) ? JSON.parse(readFileSync(join(ROOT, "build.json"), "utf8")) : null;
export const withNode = (part: string, node = process.version) => createHash("sha256").update(`${node} ${part}`).digest("hex").slice(0, 12);
/** Every file that a start of `entry` loads. */
export function loads(entry: string): Map<string, string> {
  const files = new Map<string, string>(), todo = [entry];
  for (let file = todo.pop(); file; file = todo.pop()) {
    if (files.has(file)) continue;
    const text = readFileSync(file, "utf8");
    files.set(file, text);
    // "import type" loads nothing.
    for (const m of text.matchAll(/^(?:import|export) (?!type )[^;]*?from "(\.[^"]+)"/gm)) todo.push(join(dirname(file), m[1]));
  }
  return files;
}
/**
 * A short name for the version of the session service: every file it loads, its unit file, the Claude SDK and Node.
 * The same name before and after an update means that the update does not stop any session.
 */
export function sessionPart(root = ROOT, node = process.version): string {
  if (BUILD && root === ROOT) return withNode(BUILD.part, node);
  const sdk = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages["node_modules/@anthropic-ai/claude-agent-sdk"].version;
  const unit = join(root, "units/claude-dashboard-sessions.service"); // not in the public source
  const hash = createHash("sha256").update(`${node} ${sdk} ${existsSync(unit) ? readFileSync(unit, "utf8") : ""}`);
  for (const [file, text] of [...loads(join(root, "host.ts"))].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`\0${file.slice(root.length)}\0${text}`);
  return hash.digest("hex").slice(0, 12);
}
/** What the service of the terminals loads from other packages, beside its own files. */
export const TERM_PACKAGES = ["@lydell/node-pty", "@xterm/addon-serialize", "@xterm/headless", "ws"];
/** The same for the service that holds your terminals: every file it loads, those packages and Node. */
export function terminalPart(root = ROOT, node = process.version): string {
  if (BUILD && root === ROOT) return withNode(BUILD.terminals, node);
  const { packages } = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const hash = createHash("sha256").update([node, ...TERM_PACKAGES.map((n) => packages[`node_modules/${n}`].version)].join(" "));
  for (const [file, text] of [...loads(join(root, "terminals.ts"))].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`\0${file.slice(root.length)}\0${text}`);
  return hash.digest("hex").slice(0, 12);
}
if (import.meta.main) console.log(sessionPart(process.argv[2] && resolve(process.argv[2])));
