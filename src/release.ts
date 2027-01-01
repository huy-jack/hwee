import { createHash, createPublicKey, verify } from "node:crypto";
import { KEYS as OWN } from "./release-key.ts";
import { SESSIONS, units } from "./units.ts";

/* What a release says about itself: the file latest.json on GitHub. The signature is made on the computer of the owner, so who only controls the GitHub account cannot make one. The two variables are for the tests. */
const FROM = process.env.DASHBOARD_RELEASES ?? "https://github.com/huy-jack/hwee/releases";
const KEYS = process.env.DASHBOARD_RELEASE_KEY ? [process.env.DASHBOARD_RELEASE_KEY] : OWN;
export const LATEST = `${FROM}/latest/download/latest.json`;
export const fileOf = (version: string) => `hwee-${version}.tgz`;
export const urlOf = (version: string) => `${FROM}/download/v${version}/${fileOf(version)}`;
/** The page with every release and its changes, the newest first. Who skipped versions finds all of them there. */
export const CHANGES = FROM;
/** The extension for Chrome, on the page of the same release. A Hwee that runs from its source takes the newest one. */
export const EXTENSION = "hwee-extension.zip";
export const extensionUrl = (version?: string) => `${FROM}/${version ? `download/v${version}` : "latest/download"}/${EXTENSION}`;
export type Release = {
  version: string; /** When it came out, as ISO time. */ date: string; size: number; sha256: string; /** The lowest Node.js that it runs on. */ node: number; /** What is new, as Markdown. */ notes: string;
  /** The session part, without the version of Node. */ part: string; /** The service file of the sessions, see `unitPrint`. When one of these two changes, the update restarts the open sessions. */ unit: string;
};

/** Is `a` a higher version than `b`? The order of semver.org: 1.3.0-local.1 comes before 1.3.0, and numbers count as numbers. */
export function isHigher(a: string, b: string): boolean {
  const split = (v: string) => { const [, main, pre = ""] = v.match(/^([^-+]*)(?:-([^+]*))?/)!; return { main: main.split(".").map(Number), pre: pre ? pre.split(".") : [] }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i++) if ((x.main[i] ?? 0) !== (y.main[i] ?? 0)) return (x.main[i] ?? 0) > (y.main[i] ?? 0);
  if (!x.pre.length || !y.pre.length) return !x.pre.length && y.pre.length > 0;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === q) continue;
    if (p === undefined || q === undefined) return q === undefined;
    const n = /^\d+$/.test(p), m = /^\d+$/.test(q);
    return n && m ? Number(p) > Number(q) : n !== m ? m : p > q;
  }
  return false;
}

/** A short name for the service file of the sessions, without what differs on each computer. */
export const unitPrint = () => createHash("sha256").update(units({ app: "/app", node: "/node/bin/node", path: "/bin", dir: "/dir", host: "127.0.0.1", port: 5197 })[SESSIONS]).digest("hex").slice(0, 12);

const fits = (v: unknown, shape: RegExp) => typeof v === "string" && shape.test(v);
const isSigned = (text: string, signature: string, key: string) => { try { return verify(null, Buffer.from(text), createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" }), Buffer.from(signature, "base64")); } catch { return false; } };
/** Reads latest.json: `{ signed, signature }`, where `signed` is the text of the release. Throws when no known key signed it. Both are in one file, so they always belong together. */
export function openRelease(text: string, keys: readonly string[] = KEYS): Release {
  let signed: unknown, signature: unknown;
  try { ({ signed, signature } = JSON.parse(text)); } catch { throw new Error("The information about the new version is not readable."); }
  if (typeof signed !== "string" || typeof signature !== "string" || !keys.some((k) => isSigned(signed, signature, k))) throw new Error("The new version is not signed with the key of Hwee, so it is not used.");
  const r = JSON.parse(signed);
  // It is signed, so this is only for a mistake in the release script. The version becomes a part of an address and of a folder.
  if (!fits(r.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/) || !fits(r.sha256, /^[0-9a-f]{64}$/) || !fits(r.part, /^[0-9a-f]{12}$/) || !fits(r.unit, /^[0-9a-f]{12}$/) || !Number.isInteger(r.size) || r.size < 1 || !Number.isInteger(r.node) || !fits(r.date, /^\d{4}-\d\d-\d\dT/) || Number.isNaN(Date.parse(r.date)) || typeof r.notes !== "string") throw new Error("The information about the new version is not complete.");
  return { version: r.version, date: r.date, size: r.size, sha256: r.sha256, node: r.node, notes: r.notes, part: r.part, unit: r.unit };
}

/** What `hwee doctor` says about new versions while the page is on the internet. `runs` is the version that is live, `newest` the newest one that Hwee knows, or "". */
export function publicUpdates(runs: string, newest: string, mode: "off" | "tell" | "auto"): { good: string; warn: string[] } {
  const warn: string[] = [];
  if (runs && newest && isHigher(newest, runs)) warn.push(`Hwee ${newest} is out, and this page is on the internet. A mistake that the new version fixes is open to everybody. Update in Settings, Updates`);
  if (mode === "off") warn.push("Hwee does not look for new versions, and this page is on the internet. In Settings, Updates, choose Tell me or Automatic");
  if (mode === "tell") warn.push("New versions wait for you, and this page is on the internet. With Automatic in Settings, Updates, Hwee updates by itself when the version is 3 days old, no session works, and no open session has to restart");
  return { good: mode === "auto" ? "Hwee updates by itself when the version is 3 days old, no session works, and no open session has to restart. Else it tells you" : "", warn };
}
