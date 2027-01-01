import { open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "./path.ts";
import { codexPath } from "./codex-files.ts";
import { linesOf } from "./codex-lines.ts";
import { ends } from "./output.ts";
import { dirOf, isCodex, type Profile } from "./profile.ts";

/** Claude Code writes this line itself when a turn ends without an answer. */
export const FILLER = "No response requested.";
export type Item =
  | { kind: "user"; text: string; uuid?: string; queued?: boolean; /** Claude read it while it worked, or together with another one: nothing can start right before it. */ mid?: boolean; /** Small previews, as data URLs. */ photos?: string[]; at?: number }
  | { kind: "shell"; id: string; command: string; output: string; running?: boolean; failed?: boolean }
  | { kind: "text"; text: string; /** Where a copy of the conversation can end. */ uuid?: string; /** When it was written. */ at?: number }
  | { kind: "tool"; id: string; name: string; summary: string; detail: string; diff?: string }
  | { kind: "result"; id: string; text: string; error: boolean }
  | { kind: "note"; text: string };

const MAX_TEXT = 20_000;
/** You copy your own text and send it again, so it stays whole. The longest message that the page can send. */
const MAX_OWN = 500_000;
const MAX_TOOL = 4_000;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters)` : s);

export function toolSummary(input: Record<string, unknown>): string {
  if (typeof input.taskId === "string") return [`#${input.taskId}`, input.status, input.subject].filter(Boolean).join(" ");
  for (const key of ["command", "file_path", "pattern", "url", "query", "skill", "subject", "description", "prompt"]) {
    const value = input[key];
    if (typeof value === "string" && value) return value.split("\n")[0].slice(0, 200);
  }
  return "";
}

/** Line diff of an Edit or Write call, one "-", "+" or " " prefix per line. */
export function toolDiff(name: string, input: Record<string, unknown>): string | undefined {
  if (name === "Edit" && typeof input.diff === "string") return cut(input.diff, MAX_TOOL); // Codex has it ready
  if (name === "Write" && typeof input.content === "string") return cut(input.content.split("\n").map((l) => `+${l}`).join("\n"), MAX_TOOL);
  if (name !== "Edit" || typeof input.old_string !== "string" || typeof input.new_string !== "string") return undefined;
  const a = input.old_string.split("\n"), b = input.new_string.split("\n");
  if (a.length * b.length > 250_000) return cut([...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)].join("\n"), MAX_TOOL);
  // Longest common subsequence: rows[i][j] is the number of lines a[i..] and b[j..] share in order.
  const rows = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) rows[i][j] = a[i] === b[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
  const out: string[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push(` ${a[i]}`); i++; j++; }
    else if (i < a.length && (j === b.length || rows[i + 1][j] >= rows[i][j + 1])) out.push(`-${a[i++]}`);
    else out.push(`+${b[j++]}`);
  }
  return cut(out.join("\n"), MAX_TOOL);
}

/** Text Claude Code injects into user turns: reminders, command wrappers, agent notifications. */
function humanText(text: string): string {
  const cleaned = text.replace(/<system-reminder[^>]*>[\s\S]*?<\/system-reminder[^>]*>/g, "").trim();
  const command = cleaned.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (command) {
    const args = cleaned.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? "";
    return `${command[1]} ${args}`.trim();
  }
  if (/^(<local-command|<task-notification|<bash-|Another Claude session sent a message)/.test(cleaned)) return "";
  return cleaned;
}

function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : "")).filter(Boolean).join("\n");
}

export type Picture = { type: string; data: string };
/** One part of a message, when it is a picture. No SVG: it can hold a script. */
export const pictureOf = (b: any): Picture[] => (b?.type === "image" && b.source?.type === "base64" && /^image\/(png|jpeg|gif|webp)$/.test(b.source.media_type) && typeof b.source.data === "string" ? [{ type: b.source.media_type, data: b.source.data }] : []);

