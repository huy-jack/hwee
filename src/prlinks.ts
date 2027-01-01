import { plainCommand } from "./codex-lines.ts";
import { reader } from "./lines.ts";

/* The address of a pull request, on GitHub or on Bitbucket, and how Hwee finds them in a conversation. */
export type Platform = "github" | "bitbucket";
export type PrLink = { on: Platform; repo: string; number: number };
/** A branch that a session sent to Bitbucket. Its pull request can come later, and then only Bitbucket knows the number. */
export type Pushed = { repo: string; branch: string };
const PART = String.raw`\w[\w.-]*`, FORMS: [Platform, RegExp][] = [["github", new RegExp(`^https://github\\.com/(${PART}/${PART})/pull/(\\d{1,9})$`)], ["bitbucket", new RegExp(`^https://bitbucket\\.org/(${PART}/${PART})/pull-requests/(\\d{1,9})(?:[/?#].*)?$`)]];

/** A pull request from its address, so its repository is known too. */
export function prLink(url: unknown): PrLink | null {
  for (const [on, form] of FORMS) { const m = typeof url === "string" ? url.match(form) : null; if (m) return { on, repo: on === "bitbucket" ? m[1].toLowerCase() : m[1], number: Number(m[2]) }; }
  return null;
}
export const addressOf = ({ on, repo, number }: PrLink): string => (on === "github" ? `https://github.com/${repo}/pull/${number}` : `https://bitbucket.org/${repo}/pull-requests/${number}`);
/** The same number in two repositories is two pull requests. */
export const nameOf = ({ on, repo, number }: PrLink): string => `${on}:${repo}#${number}`;
export const unique = (links: PrLink[]): PrLink[] => [...new Map(links.map((l) => [nameOf(l), l])).values()];

/*
 * Claude Code writes down the pull requests of GitHub, and not those of Bitbucket. Conversations are full of addresses that others wrote: in a ticket, in a chat, in a file.
 * So an address counts only in the answer to a command of this session that works with pull requests.
 */
type Book = { next: number; /** Commands that wait for their answer. "push": all of its addresses count. "one": it can also be a list, so it counts only when it names one. */ calls: Map<string, "push" | "one">; links: Map<string, PrLink>; pushed: Map<string, Pushed> };
export type Found = { links: PrLink[]; pushed: Pushed[] };
const BASH = Buffer.from('"name":"Bash"'), POWER = Buffer.from('"name":"PowerShell"'), TOOL = Buffer.from("BitbucketRepoPullRequest"), ANSWER = Buffer.from('"tool_result"'), HOST = Buffer.from("bitbucket.org/"), SAVED = Buffer.from('"type":"pr-link"'), CALL = Buffer.from('"tool_use"');
const ADDRESS = new RegExp(`https://bitbucket\\.org/(${PART}/${PART})/pull-requests/(?:(\\d{1,9})(?!\\w)|new\\?([^\\s"'<>\\\\]+))`, "gi");

