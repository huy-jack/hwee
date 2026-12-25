import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

/** Your own list of private words, a JSON file outside of this repo: `git config hwee.privatewords <path>`. Without it only the names of this computer count. */
function ownWords(): string[] {
  let file = "";
  try { file = execFileSync("git", ["-C", join(import.meta.dirname, ".."), "config", "--get", "hwee.privatewords"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return []; /* not set, or no git */ }
  return JSON.parse(readFileSync(file, "utf8")); // set, but not there: stop, because nobody would notice a check that looks for nothing
}
const WORDS = [homedir(), `@${userInfo().username}`, ...ownWords()].map((w) => w.toLowerCase());
/** Tailscale and home network addresses, and keys. */
const SHAPES = /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b|\b192\.168\.\d+\.\d+\b|sk-ant-[\w-]{12,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY/g;
/** The names of whole networks, the same in every book. No computer has one, and src/gate.ts needs them. */
const NETWORKS = new Set(["100.64.0.0", "192.168.0.0"]);
export function privateWords(text: string): string[] {
  const low = text.toLowerCase();
  return [...new Set([...WORDS.filter((w) => low.includes(w)), ...(text.match(SHAPES) ?? []).filter((w) => !NETWORKS.has(w))])];
}
// `git log -p … | node scripts/private.ts`: for a hook that runs before a push.
if (import.meta.main) {
  const found = privateWords(readFileSync(0, "latin1"));
  if (found.length) { console.error(`Private words: ${found.join(", ")}`); process.exit(1); }
}
