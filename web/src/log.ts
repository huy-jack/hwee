import { plural } from "./lib.ts";
import { render, type Code, type Rendered } from "./markdown.tsx";
import { get, newKey } from "./state.ts";
import { handOnly, isCommand } from "./text.ts";
import type { Item } from "./types.ts";

/* The conversation as data. An item from the server becomes a block, or changes one. A block never changes in place: a changed one is a new object, so React draws only that one again. */
export type Tool = { id: string; kind: StepKind; name: string; label: string; path: string; detail: string; diff?: string; failed: boolean; results: string[] };
type Of<K extends string, T> = { key: number; kind: K } & T;
export type UserBlock = Of<"user", { text: string; files: { name: string; path: string }[]; photos: string[]; uuid?: string; queued: boolean; /** Nothing can start right before it. */ mid?: boolean; at?: number }>;
export type TextBlock = Of<"text", { page: Rendered; uuid?: string; at?: number }>;
export type ShellBlock = Of<"shell", { id: string; command: string; /** Null: nothing to show yet. */ output: string | null; failed: boolean; /** It runs, and `output` is what came until now. */ running?: boolean }>;
export type StepsBlock = Of<"steps", { tools: Tool[]; /** Claude is still on the last step. */ live: boolean }>;
export type Block = UserBlock | TextBlock | ShellBlock | StepsBlock | Of<"note", { text: string }>;
/** A command that Claude gave you, with its Run button. `wait`: you pressed it and nothing came back yet. */
export type Run = { code: Code; command: string; /** Why the page has no Run button here. */ why: string; wait: boolean; id: string; /** The block with its output. */ shell: number; state: "" | "running" | "done" | "failed" };
/** An answer where a copy of the conversation can end. */
export type Point = { you: string; answer: string; uuid: string; turn: number };
export type Log = { blocks: Block[]; runs: Run[]; points: Point[]; you: string; turn: number; /** The steps that the next tool call joins. */ steps: number; /** A command from a terminal, which saves its output apart. */ lastShell: number };
export const emptyLog = (): Log => ({ blocks: [], runs: [], points: [], you: "", turn: 0, steps: 0, lastShell: 0 });

const swap = <T,>(list: T[], find: (x: T) => boolean, change: (x: T) => T): T[] => { const at = list.findLastIndex(find); return at < 0 ? list : list.with(at, change(list[at])); };
const changeBlock = <K extends Block["kind"]>(log: Log, kind: K, find: (b: Extract<Block, { kind: K }>) => boolean, change: (b: Extract<Block, { kind: K }>) => Block) =>
  swap(log.blocks, (b) => b.kind === kind && find(b as Extract<Block, { kind: K }>), (b) => change(b as Extract<Block, { kind: K }>));
/** Claude does something else now. */
export const endSteps = (log: Log): Log => ({ ...log, blocks: changeBlock(log, "steps", (b) => b.key === log.steps && b.live, (b) => ({ ...b, live: false })) });
const put = (log: Log, block: Block): Log => { const ended = endSteps(log); return { ...ended, steps: 0, blocks: [...ended.blocks, block] }; };
const inFolder = (text: string) => { const at = `${get().view!.session!.cwd}/`; return (get().windows ? text.replaceAll(at.replaceAll("/", "\\"), "") : text).replaceAll(at, ""); };

