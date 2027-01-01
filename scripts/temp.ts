import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { join, slash, tmpdir, WINDOWS } from "../src/path.ts";

/* For the tests: folders and real paths in the form that Hwee uses, also on Windows. */
export const mkdtempSync = (start: string): string => slash(fs.mkdtempSync(start));
export const realpathSync = (path: string): string => slash(fs.realpathSync.native(path));
/** A link to a folder. On Windows each user may make a junction, and a symbolic link only with Developer Mode. */
export const linkFolder = (to: string, at: string): void => fs.symlinkSync(to, at, "junction");
/** Before a made-up full path: on Windows a path without a disk is not full. */
export const DISK = WINDOWS ? "C:" : "";
/** Nothing can be written to this folder now, as with a full disk. Gives what opens it again. */
export function fill(dir: string): () => void {
  if (!WINDOWS) { fs.chmodSync(dir, 0o500); return () => fs.chmodSync(dir, 0o700); }
  execFileSync("icacls", [dir, "/deny", "*S-1-1-0:(OI)(CI)(WD,AD,DC)"], { stdio: "ignore" }); // "everybody", in each language
  return () => void execFileSync("icacls", [dir, "/remove:d", "*S-1-1-0"], { stdio: "ignore" });
}
/** The home folder of this process, and of what it starts. Windows has its own name for it. Before the first import that reads it. */
export const setHome = (dir: string): string => { process.env.HOME = process.env.USERPROFILE = dir; return dir; };

/**
 * A made-up program: a small script for `sh`. Windows starts only a real program, and with Smart App Control only one with a known signature.
 * So there "gh.exe" is Node under another name. `fake-program.mjs` makes it run "gh.sh" with the `sh` of Git. Its first word may not start with "-".
 */
export function program(path: string, script: string): string {
  if (!WINDOWS) { fs.writeFileSync(path, script, { mode: 0o755 }); fs.chmodSync(path, 0o755); return path; } // also when it was there before
  fs.writeFileSync(`${path}.sh`, script);
  if (fs.existsSync(`${path}.exe`)) return path;
  if (!node) { node = join(mkdtempSync(join(tmpdir(), "node-")), "copy.exe"); fs.copyFileSync(process.execPath, node); }
  fs.linkSync(node, `${path}.exe`);
  const first = `--import=${new URL("fake-program.mjs", import.meta.url).href}`, was = process.env.NODE_OPTIONS ?? "";
  if (!was.includes(first)) process.env.NODE_OPTIONS = `${was} ${first}`.trim();
  return path;
}
let node = "";