/** What the output of a command says. */
export function addressesIn(text: string): Found {
  const links: PrLink[] = [], pushed: Pushed[] = [];
  for (const [, name, number, rest] of text.matchAll(ADDRESS)) {
    const repo = name.toLowerCase(), branch = rest ? new URLSearchParams(rest).get("source") ?? "" : "";
    if (number) links.push({ on: "bitbucket", repo, number: Number(number) });
    else if (branch && branch.length < 250 && !/[\s"\\]/.test(branch)) pushed.push({ repo, branch }); // it goes into a question to Bitbucket, between quotes
  }
  return { links: unique(links), pushed };
}
/** A program or a script that makes a pull request: "create-pr.sh", "bkt pr create". */
const MAKES = /(?:^|[^a-z])(?:create|open|make|new)[-_ ]?(?:pr|pull[-_ ]?request)(?![a-z])|(?:^|[^a-z])(?:pr|pull[-_ ]?request)[-_ ]?create(?![a-z])/i;
function kindOf(name: string, input: any): "push" | "one" | null {
  const command = name === "Bash" || name === "PowerShell" ? String(input?.command ?? "") : "";
  if (/\bgit\b[^\n;&|]*\bpush\b/.test(command)) return "push";
  return command.includes("api.bitbucket.org") || MAKES.test(command) || (name.startsWith("mcp__") && /BitbucketRepoPullRequest/.test(`${name} ${input?.name ?? ""}`)) ? "one" : null;
}
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => String(b?.text ?? "")).join("\n") : "");
/** The latest goes last. */
const put = <T>(map: Map<string, T>, key: string, value: T) => { map.delete(key); map.set(key, value); };
/** Look only at completed commands, never at a URL pasted into a conversation. */
export function codexCommand(line: string) {
  if (!line.includes('"CommandExecution"') && !line.includes('"exec_command_end"')) return;
  let parsed: any;
  try { parsed = JSON.parse(line); } catch { return; }
  if (parsed?.type !== "event_msg") return;
  const p = parsed.payload, item = p?.type === "exec_command_end" ? p : p?.type === "item_completed" && p.item?.type === "CommandExecution" ? p.item : null;
  if (!item || (item.status && item.status !== "completed" && item.status !== "success") || (item.exit_code != null && item.exit_code !== 0)) return;
  const command = plainCommand(item.command), output = String(item.aggregated_output ?? item.stdout ?? "");
  const at = (p.completed_at_ms || Date.parse(parsed.timestamp)) / 1000, from = p.started_at_ms / 1000 || at - (Number(item.duration_ms) || 0) / 1000;
  const kind = kindOf("Bash", { command }) ?? (/\bgh\s+pr\s+(view|edit|merge|checkout|ready|review)\b/.test(command) ? "one" : null);
  const found = kind ? addressesIn(output) : { links: [], pushed: [] };
  if (kind) for (const match of output.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\b/g)) {
    const link = prLink(match[0]);
    if (link) found.links.push(link);
  }
  const links = unique(found.links);
  return { command, output, at, from, cwd: typeof item.cwd === "string" ? item.cwd : "", links: kind === "one" && links.length !== 1 ? [] : links, pushed: kind === "push" ? found.pushed : [] };
}

const bookOf = reader((): Book => ({ next: 0, calls: new Map(), links: new Map(), pushed: new Map() }), (book, line) => {
  if (line.includes('"CommandExecution"') || line.includes('"exec_command_end"')) {
    const command = codexCommand(line.toString("utf8"));
    if (command) {
      for (const l of command.links) put(book.links, nameOf(l), l);
      for (const p of command.pushed) put(book.pushed, `${p.repo} ${p.branch}`, p);
      return;
    }
  }
  const calls = line.includes(CALL) && (line.includes(BASH) || line.includes(POWER) || line.includes(TOOL)), saved = line.includes(SAVED);
  const answers = book.calls.size > 0 && line.includes(ANSWER) ? [...book.calls.keys()].filter((id) => line.includes(id)) : [];
  if (!calls && !saved && !answers.length) return;
  if (!calls && !saved && !line.includes(HOST)) { for (const id of answers) book.calls.delete(id); return; }
  let parsed: any;
  try { parsed = JSON.parse(line.toString("utf8")); } catch { return; }
  const own = parsed?.type === "pr-link" && prLink(parsed.prUrl);
  if (own) put(book.links, nameOf(own), own);
  for (const b of Array.isArray(parsed?.message?.content) ? parsed.message.content : []) {
    if (b?.type === "tool_use") { const kind = kindOf(String(b.name), b.input); if (kind) book.calls.set(String(b.id), kind); }
    if (b?.type !== "tool_result") continue;
    const kind = book.calls.get(b.tool_use_id);
    if (!kind) continue;
    book.calls.delete(b.tool_use_id);
    const { links, pushed } = addressesIn(textOf(b.content));
    if (kind === "push" || links.length === 1) for (const l of links) put(book.links, nameOf(l), l);
    if (kind === "push") for (const p of pushed) put(book.pushed, `${p.repo} ${p.branch}`, p);
  }
}, 1_000);
/** The pull requests that this session made or worked with, and the branches it sent to Bitbucket. The latest goes first. */
export async function linksIn(path: string): Promise<Found> { const { links, pushed } = await bookOf(path); return { links: [...links.values()].reverse(), pushed: [...pushed.values()].reverse() }; }
