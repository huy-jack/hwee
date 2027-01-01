import { fileURLToPath } from "node:url";

/*
 * Codex says and saves what happens as finished items. Here they get the shape of Claude Code's messages, so the list, the
 * conversation, the search and the page need no second way to read. Codex writes the same item in two ways: the app
 * server says "commandExecution" and "exitCode", the saved conversation has "CommandExecution" and "exit_code".
 */

const pathOf = (path: unknown): string => { const p = String(path ?? ""); try { return p.startsWith("file://") ? fileURLToPath(p) : p; } catch { return p; } };

/** A saved file can hold anything, and one odd line must not take the whole list away. */
const str = (v: unknown): string => (typeof v === "string" ? v : "");

const SHELL = /^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?bin\/(?:ba|z)?sh$/;
/**
 * The command itself: Codex names the shell too, `/bin/zsh -lc 'npm test'`. When the rest is not exactly one word of the shell,
 * all of it is shown as it came: what you allow must be what runs.
 */
export function plainCommand(command: unknown): string {
  if (Array.isArray(command)) {
    if (command.length === 3 && SHELL.test(command[0]) && /^-l?c$/.test(command[1])) return String(command[2]);
    return command.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : JSON.stringify(w))).join(" ");
  }
  const all = String(command ?? ""), [, shell = "", word = ""] = all.match(/^(\S+) -l?c ([\s\S]+)$/) ?? [], part = /'([^']*)'|"((?:[^"\\$`]|\\[^\n])*)"|\\([^\n])|([\w@%+:,./-]+)/y;
  if (!word || !SHELL.test(shell)) return all;
  let out = "";
  while (part.lastIndex < word.length) {
    const m = part.exec(word);
    if (!m) return all;
    out += m[1] ?? m[2]?.replace(/\\([$`"\\])/g, "$1") ?? m[3] ?? m[4];
  }
  return out;
}

type Change = { path: string; kind: string; to: string; text: string };
const changesOf = (item: any): Change[] => (Array.isArray(item.changes)
  ? item.changes.map((c: any) => ({ path: c.path, kind: c.kind?.type, to: c.kind?.move_path ?? "", text: str(c.diff) }))
  : Object.entries<any>(item.changes ?? {}).map(([path, c]) => ({ path, kind: c.type, to: c.move_path ?? "", text: str(c.unified_diff ?? c.content) })));
const signed = (sign: string, text: string) => text.replace(/\n$/, "").split("\n").map((l) => sign + l).join("\n");
/** One "-", "+" or " " before each line, as toolDiff gives it. A name goes before each file when there are more. */
function editOf(item: any): { file_path: string; diff: string } {
  const all = changesOf(item);
  return {
    file_path: all.map((c) => (c.to ? `${c.path} → ${c.to}` : c.path)).join(", "),
    diff: all.map((c) => `${all.length > 1 ? ` ${c.path}\n` : ""}${c.kind === "add" ? signed("+", c.text) : c.kind === "delete" ? signed("-", c.text) : c.text.replace(/^@@.*\n/, "").replace(/^@@.*$/gm, " …").replace(/\n$/, "")}`).join("\n"),
  };
}

/** A tool call in the words of Claude Code. Null: this item is none, or not known here. */
export function stepOf(item: any): { id: string; name: string; input: Record<string, unknown>; output: string; failed: boolean } | null {
  const failed = item.status === "failed" || item.status === "declined", step = (name: string, input: Record<string, unknown>, output = "") => ({ id: String(item.id), name, input, output, failed });
  switch (kindOf(item)) {
    case "commandExecution": {
      const code = item.exitCode ?? item.exit_code, refused = item.status === "declined" ? "It did not run." : code ? `Exit code ${code}` : "";
      return step("Bash", { command: plainCommand(item.command) }, [refused, str(item.aggregatedOutput ?? item.aggregated_output)].filter(Boolean).join("\n"));
    }
    case "fileChange": return step("Edit", editOf(item), failed ? str(item.stderr) || "Nothing changed." : "");
    case "collabAgentToolCall": {
      const states = item.agentsStates ?? item.agents_states ?? {};
      const result = Object.entries<any>(states).map(([id, state]) => [id, state?.status, str(state?.message)].filter(Boolean).join(" · ")).join("\n");
      return step("Subagent", { action: item.tool, prompt: str(item.prompt), agents: item.receiverThreadIds ?? item.receiver_thread_ids ?? [] }, result);
    }
    case "subAgentActivity": return step("Subagent", { agent: item.agentPath ?? item.agent_path, model: item.model }, str(item.kind));
    case "mcpToolCall": return step(`mcp__${item.server}__${item.tool}`, item.arguments ?? {}, str(item.error?.message) || (item.result?.content ?? []).map((c: any) => c?.text ?? `[${c?.type}]`).join("\n"));
    case "webSearch": return step("WebSearch", { query: item.query });
    case "extension": return item.kind === "web.search" ? step("WebSearch", { query: item.query }) : null;
    case "imageView": return step("Read", { file_path: pathOf(item.path) });
    default: return null;
  }
}
export const kindOf = (item: any): string => { const t = String(item?.type ?? ""); return t.charAt(0).toLowerCase() + t.slice(1); };

const picture = (url: unknown) => { const m = String(url ?? "").match(/^data:(image\/\w+);base64,(.+)$/s); return m ? { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } } : { type: "image" }; };
const partOf = (c: any) => (kindOf(c) === "text" ? { type: "text", text: str(c.text) } : picture(c.url ?? c.image_url));
export const callOf = (s: { id: string; name: string; input: object }) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: s.id, name: s.name, input: s.input }] } });
export const resultOf = (s: { id: string; output: string; failed: boolean }) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: s.id, content: s.output, is_error: s.failed }] } });
/** The ids are in the saved line as they are here: src/earlier.ts looks for them there. */
export function messagesOf(item: any): any[] {
  switch (kindOf(item)) {
    case "userMessage": return [{ type: "user", uuid: item.clientId ?? item.client_id ?? item.id, message: { content: (item.content ?? []).map(partOf) } }];
    case "agentMessage": case "plan": return [{ type: "assistant", uuid: item.id, message: { content: [{ type: "text", text: str(item.text) || (item.content ?? []).map((c: any) => str(c?.text)).join("") }] } }];
    case "contextCompaction": return [{ type: "system", subtype: "compact_boundary" }];
    default: { const s = stepOf(item); return s ? [callOf(s), resultOf(s)] : []; }
  }
}

/** One line of a saved conversation of Codex. It has every answer twice, for the model and as an item: the items count. */
export function linesOf(line: any): any[] {
  const p = line.payload, { timestamp } = line;
  switch (line.type) {
    case "session_meta": return [{ type: "codex", cwd: p.cwd, timestamp }, ...(p.history_base ? [{ type: "codex", note: "This conversation goes on from a copy. What came before is in the first one." }] : [])];
    case "turn_context": return [{ type: "codex", cwd: p.cwd, timestamp }];
    case "compacted": return messagesOf({ type: "contextCompaction" });
    // A command you ran with "!" in Hwee: Codex got it for the model only.
    case "response_item": { const text = p.type === "message" && p.role === "user" ? p.content?.[0]?.text : undefined; return typeof text === "string" && text.startsWith("<bash-input>") ? [{ type: "user", timestamp, message: { content: text } }] : []; }
    case "event_msg":
      // Legacy rollouts keep the human text in events. Raw response_item messages can be developer instructions.
      if (p.type === "user_message" && str(p.message)) return [{ type: "user", timestamp, message: { content: p.message } }];
      if (p.type === "agent_message" && str(p.message)) return [{ type: "assistant", timestamp, message: { content: [{ type: "text", text: p.message }] } }];
      if (p.type === "exec_command_end") return messagesOf({ ...p, id: p.call_id, type: "commandExecution" }).map((m) => ({ ...m, timestamp }));
      if (p.type === "patch_apply_end") return messagesOf({ ...p, id: p.call_id, type: "fileChange" }).map((m) => ({ ...m, timestamp }));
      if (p.type === "item_completed") return messagesOf(p.item).map((m) => ({ ...m, timestamp, codexTurn: p.turn_id }));
      if (p.type === "task_complete" && str(p.error?.message)) return [{ type: "codex", note: p.error.message, timestamp, codexTurn: p.turn_id }];
      return p.type === "turn_aborted" ? [{ type: "codex", note: "Stopped.", codexTurn: p.turn_id }] : [];
    default: return [];
  }
}
