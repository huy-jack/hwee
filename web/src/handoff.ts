import type { Pending } from "./types.ts";

/* Claude asks for you in its browser. src/live.ts tells it to ask with exactly these two choices. */
export const DONE = "Done", SKIP = "Skip this";
type Asked = { question: string; options: { label: string }[]; multiSelect?: boolean };
/** Claude asks for a site in your own Chrome. A window there asks the same, and your yes in it answers both. */
export const siteOf = (question: string): string => question.match(/^Allow (\S+) in Chrome\??$/)?.[1] ?? "";
/** Its question. Empty: another kind of question, or none. */
export function handoffOf(p: Pick<Pending, "tool" | "input"> | undefined): string {
  const all = p?.tool === "AskUserQuestion" ? p.input.questions as Asked[] | undefined : undefined, q = all?.length === 1 ? all[0] : undefined;
  return q && !q.multiSelect && q.options.length === 2 && [DONE, SKIP].every((l) => q.options.some((o) => o.label === l)) ? q.question : "";
}