function commandsOf({ codes }: Rendered): Run[] {
  return codes.flatMap((code) => {
    const text = code.text.trim();
    if (!(get().windows === "powershell" ? /^(powershell|pwsh|ps1|shell)$/ : /^(bash|sh|zsh|shell)$/).test(code.language) || !isCommand(text) || /\n… \(\d+ more characters\)$/.test(text)) return []; // a long answer is cut, maybe inside its last block
    const command = text.split("\n").every((l) => l.startsWith("$ ")) ? text.replace(/^\$ /gm, "") : text;
    return [{ code, command, why: handOnly(command), wait: false, id: "", shell: 0, state: "" as const }];
  });
}
/** While a command runs, its block shows this much of the end. The whole output comes when it ends. */
const LIVE = 20_000;
/** `text` is new, and goes below what is there. `whole` is all of it, after a new connection. */
export const shellSays = (log: Log, id: string, text: string, whole = false): Log => ({ ...log, blocks: changeBlock(log, "shell", (b) => b.id === id && Boolean(b.running), (b) => ({ ...b, output: ((whole ? "" : b.output ?? "") + text).slice(-LIVE) })) });
/** The output of a "!" command is in. */
function endShell(log: Log, key: number, output: string, failed: boolean): Log {
  return { ...log, blocks: changeBlock(log, "shell", (b) => b.key === key, (b) => ({ ...b, output: output || "(no output)", failed, running: false })), runs: log.runs.map((r) => (key && r.shell === key ? { ...r, state: failed ? "failed" : "done" } : r)) };
}
/** Puts an earlier part of the conversation before the one on the screen. */
export function joinEarlier(older: Log, log: Log): Log {
  const last = older.blocks.at(-1), first = log.blocks[0], cut = !log.points[0]?.you; // the first answer on the screen belongs to a question from before
  const blocks = last?.kind === "steps" && first?.kind === "steps" ? [...older.blocks.slice(0, -1), { ...first, tools: [...last.tools, ...first.tools] }, ...log.blocks.slice(1)] : [...older.blocks, ...log.blocks];
  const points = older.points.filter((p) => !(cut && log.points.length && p.turn === older.turn)).map((p) => ({ ...p, turn: -1 })); // only a new answer looks at the turn
  return { ...log, blocks, runs: [...older.runs, ...log.runs], points: [...points, ...log.points.map((p, i) => (cut && i === 0 ? { ...p, you: older.you } : p))] };
}
export const shellEnded = (log: Log, id: string, output: string, failed: boolean) => endShell(log, log.blocks.find((b) => b.kind === "shell" && b.id === id)?.key ?? 0, output, failed);
export const delivered = (log: Log, uuid: string, mid?: boolean): Log => ({ ...log, blocks: changeBlock(log, "user", (b) => b.uuid === uuid, (b) => ({ ...b, queued: false, mid: mid || b.mid })) });
export const changeRun = (log: Log, code: Code, patch: Partial<Run>): Log => ({ ...log, runs: log.runs.map((r) => (r.code === code ? { ...r, ...patch } : r)) });

