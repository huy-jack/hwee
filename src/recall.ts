import { open } from "node:fs/promises";
import { codexPrompt } from "./codex-files.ts";
import { readAt } from "./lines.ts";
import { isCodex, type Profile } from "./profile.ts";
import { lookTicket } from "./tickets.ts";
import { parseLines, readTail, toItems, type Item } from "./transcript.ts";

/** What a session was about, for somebody who forgot it. Empty: not known. */
export type Recall = { /** Your first message. */ first: string; /** Your latest one. Empty when it is the first. */ last: string; branch: string; /** The id of its ticket. */ ticket: string };
const STEP = 256_000, MAX_READ = 24_000_000, MAX_TEXT = 400, NEWLINE = 10, USER = Buffer.from('"type":"user"');

const short = (text: string) => text.trim().replace(/\s+/g, " ").slice(0, MAX_TEXT);
const yours = (items: Item[]): string[] => items.flatMap((i) => (i.kind === "user" && i.text.trim() ? [short(i.text)] : []));
/** It is near the start, but photos in it can make it many megabytes long. */
export async function firstOf(path: string): Promise<string> {
  const file = await open(path);
  try {
    let line: Buffer[] = [];
    for (let at = 0; at < MAX_READ; at += STEP) {
      const part = await readAt(file, at, STEP);
      let from = 0;
      for (let end = part.indexOf(NEWLINE); end >= 0; end = part.indexOf(NEWLINE, from)) {
        const whole = Buffer.concat([...line, part.subarray(from, end)]);
        line = []; from = end + 1;
        const said = whole.includes(USER) ? yours(parseLines(whole.toString("utf8")).flatMap(toItems))[0] : undefined;
        if (said) return said;
      }
      line.push(part.subarray(from));
      if (part.length < STEP) return "";
    }
    return "";
  } finally { await file.close(); }
}
/** The card is there in a moment or it is no help, so it goes without the ticket when that takes long. */
const soon = <T>(what: Promise<T>, none: T, ms = 1_500): Promise<T> => new Promise((done) => {
  const timer = setTimeout(() => done(none), ms);
  what.catch(() => none).then((value) => { clearTimeout(timer); done(value); });
});
export async function recall(profile: Profile, id: string, path: string | null): Promise<Recall> {
  if (!path) return { first: "", last: "", branch: "", ticket: "" };
  const [first, { items, lines }, ticket] = await Promise.all([isCodex(profile) ? codexPrompt(path).then(short) : firstOf(path), readTail(path, 300), soon(lookTicket(profile, id, path, { peek: true }).then((t) => t.main?.id ?? ""), "")]);
  const last = yours(items).at(-1) ?? "", branch = lines.findLast((l) => typeof l?.gitBranch === "string" && l.gitBranch)?.gitBranch ?? "";
  return { first, last: last === first ? "" : last, branch: branch === "HEAD" ? "" : branch, ticket };
}
