import type { McpServerConfig, McpServerStatus } from "@anthropic-ai/claude-agent-sdk";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "./path.ts";
import { doorFor, type Uses } from "./door.ts";
import { CACHE } from "./paths.ts";
import { DIR, readState, writeState } from "./state.ts";

/*
 * Each session has a browser profile of its own, so two sessions in one folder can both use a browser.
 * The name of a session's browser is also the name of its folder. A session keeps it after /clear and after a restart, and with it the logins.
 */
const { DASHBOARD_BROWSERS_DIR, DASHBOARD_STATE_DIR, XDG_CACHE_HOME } = process.env;
/** Where Playwright keeps its profiles. A test run has its own files, so it can never clean up yours. */
export const PROFILES = DASHBOARD_BROWSERS_DIR ?? (DASHBOARD_STATE_DIR ? join(DIR, "browsers") : join(XDG_CACHE_HOME || CACHE, "ms-playwright-mcp"));
export const OWN_NAME = /^dashboard-[0-9a-f]{18}$/;
/** When this service started. Every browser of an earlier one is closed. */
export const STARTED = Date.now();

/** Any of these says where the browser or its profile is. Playwright does not start with "isolated" and a folder together. */
const SET = "isolated|user-data-dir|cdp-endpoint|endpoint|extension|config|storage-state";
const SET_ARG = new RegExp(`^--(${SET})(=|$)`), SET_ENV = new RegExp(`^PLAYWRIGHT_MCP_(${SET.replaceAll("-", "_").toUpperCase()})$`);
/** The Playwright servers that would share the profile of the folder, each with a folder of its own. The others stay as they are. */
export function ownServers(all: Pick<McpServerStatus, "name" | "status" | "config">[], dir: string): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {};
  for (const { name, status, config: c } of all) {
    if (status === "disabled" || !c || !("command" in c)) continue;
    const args = c.args ?? [];
    if (!args.some((a) => /^@playwright\/mcp(@|$)/.test(a)) || args.some((a) => SET_ARG.test(a)) || Object.keys(c.env ?? {}).some((k) => SET_ENV.test(k))) continue;
    out[name] = { ...c, type: "stdio", args: [...args, "--user-data-dir", join(dir, name.replace(/[^\w-]+/g, "_"))] };
  }
  return out;
}

/* ---------- your own Chrome ---------- */
/** The server of Playwright for it. Another name than the one of Claude's own browser, so an "Always allow" for that one does not count here. */
export const MINE = "my-chrome", MINE_TOOL = `mcp__${MINE}__`;
/** Under this name Playwright shares it with the Browser panel. Not a name of a profile, so nothing here ever closes it or deletes something of it. */
export const mineName = (browser: string) => `${browser}-mine`;
/** The Playwright that belongs to this version of Hwee: the extension permits exactly what this one needs. */
export const mineServer = (browser: string, uses: Uses): McpServerConfig => ({
  type: "stdio", command: process.execPath, args: [join(dirname(createRequire(import.meta.url).resolve("@playwright/mcp/package.json")), "cli.js")],
  env: { PLAYWRIGHT_MCP_BIND: mineName(browser), PLAYWRIGHT_MCP_IDLE_TIMEOUT: "0", ...doorFor(uses) },
});

/** `open`: a browser was open when this was written. `chrome`: the session used your own Chrome. */
type Known = { name: string; used: number; open: boolean; chrome?: Uses };
// One list for each port: two copies of this app would write over each other.
const FILE = `browsers-${process.env.DASHBOARD_PORT ?? 5197}.json`, KEEP_MS = 60 * 86_400_000;
let known: Record<string, Known> | null = null;
const all = () => (known ??= readState<{ of: Record<string, Known> }>(FILE, { of: {} }).of);
export const freshName = () => `dashboard-${randomBytes(9).toString("hex")}`;
export const knownBrowser = (id: string): Known | undefined => (Object.hasOwn(all(), id) && OWN_NAME.test(all()[id].name) ? all()[id] : undefined);
/** The same by the name of the browser, and always from the file: the page service only reads what the session service writes. */
export const notedBrowser = (name: string): Known | undefined => Object.values(readState<{ of: Record<string, Known> }>(FILE, { of: {} }).of).filter((k) => k.name === name).sort((a, b) => b.used - a.used)[0];
export function rememberBrowser(id: string, name: string, open: boolean, now = Date.now(), chrome: Uses | null = null): void {
  known = Object.fromEntries(Object.entries({ ...all(), [id]: { name, used: now, open, ...(chrome && { chrome }) } }).filter(([, k]) => now - k.used < KEEP_MS));
  try { writeState(FILE, { of: known }); } catch (e) { console.error(`The browser of a session was not noted: ${(e as Error).message}`); } // a full disk must not stop Claude's step
}
