import { existsSync } from "node:fs";
import { extname, homedir, join, slash, tmpdir } from "./path.ts";

export const HOME = homedir();
/** "linux", "darwin" (a Mac) or "win32" (Windows). DASHBOARD_PLATFORM is for the tests: the Mac parts run on Linux too. */
export const OS = process.env.DASHBOARD_PLATFORM ?? process.platform;
/** Memory limits, memory numbers and services are there only on Linux. */
export const LINUX = OS === "linux";
/** Where programs keep what they can load again. */
export const CACHE = LINUX ? `${HOME}/.cache` : OS === "win32" ? slash(process.env.LOCALAPPDATA ?? `${HOME}/AppData/Local`) : `${HOME}/Library/Caches`;
/** A private folder with a short name, for a socket. Linux does not always have one. */
export const RUN = process.env.XDG_RUNTIME_DIR ?? (LINUX ? undefined : tmpdir());
/** The app had another name before. Who used it then keeps the old folders: moving them could lose settings. */
const place = (old: string, now: string) => (existsSync(old) ? old : now);
/** A folder that the environment names instead. */
const given = (name: string): string | undefined => { const path = process.env[name]; return path === undefined ? undefined : slash(path); };
/** Settings, marks, the password and the list of profiles. Only you can open it. */
export const DIR = given("DASHBOARD_STATE_DIR") ?? place(`${HOME}/.config/claude-dashboard`, `${HOME}/.config/hwee`);
const SHARE = place(`${HOME}/.local/share/claude-dashboard`, `${HOME}/.local/share/hwee`);
/** The files you attach to a message. */
export const FILES_DIR = given("DASHBOARD_FILES_DIR") ?? join(SHARE, "files");
/** Pictures, videos and sound that you deleted here. They can come back for 7 days (src/trash.ts). */
export const DELETED_DIR = given("DASHBOARD_DELETED_DIR") ?? join(SHARE, "deleted");
/** The speech models. */
export const VOICE_DIR = given("DASHBOARD_VOICE_DIR") ?? join(SHARE, "voice");
/** ".ts" in the project, ".js" in the package: Node runs no TypeScript inside node_modules. */
export const EXT = extname(import.meta.filename);
export const PORT = Number(process.env.DASHBOARD_PORT ?? 5197);
/** "~/dev" as a full path, without a slash at the end. */
export const full = (path: string) => slash(path.trim()).replace(/^~(?=\/|$)/, HOME).replace(/(.)\/+$/, "$1");
