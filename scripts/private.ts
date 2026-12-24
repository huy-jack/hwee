import { existsSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

const FILE = join(import.meta.dirname, "../personal/private-words.json");
/** Words that must not leave this computer. The owner has more of them in a file that is not in the public source. */
const WORDS: string[] = [homedir(), `@${userInfo().username}`, ...(existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) as string[] : [])].map((w) => w.toLowerCase());
/** Tailscale and home network addresses, and keys. */
const SHAPES = /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b|\b192\.168\.\d+\.\d+\b|sk-ant-[\w-]{12,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY/g;
export function privateWords(text: string): string[] {
  const low = text.toLowerCase();
  return [...new Set([...WORDS.filter((w) => low.includes(w)), ...text.match(SHAPES) ?? []])];
}