/** Your text, and the files that you added to it: the message names their paths. */
export function apart(message: string): { text: string; files: { name: string; path: string }[] } {
  const files: { name: string; path: string }[] = [];
  const text = message.replace(/\n?@"([^"]*\/(?:hwee|claude-dashboard)\/files\/[0-9a-f]{8}\/([^"]+))"/g, (_, path: string, name: string) => { files.push({ name, path }); return ""; });
  return { text, files };
}
const namesOf = (files: { name: string }[]) => files.map((f) => f.name).join(", ");
/** You took a message back before Claude read it. */
export function without(log: Log, uuid: string): Log {
  const blocks = log.blocks.filter((b) => b.kind !== "user" || b.uuid !== uuid), last = blocks.findLast((b) => b.kind === "user");
  return { ...log, blocks, you: last ? last.text || namesOf(last.files) : "" };
}

export function addItem(log: Log, i: Item): Log {
  const key = newKey();
  switch (i.kind) {
    case "user": {
      const { text, files } = apart(i.text);
      return { ...put(log, { key, kind: "user", text, files, photos: i.photos ?? [], uuid: i.uuid, queued: Boolean(i.queued), mid: i.mid, at: i.at }), you: text || namesOf(files), turn: log.turn + 1 };
    }
    case "text": {
      const page = render(i.text, { sets: true }), next = put(log, { key, kind: "text", page, uuid: i.uuid, at: i.at });
      next.runs = [...log.runs, ...commandsOf(page)];
      if (!i.uuid) return next;
      const point = { you: log.you, answer: i.text, uuid: i.uuid, turn: log.turn }; // of one turn only the last answer counts
      return { ...next, points: [...log.points.filter((p) => p.turn !== log.turn), point] };
    }
    case "note": return put(log, { key, kind: "note", text: i.text });
    case "shell": {
      if (!i.command && log.lastShell) return { ...endShell(log, log.lastShell, i.output, false), lastShell: 0 };
      const isRun = (r: Run) => r.command === i.command, waits = (r: Run) => r.wait && isRun(r), done = Boolean(i.id || i.output);
      const next = put(log, { key, kind: "shell", id: i.id, command: i.command, running: Boolean(i.running), output: i.running ? i.output.slice(-LIVE) : done ? i.output || "(no output)" : null, failed: !i.running && Boolean(i.failed) });
      return { ...next, runs: swap(log.runs, log.runs.some(waits) ? waits : isRun, (r) => ({ ...r, wait: false, id: i.id, shell: key, state: i.running ? "running" : i.failed ? "failed" : "done" })), lastShell: done ? 0 : key };
    }
    case "tool": {
      const busy = ["busy", "needs-you"].includes(get().view!.session!.status);
      const tool: Tool = { id: i.id, kind: stepKind(i.name), name: i.name, label: inFolder(i.summary), path: i.summary, detail: i.detail, diff: i.diff, failed: false, results: [] };
      if (log.steps) return { ...log, blocks: changeBlock(log, "steps", (b) => b.key === log.steps, (b) => ({ ...b, tools: [...b.tools, tool], live: busy })) };
      return { ...put(log, { key, kind: "steps", tools: [tool], live: busy }), steps: key };
    }
    case "result": return { ...log, blocks: changeBlock(log, "steps", (b) => b.tools.some((t) => t.id === i.id), (b) => ({ ...b, tools: b.tools.map((t) => (t.id === i.id ? { ...t, failed: t.failed || i.error, results: [...t.results, i.text || "(no output)"] } : t)) })) };
  }
}

/* ---------- what a tool call does, in words ---------- */
const STEP_KINDS = { read: /^(Read|NotebookRead)$/, edit: /^(Edit|MultiEdit|Write|NotebookEdit)$/, run: /^(Bash|PowerShell)$/, search: /^(Grep|Glob|ToolSearch)$/, web: /^Web/, agent: /^(Agent|Task)$/, skill: /^Skill$/, ask: /^AskUserQuestion$/, plan: /^ExitPlanMode$/, tasks: /^(Task(Create|Update|List|Get)|TodoWrite)$/ };
export type StepKind = keyof typeof STEP_KINDS | "other";
const stepKind = (name: string): StepKind => (Object.keys(STEP_KINDS) as (keyof typeof STEP_KINDS)[]).find((k) => STEP_KINDS[k].test(name)) ?? "other";
export const STEP_ICON: Record<StepKind, string> = { read: "page", edit: "pencil", run: "run", search: "search", web: "web", agent: "agent", skill: "model", ask: "ask", plan: "plan", tasks: "tasks", other: "tool" };
const STEP_TEXT: Record<StepKind, (n: number) => string> = {
  read: (n) => `read ${plural(n, "file")}`, edit: (n) => `edited ${plural(n, "file")}`, run: (n) => `ran ${plural(n, "command")}`, search: (n) => (n === 1 ? "searched once" : `searched ${n} times`), web: () => "looked on the web",
  agent: (n) => `started ${plural(n, "agent")}`, skill: (n) => `loaded ${plural(n, "skill")}`, tasks: () => "updated the task list", ask: (n) => (n === 1 ? "asked a question" : `asked ${n} times`), plan: () => "wrote a plan", other: (n) => `used ${plural(n, "other tool")}`,
};
export function stepsText(tools: Tool[]): string {
  const kinds = Map.groupBy(tools, (t) => t.kind);
  const parts = [...kinds].map(([kind, of]) => STEP_TEXT[kind](new Set(of.map((t) => ((kind === "read" || kind === "edit") && t.path ? t.path : t.id))).size)).join(", "); // one file twice is one file
  return parts[0].toUpperCase() + parts.slice(1);
}