/** Claude got this with the first part of an output, because you wrote something while the command ran. The whole output is saved after it. */
export const RUNS_ON = "It still runs. The whole output comes when it ends.";
/** A command you ran with "!". The terminal saves the command and its output as two lines, this app as one. */
function shellItem(text: string): Item | null {
  const part = (tag: string) => text.match(new RegExp(`<${tag}>([\\s\\S]*)</${tag}>`))?.[1];
  const command = part("bash-input"), out = part("bash-stdout"), err = part("bash-stderr");
  if ((command === undefined && out === undefined && err === undefined) || err === RUNS_ON) return null;
  return { kind: "shell", id: "", command: (command ?? "").trim(), output: ends([out, err].filter(Boolean).join("\n").trim(), 1_000, 3_000), ...(/(?:^|\n)(?:Exit code \d+|Stopped(?: after 2 minutes)?\.)$/.test(err?.trim() ?? "") ? { failed: true } : {}) };
}

/** What you wrote while Claude worked, and Claude read before its turn ended. It is saved as an attachment, as are notices and messages of other agents. */
const sentMeanwhile = (a: any): boolean => a?.type === "queued_command" && a.commandMode === "prompt" && !a.isMeta && (a.origin?.kind ?? "human") === "human";

/** One history line or one SDK message to display items. Both use the same message shape. */
export function toItems(line: any): Item[] {
  if (!line || line.isSidechain || line.isMeta || line.parent_tool_use_id) return [];
  if (line.type === "system" && line.subtype === "compact_boundary") return [{ kind: "note", text: "Older messages were summarized here." }];
  if (line.isCompactSummary) return [];
  if (line.type === "codex") return line.note ? [{ kind: "note", text: line.note }] : [];
  if (line.type === "attachment") return sentMeanwhile(line.attachment) ? toItems({ type: "user", timestamp: line.timestamp, uuid: line.attachment.source_uuid, mid: true, message: { content: line.attachment.prompt } }) : [];
  const content = line.message?.content, time = Date.parse(line.timestamp), at = time ? { at: time } : {};
  if (line.type === "assistant" && Array.isArray(content)) {
    return content.flatMap((b: any): Item[] => {
      if (b.type === "text" && b.text?.trim() && b.text !== FILLER) return [{ kind: "text", text: cut(b.text, MAX_TEXT), ...(typeof line.uuid === "string" ? { uuid: line.uuid } : {}), ...at }];
      if (b.type === "tool_use") {
        const input = b.input ?? {};
        return [{ kind: "tool", id: b.id, name: b.name, summary: toolSummary(input), detail: cut(JSON.stringify(input, null, 2), MAX_TOOL), diff: toolDiff(b.name, input) }];
      }
      return [];
    });
  }
  if (line.type === "user") {
    const own = { ...(typeof line.uuid === "string" ? { uuid: line.uuid } : {}), ...(line.mid === true ? { mid: true } : {}), ...at };
    const shell = shellItem(typeof content === "string" ? content : blockText(content));
    if (shell && /^\s*<bash-/.test(typeof content === "string" ? content : blockText(content))) return [shell];
    if (typeof content === "string") {
      const text = humanText(content);
      return text ? [{ kind: "user", text: cut(text, MAX_OWN), ...own }] : [];
    }
    if (!Array.isArray(content)) return [];
    const results = content
      .filter((b: any) => b.type === "tool_result")
      .map((b: any): Item => ({ kind: "result", id: b.tool_use_id, text: cut(blockText(b.content), MAX_TOOL), error: b.is_error === true }));
    const text = humanText(blockText(content.filter((b: any) => b.type !== "tool_result")));
    if (/^\[Request interrupted by user/.test(text)) return [...results, { kind: "note", text: "Stopped." }];
    return text ? [...results, { kind: "user", text: cut(text, MAX_OWN), ...own }] : results;
  }
  return [];
}

/** One line that says where a session stands: its own "result:" or "needs input:" line, else the first line of the answer. */
export function statusLine(text: string): string {
  const lines = text.replace(/```[\s\S]*?(```|$)/g, "").split("\n").map((l) => l.replace(/^[\s#>*-]+/, "").replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim()).filter(Boolean);
  const said = lines.findLast((l) => /^(result|needs input|failed):\s*\S/i.test(l));
  return (said ? said.replace(/^[a-z ]+:\s*/i, "") : (lines[0] ?? "").replace(/^BLUF:\s*/, "")).slice(0, 240);
}

const OF_CODEX = /^(session_meta|turn_context|compacted|response_item|event_msg)$/;
/** The lines of Codex get the shape of Claude Code's. */
export function parseLines(text: string): any[] {
  const turns = new Set<string>();
  let previous: { key: string; legacy: boolean; start: number } | undefined;
  const out: any[] = [];
  for (const l of text.split("\n")) {
    if (!l) continue;
    try {
      const line = JSON.parse(l);
      if (!line?.payload || !OF_CODEX.test(line.type)) { previous = undefined; out.push(line); continue; }
      const messages = linesOf(line);
      if (!messages.length) continue;
      // In mixed rollouts a legacy event and an item can describe the same step. Prefer the item with its turn and id.
      const legacy = line.payload.type !== "item_completed", first = messages[0], content = first.message?.content;
      const textPart = typeof content === "string" ? content : content?.[0]?.text;
      const key = content?.[0]?.type === "tool_use" ? "tool:" + content[0].id : textPart ? first.type + ":" + textPart : "";
      if (key && previous && previous.key === key && previous.legacy !== legacy) {
        if (legacy) { previous = undefined; continue; }
        out.length = previous.start;
      }
      previous = { key, legacy, start: out.length };
      for (const m of messages) if (m.type === "user" && m.uuid && m.codexTurn) {
        if (turns.has(m.codexTurn)) m.mid = true;
        turns.add(m.codexTurn);
      }
      out.push(...messages);
    } catch { /* a partial or unreadable line */ }
  }
  return out;
}

const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;

export async function findTranscript(profile: Profile, sessionId: string): Promise<string | null> {
  if (!ID.test(sessionId)) return null;
  if (isCodex(profile)) return codexPath(dirOf(profile), sessionId);
  const root = join(dirOf(profile), "projects");
  for (const dir of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue; // a linked folder belongs to another profile
    const path = join(root, dir.name, `${sessionId}.jsonl`);
    if (await stat(path).then((s) => s.isFile(), () => false)) return path;
  }
  return null;
}

/** Whole lines in [from, end of file). `next` stops at the last newline, so a half-written line is re-read. */
export async function readFrom(path: string, from: number): Promise<{ text: string; next: number }> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    if (size <= from) return { text: "", next: size < from ? 0 : from };
    const buffer = Buffer.alloc(size - from);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, from);
    const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
    return { text: buffer.toString("utf8", 0, end), next: from + end };
  } finally {
    await file.close();
  }
}

