import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, replaceSync } from "./path.ts";
import type { Profile } from "./profile.ts";
import { DIR } from "./state.ts";

/** Kept here and not in the browser, so the Mac and the phone show the same prompts. */
const FILE = process.env.DASHBOARD_PROMPTS_FILE ?? join(DIR, "prompts.json");
const FIRST = ["continue"];
const MAX = 30;

const all = (): Record<Profile, string[]> => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {});
export const savedPrompts = (profile: Profile): string[] => all()[profile] ?? FIRST;
/** One change at a time, so two devices do not undo each other. */
function change(profile: Profile, prompts: string[]): string[] {
  mkdirSync(dirname(FILE), { recursive: true, mode: 0o700 });
  writeFileSync(`${FILE}.new`, JSON.stringify({ ...all(), [profile]: prompts }, null, 2), { mode: 0o600 });
  replaceSync(`${FILE}.new`, FILE);
  return prompts;
}
export const addPrompt = (profile: Profile, text: string) => { const now = savedPrompts(profile); return now.includes(text) ? now : now.length >= MAX ? null : change(profile, [...now, text]); };
export const removePrompt = (profile: Profile, text: string) => change(profile, savedPrompts(profile).filter((p) => p !== text));
