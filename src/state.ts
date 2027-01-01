import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, replaceSync } from "./path.ts";
import { DIR } from "./paths.ts";

export { DIR } from "./paths.ts";
/** Small files that only this app reads. They can hold text of your messages, so only you can open them. */
export function readState<T extends object>(name: string, empty: T): T {
  const path = join(DIR, name);
  // A broken file must not stop the dashboard.
  try { return existsSync(path) ? { ...empty, ...JSON.parse(readFileSync(path, "utf8")) } : empty; } catch (e) { console.error(`${name} is not readable: ${(e as Error).message}`); return empty; }
}
/** Written beside the old one first, so a crash leaves one of the two whole. */
export function writeState(name: string, value: object): void {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const path = join(DIR, name);
  writeFileSync(`${path}.new`, JSON.stringify(value), { mode: 0o600 });
  replaceSync(`${path}.new`, path);
}