/** The end of the history. Files reach 46 MB, so it reads 3 MB and grows only when that shows too little. */
export async function readTail(path: string, wanted = 40): Promise<{ items: Item[]; next: number; lines: any[] }> {
  const { size } = await stat(path);
  for (let span = 3_000_000; ; span *= 3) {
    const from = Math.max(0, size - span);
    const { text, next } = await readFrom(path, from);
    const lines = parseLines(from ? text.slice(text.indexOf("\n") + 1) : text);
    const items = lines.flatMap(toItems);
    if (items.length >= wanted || from === 0 || span > 24_000_000) return { items: items.slice(-400), next, lines };
  }
}

/** Codex forks a whole turn. Earlier answers belong to the original file and cannot be forked from the copy. */
export function codexCopy(lines: any[], upTo: string) {
  const turn = lines.find((l) => l?.type === "assistant" && l.uuid === upTo)?.codexTurn;
  if (typeof turn !== "string" || !turn) return;
  const end = lines.findLastIndex((l) => l?.codexTurn === turn);
  const history = lines.slice(0, end + 1).flatMap(toItems).slice(-400);
  for (const item of history) if (item.kind === "text" || item.kind === "user") delete item.uuid;
  return { turn, history };
}

/* ---------- the task list ---------- */
export type Todo = { id: string; title: string; status: "pending" | "in_progress" | "completed" };

/** Claude Code saves one file per task, so this works for every session, also one opened elsewhere. */
export async function readTodos(profile: Profile, sessionId: string): Promise<Todo[]> {
  const dir = join(dirOf(profile), "tasks", sessionId);
  const names = (await readdir(dir).catch(() => [])).filter((n) => /^\d+\.json$/.test(n)).sort((a, b) => parseInt(a) - parseInt(b));
  const todos = await Promise.all(names.map(async (n): Promise<Todo[]> => {
    try {
      const t = JSON.parse(await readFile(join(dir, n), "utf8"));
      return ["pending", "in_progress", "completed"].includes(t.status) ? [{ id: String(t.id), title: String(t.subject), status: t.status }] : [];
    } catch { return []; } // half written; the next read gets it
  }));
  return todos.flat();
}
