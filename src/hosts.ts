import { readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { hostname } from "node:os";
import { join } from "node:path";
import { DIR } from "./paths.ts";

/*
 * The names that this server answers to. A page of another site can give its own name the address of this computer
 * (DNS rebinding). The browser then believes that this server is that site, and lets the page send requests and read
 * the answers. So a request under a name that such a page could own gets no answer.
 */

/** Names that nobody outside can get: they are not in the public DNS, or only Tailscale gives them out. */
const ENDINGS = ["localhost", "local", "lan", "home", "corp", "internal", "home.arpa", "ts.net", "beta.tailscale.net"];
/** Your own names go here, one in each line: the address of a proxy of your own, for example. */
export const FILE = "hosts";

/** "Box.Example.ts.net:443" becomes "box.example.ts.net". Null: this is no address. */
export function nameOf(host: string | undefined): string | null {
  if (!host || !URL.canParse(`http://${host}`)) return null;
  const { hostname: name, pathname, username, search, hash } = new URL(`http://${host}`);
  return pathname !== "/" || username || search || hash ? null : name.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}
/**
 * An address of numbers cannot be turned to another computer, and a name without a dot is one of your own network.
 * `own` are the names that this computer has, and those in the file.
 */
export function isKnown(host: string | undefined, own: readonly string[] = []): boolean {
  if (host === undefined) return true; // HTTP 1.0, so no browser
  const name = nameOf(host);
  if (!name) return false;
  return isIP(name) > 0 || !name.includes(".") || own.includes(name) || ENDINGS.some((end) => name === end || name.endsWith(`.${end}`));
}

const listed = (text: string) => text.split("\n").map((l) => nameOf(l.replace(/#.*$/, "").trim().toLowerCase())).filter((n): n is string => Boolean(n));
let file: { changed: number; names: string[] } = { changed: -1, names: [] };
/** Read again when the file changed, so a new name works without a restart. */
function written(): string[] {
  const path = join(DIR, FILE), changed = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (changed !== file.changed) { try { file = { changed, names: changed ? listed(readFileSync(path, "utf8")) : [] }; } catch { file = { changed, names: [] }; } }
  return file.names;
}
/** `listens` is where the server listens, which can be a name. */
export const ownNames = (listens: string): string[] => [listens.toLowerCase(), hostname().toLowerCase(), ...written()];
/** For the one who sees the refusal. The name comes from a stranger, so only letters that an address has are shown. */
export const refusal = (host: string | undefined): string => {
  const name = nameOf(host) ?? "", shown = /^[\w.:-]{1,100}$/.test(name) ? `"${name}"` : "of this request";
  return `Hwee does not know the address ${shown}. Is it yours? Then write the name as one line in the file ${join(DIR, FILE)} and open the page again.`;
};
