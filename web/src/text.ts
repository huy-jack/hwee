/* What a text means: the parts of a prompt, and what a shell command does. No page here, so the tests load this file too. */
import { ends } from "../../src/output.ts";

/** A file name that you can trust to be one: it has an ending, or it ends in "/". `@name` alone can be anything. */
export const looksLikeFile = (name: string) => !name.includes("://") && /\/$|\.[A-Za-z]\w{0,9}$/.test(name);
/** Where you spoke: the words with a space around them, but none before a dot or at the start of a line. */
export function spoken(text: string, start: number, end: number, words: string): string {
  return `${/\S$/.test(text.slice(0, start)) ? " " : ""}${words}${/^[^\s.,;:!?)\]]/.test(text.slice(end)) ? " " : ""}`;
}
/** A space before "!" changes nothing: it is cut off before the message goes out. */
export const isShell = (text: string) => /^\s*!\s*\S/.test(text);
export type PromptPart = [text: string, kind: "" | "cmd" | "skill" | "file", name: string];
/**
 * Cuts a prompt in parts. The texts together are the prompt again.
 * With files attached, "!" does not run a command: the text is a message.
 */
export function promptParts(text: string, attached = false): PromptPart[] {
  if (!attached && isShell(text)) return [[text, "cmd", ""]];
  const parts: PromptPart[] = [], skill = text.match(/^\s*\/([\w:.-]+)(?=\s|$)/);
  let at = 0;
  if (skill) { parts.push([skill[0], "skill", skill[1]]); at = skill[0].length; }
  for (const m of text.matchAll(/(?<=^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    if (m.index < at) continue;
    const whole = m[1] ? m[0] : m[0].replace(/[.,;:!?)\]'’]+$/, ""); // the end of your sentence is not the file
    if (whole.length < 2) continue;
    if (m.index > at) parts.push([text.slice(at, m.index), "", ""]);
    parts.push([whole, "file", (m[1] ?? whole.slice(1)).replace(/#L\d+(-\d+)?$/, "")]);
    at = m.index + whole.length;
  }
  if (at < text.length) parts.push([text.slice(at), "", ""]);
  return parts;
}

/* ---------- shell commands ---------- */
/** Where a command name can stand: at the start, after ; & | ( or a quote, or after a word like xargs. Then VAR=x and a folder. */
const START = String.raw`(?:^|[;&|(\n"'\x60]|\b(?:xargs|sudo|then|do|else|exec|time|nohup|env|timeout\s+\S+)(?:\s+-\S+)*\s)\s*(?:\w+=\S*\s+)*(?:[~\w./-]*\/)?`;
const runs = (names: string, rest = "") => new RegExp(`${START}(?:${names})(?=\\s|$|;|\\))${rest}`, "im");
const LINE = String.raw`[^\n;&|]*`;
/** [what it looks for, what it does, the word on the button] */
const RISKS: [RegExp, string, string][] = [
  [/\bsystemctl\b[^\n;&|]*\b(?:stop|restart|kill|disable)\b[^\n;&|]*\b(?:claude-dashboard|hwee)\b/i, "It stops or restarts Hwee. All its open sessions close for a moment.", "stop it"],
  [runs("rm|rmdir|unlink|shred|dd|mkfs\\S*"), "It deletes or overwrites files. They do not come back.", "delete"],
  [new RegExp(`${runs("find").source}${LINE}\\s-delete\\b`, "im"), "It deletes files. They do not come back.", "delete"],
  [runs("git", `${LINE}\\sclean\\b`), "It deletes files that Git does not keep.", "delete"],
  [runs("git", `${LINE}\\spush\\b${LINE}\\s(?:-f|--force\\S*|\\+\\S+)(?=\\s|$)`), "It overwrites the branch that everybody shares.", "overwrite"],
  [runs("git", `${LINE}\\spush\\b${LINE}\\s(?:-d|--delete|:\\S+)(?=\\s|$)`), "It deletes a branch that everybody shares.", "delete"],
  [runs("git", `${LINE}\\spush\\b${LINE}\\s(?:\\S+:)?(?:main|master)(?=\\s|$)`), "It pushes to the main branch.", "push"],
  [runs("git", `${LINE}\\s(?:reset\\b${LINE}--hard|checkout\\s+(?:${LINE}\\s)?(?:--|\\.)(?=\\s|$)|restore\\b|stash\\s+(?:drop|clear)|worktree\\s+remove)`), "It throws away work that is not saved in Git.", "throw away"],
  [/\bgit\b[^\n;&|]*\sbranch\b[^\n;&|]*\s-D\b/, "It deletes a branch, also when its work is nowhere else.", "delete"], // -d is safe: Git refuses
  [runs("systemctl|service", `${LINE}\\s(?:stop|restart|kill|disable)\\b`), "It stops or restarts a service.", "stop it"],
  [runs("kill|pkill|killall|shutdown|reboot|poweroff"), "It stops programs that run now.", "stop them"],
  [runs("docker|docker-compose|podman", `${LINE}\\s(?:stop|rm|rmi|kill|down|restart|prune)\\b`), "It stops or deletes containers.", "stop them"],
  [/\b(?:drop\s+(?:table|database|schema|column|index)|truncate\s+(?:table\s+)?\w|delete\s+from|flushall|flushdb|dropdb)\b/i, "It deletes data in a database.", "delete"],
  [/\balembic\b[^\n;&|]*\bdowngrade\b/i, "It takes a database step back, and that can delete data.", "go back"],
  [/\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:ba|z|da)?sh\b|\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)/i, "It runs a script from another place, and you do not see that script here.", "trust it"],
  [runs("chmod|chown", `${LINE}\\s(?:-\\w*R\\w*|--recursive)\\b`), "It changes who can use many files.", "change them"],
  [runs("npm|pnpm|yarn|bun|nub", `${LINE}\\spublish\\b`), "It publishes a package for everybody.", "publish"],
  [runs("gh", `\\s+(?:pr\\s+merge|repo\\s+delete|release\\s+(?:create|delete))\\b`), "It changes something on GitHub that other people use.", "do it"],
  [runs("vercel", `${LINE}--prod\\b`), "It puts a new version on the live site.", "publish"],
  [new RegExp(`${runs("printenv").source}|${START}env\\s*(?:$|[|;&>\\n])|\\.env(?:\\.\\w+)?(?=\\s|$|["'])|\\bid_(?:rsa|ed25519)\\b|\\.pem\\b|\\bcredentials?\\b|\\bpgpass\\b`, "im"), "It can show a password or a key, and Claude reads the output.", "show it"],
];
/** What can go wrong, in words. An empty list only means that no word of the list is in it. */
export const risksOf = (command: string) => RISKS.filter(([re]) => re.test(command)).map(([, says, verb]) => ({ says, verb })).filter((r, i, all) => all.findIndex((x) => x.says === r.says) === i);
/** A part that you fill in, like <name>. Not "< file", "<<EOF" or "<(…)". */
export const blankOf = (command: string) => command.match(/(?<![<\w])<([A-Za-z][\w./-]*(?: [\w./-]+)*)>/)?.[0] ?? "";
/** Why the dashboard cannot run it: it has no keyboard for the command, and it is not your Mac. */
export function handOnly(command: string): string {
  if (runs("brew|open|pbcopy|pbpaste|scp|osascript|defaults").test(command)) return "For your Mac";
  if (new RegExp(`${START.replace("sudo|", "")}sudo\\b(?!\\s+-n\\b)`, "im").test(command)) return "Asks for a password";
  if (runs("vi|vim|nvim|nano|emacs|less|more|top|htop|man|watch|tmux|screen|ssh|passwd|su").test(command) || runs("git", `${LINE}\\s(?:rebase${LINE}\\s-i|add${LINE}\\s-[ip])\\b`).test(command) || runs("docker|kubectl", `${LINE}\\s-(?:it|ti)\\b`).test(command) || /^\s*(?:claude|python3?|node|psql|redis-cli|bash|zsh|sh)\s*$/.test(command)) return "Needs a terminal";
  return "";
}
/** Something is left when the comments are gone. */
export const isCommand = (command: string) => command.split("\n").some((l) => l.trim() && !/^\s*#/.test(l));

/** Text as a block of Markdown that nothing in it can end. The middle of a very long one is left out. */
export function fenced(text: string): string {
  const all = ends(text.replace(/[ \t]+$/gm, "").trim(), 4_000, 12_000), fence = "`".repeat(Math.max(3, ...[...all.matchAll(/`+/g)].map(([run]) => run.length + 1)));
  return `${fence}text\n${all}\n${fence}`;
}

const MAX_QUOTE = 1_000;
/** Your text with a part of an answer under it, as a Markdown quote. The cursor goes to the end, for your reply. */
export function quoted(before: string, part: string): string {
  const all = part.trim(), short = all.length > MAX_QUOTE ? `${all.slice(0, MAX_QUOTE).trimEnd()} …` : all;
  return `${before.trim() && `${before.trimEnd()}\n\n`}${short.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}\n\n`;
}
const MAX_TICKET = 20_000;
/** A ticket as a message to Claude. Other people wrote it, so it stands there as a quote: you and Claude see what is not from you. */
export function ticketText(before: string, t: { id: string; url: string; title: string; service: string; text: string; talk: { who: string; at: number; text: string }[] }): string {
  const all = [t.text.trim(), ...t.talk.map((c) => `**${c.who}** commented on ${new Date(c.at).toISOString().slice(0, 10)}:\n\n${c.text.trim()}`)].filter(Boolean).join("\n\n");
  const some = all.length > MAX_TICKET ? `${all.slice(0, MAX_TICKET).trimEnd()} …\n\n(The rest is in ${t.service}.)` : all;
  return `${before.trim() && `${before.trimEnd()}\n\n`}Work on this ${t.service} ticket: ${t.id}, ${t.title.replace(/\s+/g, " ").trim()}\n${t.url}\n${some && `\nThis is its text in ${t.service}:\n\n${some.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}\n`}\n`;
}
/** The first block that you have not read, by the times that the server gave. What came before a later message of yours you know already. Null: nothing. */
export function firstNew<T extends { kind: string; at?: number }>(blocks: T[], readTo: number): T | null {
  let first: T | null = null;
  for (const b of blocks) {
    if (!b.at || b.at <= readTo + 5000) continue; // the live time and the saved time of one answer can differ a little
    if (b.kind === "user") first = null; else if (b.kind === "text") first ??= b;
  }
  return first;
}

/* ---------- the files that an answer names ---------- */
/** Types that get a card. src/named.ts has the same list, but the page cannot load it. */
const HAS_FINISHED = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|epub|csv|tsv|zip|tar|tgz|gz|7z|apk|ipa|dmg)(?![\p{L}\p{N}_])/iu;
export const namesFinished = (text: string): boolean => HAS_FINISHED.test(text);
/** If a link in an answer may stay one. The browser says where it goes: "http:/api" looks like the web, and is an address of Hwee. A full address of Hwee stays, because somebody can write one on purpose. With its line, "server.ts:120" looks like an address too. */
export function leadsAway(to: string, here: string): boolean {
  if (!/^[a-z][\w+.-]*:|^\/\//i.test(to.replace(/^([^:]*[./][^:]*)(?::\d+(?:[-–:]\d+)?)$/, "$1"))) return false;
  try { return new URL(to, here).origin !== new URL(here).origin || /^[a-z][\w+.-]*:\/\//i.test(to); } catch { return false; }
}
/** What makes a name a part of a longer one. A dot behind it is the end of a sentence, unless an ending follows. */
const BEFORE = /[\p{L}\p{M}\p{N}_/.~-]$/u, AFTER = /^(?:[\p{L}\p{M}\p{N}_/-]|\.[\p{L}\p{N}_])/u;
type Wanted<T> = { words: string; of: T };
/** Where these words stand in a text, in its order. The longest go first, and no letter belongs to two of them. `may`: if this place counts. */
export function placesOf<T>(text: string, all: Wanted<T>[], may: (of: T, from: number, to: number) => boolean = () => true): { from: number; to: number; of: T }[] {
  const out: { from: number; to: number; of: T }[] = [];
  for (const { words, of } of all.filter((x) => x.words).sort((a, b) => b.words.length - a.words.length)) {
    for (let from = text.indexOf(words); from >= 0; from = text.indexOf(words, from + 1)) {
      const to = from + words.length;
      if (BEFORE.test(text.slice(Math.max(0, from - 2), from)) || AFTER.test(text.slice(to, to + 3)) || out.some((p) => p.from < to && from < p.to) || !may(of, from, to)) continue;
      out.push({ from, to, of });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

/** What you wrote after the part that went out. When you changed that part, all of it stays. */
export const rest = (now: string, sent: string): string => (now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);
