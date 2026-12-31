import { randomBytes } from "node:crypto";
import { isIPv6 } from "node:net";
import { PORT } from "./paths.ts";
import { readState, writeState } from "./state.ts";

/*
 * Where Claude's Playwright finds your own Chrome: a path on the port of the page service. It needs a word that is in a file
 * which only you can open. This keeps other users of this computer and web pages out. It does not keep Claude out, and it does
 * not have to: your Chrome itself decides what is permitted.
 */
type Door = { url: string; word: string };
const FILE = `chrome-door-${PORT}.json`, NONE: Door = { url: "", word: "" };
export const DOOR = /^\/api\/chrome\/claude\/([0-9a-f]{16})\/([0-9a-f-]{36})$/, HEADER = "x-hwee-door";
/** The page service writes it at its start. The session service reads it when a session needs it. */
export function openDoor(host: string): string {
  const old = readState<Door>(FILE, NONE), url = `ws://${isIPv6(host) ? `[${host}]` : host}:${PORT}/api/chrome/claude`, word = old.word || randomBytes(32).toString("hex");
  if (old.url !== url || old.word !== word) writeState(FILE, { url, word });
  return word;
}
/** A session with your Chrome. `key` stays the same after /clear, and it is the name of the session in that Chrome. */
export type Uses = { id: string; key: string; name: string };
/** For Playwright, in variables: other users of this computer can read the arguments of a program. */
export function doorFor({ id, key }: Uses): Record<string, string> {
  const { url, word } = readState<Door>(FILE, NONE);
  if (!url) throw new Error("The page service of Hwee did not start yet.");
  return { PLAYWRIGHT_MCP_CDP_ENDPOINT: `${url}/${id}/${key}`, PLAYWRIGHT_MCP_CDP_HEADERS: `${HEADER}: ${word}` };
}
