import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import { basename, WINDOWS } from "./path.ts";
import type { IPty } from "@lydell/node-pty";
import serialize from "@xterm/addon-serialize";
import headless from "@xterm/headless";
import type { WebSocket } from "ws";
import { endGroup, groupLimit, inGroup } from "./contain.ts";
import { HttpError } from "./http.ts";
import { claudeEnv, type Profile } from "./profile.ts";
import { endTree, powerShell } from "./windows.ts";

/*
 * Your terminals: real shells, in a service of their own. The page only watches them, so a phone that loses its
 * connection, an update of the page and a restart of the sessions end nothing.
 *
 * Each shell has a second screen here, without a picture (xterm.js "headless"). Who connects gets that screen first,
 * and then everything new. It is only in memory: no file and no log has what you type or see.
 */
const MOST = 8, SCROLLBACK = 5_000;
/** Characters that a page got and has not drawn yet. Over the first number the shell waits, under the second one it goes on. */
const HIGH = 500_000, LOW = 100_000;
/** A page that draws nothing for so long must not hold the shell: it is cut off, and gets the whole screen when it is back. */
const STUCK_MS = Number(process.env.DASHBOARD_STUCK_MS ?? 10_000), PING_MS = 20_000, BEAT_MS = 2_000;
/** A command from the page is typed when the shell is ready for it, and that takes the start files of your shell some time. */
const READY_MS = 5_000;

export type Size = { cols: number; rows: number };
export type TerminalInfo = { id: string; session: string; profile: Profile; cwd: string; /** The program that runs in it now. */ name: string; /** Something else than the shell runs. */ busy: boolean; /** On Windows that is not known. */ unsure?: true; made: number };
type Viewer = { behind: number; /** Since when it is too far behind. 0: it is not. */ since: number; alive: boolean };
/** What goes to the page, after the sign "1". A "0" is output. */
export type ToPage =
  | ({ type: "screen"; data: string; limitGb: number } & Size) | ({ type: "size" } & Size)
  | { type: "name"; name: string; busy: boolean } | { type: "untyped" } | { type: "exit"; code: number; /** Not a normal end: it broke right at its start, or something ended it by force. */ odd: boolean };
/** What the page sends, after the sign "1". A "0" is what you type, and "2" the same as bytes (the mouse in old programs). */
export type FromPage = ({ type: "size" } & Size) | { type: "drawn"; n: number } | { type: "colours"; text: string; back: string };

const within = (v: unknown, least: number, most: number, other: number) => (Number.isInteger(v) ? Math.min(most, Math.max(least, v as number)) : other);
export const parseSize = (v: { cols?: unknown; rows?: unknown }): Size => ({ cols: within(v.cols, 2, 500, 80), rows: within(v.rows, 1, 300, 24) });
/** What belongs to this service and not to your shell. */
const NOT_YOURS = /^(DASHBOARD_|SYSTEMD_|LISTEN_|WATCHDOG_|MEMORY_PRESSURE_|npm_|INIT_CWD$|INVOCATION_ID$|JOURNAL_STREAM$|NOTIFY_SOCKET$|MANAGERPID|MAINPID$|NODE_(OPTIONS|CHANNEL_|UNIQUE_ID)|TERM|COLORTERM$|TMUX|STY$|SHLVL$|PWD$|OLDPWD$|_$|NoDefaultCurrentDirectoryInExePath$)/;
export function shellVars(profile: Profile, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const yours = Object.entries(claudeEnv(profile, base)).filter(([k]) => !NOT_YOURS.test(k));
  return { ...Object.fromEntries(yours), TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "hwee" };
}
const shellOf = (): string => { if (WINDOWS) return powerShell(); const { shell } = userInfo(); return shell && !/\/(nologin|false)$/.test(shell) ? shell : "/bin/bash"; };
/** A sign that is no letter could do something in the shell: only a new line and a tab stay. */
export const plain = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").trimEnd();

const terminals = new Map<string, Term>();
let whenEmpty: (() => void) | null = null;

class Term {
  readonly id = randomUUID();
  session: string;
  readonly profile: Profile;
  readonly cwd: string;
  readonly made = Date.now();
  readonly #pty: IPty;
  readonly #shell: string;
  readonly #limitGb = groupLimit();
  readonly #screen: InstanceType<typeof headless.Terminal>;
  readonly #saver = new serialize.SerializeAddon();
  readonly #viewers = new Map<WebSocket, Viewer>();
  readonly #beat: ReturnType<typeof setInterval>;
  #beats = 0;
  /** Output that the second screen has not read yet. */
  #waiting = 0;
  #paused = false;
  #name: { name: string; busy: boolean };
  #looks: ReturnType<typeof setTimeout> | undefined;
  /** Modes that the copy of the screen does not have by itself: if the cursor shows, and how the mouse is told. */
  #modes = new Map<number, boolean>();
  #colours = { text: "", back: "" };
  /** A command that could not be typed. Who comes later must hear it too. */
  #untyped = false;
  #closing = false;

  constructor(spawn: typeof import("@lydell/node-pty").spawn, o: { session: string; profile: Profile; cwd: string } & Size) {
    this.session = o.session; this.profile = o.profile; this.cwd = o.cwd;
    const shell = shellOf(), own = [WINDOWS ? "-NoLogo" : "-l"], [command, args] = this.#limitGb ? inGroup(shell, own, this.#limitGb, this.id, "terminal") : [shell, own];
    this.#shell = basename(shell, ".exe");
    this.#name = { name: this.#shell, busy: false };
    this.#screen = new headless.Terminal({ cols: o.cols, rows: o.rows, scrollback: SCROLLBACK, allowProposedApi: true });
    this.#screen.loadAddon(this.#saver);
    this.#pty = spawn(command, args, { name: "xterm-256color", cwd: o.cwd, env: shellVars(o.profile), cols: o.cols, rows: o.rows });
    this.#answers();
    this.#pty.onData((d) => {
      this.#waiting += d.length;
      this.#flow();
      this.#screen.write(d, () => { this.#waiting -= d.length; for (const [ws, v] of this.#viewers) { ws.send(`0${d}`); v.behind += d.length; } this.#flow(); });
      this.#looks ??= setTimeout(() => this.#look(), 400);
    });
    this.#pty.onExit(({ exitCode, signal }) => {
      const code = signal ? 128 + signal : exitCode, odd = !(WINDOWS && this.#closing) && (code === 137 || (code !== 0 && code !== 129 && Date.now() - this.made < 3_000));
      terminals.delete(this.id);
      if (this.#limitGb) endGroup(this.id, "terminal");
      clearInterval(this.#beat); clearTimeout(this.#looks);
      this.#screen.write("", () => { this.#tell({ type: "exit", code, odd }); for (const ws of this.#viewers.keys()) ws.close(1000); this.#viewers.clear(); });
      if (!terminals.size) whenEmpty?.();
    });
    this.#beat = setInterval(() => this.#check(), BEAT_MS);
    terminals.set(this.id, this);
  }

  /** The second screen answers what a program asks the terminal ("where is the cursor?"), once. The pages do not, or each open page would answer too. */
  #answers(): void {
    const { parser } = this.#screen, write = (d: string) => this.#pty.write(d);
    this.#screen.onData(write);
    for (const on of [true, false]) parser.registerCsiHandler({ prefix: "?", final: on ? "h" : "l" }, (all) => { for (const n of all.flat()) if (n === 25 || n === 1005 || n === 1006 || n === 1015 || n === 1016) this.#modes.set(n, on); return false; });
    // A program that asks for the colours chooses its own light or dark ones by the answer.
    for (const [n, k] of [[10, "text"], [11, "back"]] as const) parser.registerOscHandler(n, (d) => { if (d === "?" && this.#colours[k]) write(`\x1b]${n};${this.#colours[k]}\x1b\\`); return d === "?"; });
  }
  #tell(m: ToPage): void { for (const ws of this.#viewers.keys()) ws.send(`1${JSON.stringify(m)}`); }
  /** Backpressure: the shell writes no faster than the slowest page draws. */
  #flow(): void {
    const most = Math.max(this.#waiting, ...[...this.#viewers.values()].map((v) => v.behind));
    for (const v of this.#viewers.values()) v.since = v.behind > HIGH ? v.since || Date.now() : 0;
    if (!this.#paused && most > HIGH) { this.#paused = true; this.#pty.pause(); } else if (this.#paused && most < LOW) { this.#paused = false; this.#pty.resume(); }
  }
  #check(): void {
    const ping = ++this.#beats % (PING_MS / BEAT_MS) === 0;
    for (const [ws, v] of this.#viewers) {
      if (v.since && Date.now() - v.since > STUCK_MS) { this.#leave(ws); ws.close(4000, "too slow"); setTimeout(() => ws.terminate(), 2_000).unref(); }
      else if (ping && v.alive) { v.alive = false; ws.ping(); }
      else if (ping) { this.#leave(ws); ws.terminate(); }
    }
    this.#look();
  }
  #leave(ws: WebSocket): void { if (this.#viewers.delete(ws)) this.#flow(); }
  /** Which program runs in it now. */
  #look(): void {
    clearTimeout(this.#looks); this.#looks = undefined;
    if (WINDOWS) return; // the library gives no name there
    const name = basename(this.#pty.process || this.#shell).replace(/^-/, "").split(" ")[0].slice(0, 40) || this.#shell;
    if (name === this.#name.name || name === "systemd-run" || name === "choom") return;
    this.#name = { name, busy: name !== this.#shell };
    this.#tell({ type: "name", ...this.#name });
  }

  get info(): TerminalInfo { this.#look(); return { id: this.id, session: this.session, profile: this.profile, cwd: this.cwd, ...this.#name, ...(WINDOWS ? { unsure: true as const } : {}), made: this.made }; }
  /** The page that you used last sets the size for all of them. */
  #resize({ cols, rows }: Size): void {
    if (cols === this.#screen.cols && rows === this.#screen.rows) return;
    this.#screen.resize(cols, rows);
    this.#pty.resize(cols, rows);
    this.#tell({ type: "size", cols, rows });
  }
  attach(ws: WebSocket, size: Size | null): void {
    if (size) this.#resize(size);
    ws.on("error", () => ws.terminate());
    ws.on("close", () => this.#leave(ws));
    ws.on("pong", () => { const v = this.#viewers.get(ws); if (v) v.alive = true; });
    ws.on("message", (data) => { try { this.#hear(ws, String(data)); } catch { ws.close(1008); } });
    // Everything that came before is on the second screen then, and nothing that comes later is lost or shown twice.
    this.#screen.write("", () => {
      if (ws.readyState !== ws.OPEN) return;
      const modes = [...this.#modes].map(([n, on]) => `\x1b[?${n}${on ? "h" : "l"}`).join(""), { cols, rows } = this.#screen;
      const send = (m: ToPage) => ws.send(`1${JSON.stringify(m)}`);
      send({ type: "screen", data: this.#saver.serialize({ scrollback: SCROLLBACK }) + modes, limitGb: this.#limitGb, cols, rows });
      send({ type: "name", ...this.#name });
      if (this.#untyped) { this.#untyped = false; send({ type: "untyped" }); }
      this.#viewers.set(ws, { behind: 0, since: 0, alive: true });
    });
  }
  #hear(ws: WebSocket, text: string): void {
    const kind = text[0], rest = text.slice(1);
    if (kind === "0") return void this.#pty.write(rest);
    if (kind === "2") return void this.#pty.write(Buffer.from(rest, "latin1"));
    const m = JSON.parse(rest) as FromPage, v = this.#viewers.get(ws);
    if (m.type === "size") this.#resize(parseSize(m));
    else if (m.type === "drawn" && v && Number.isInteger(m.n) && m.n > 0) { v.behind = Math.max(0, v.behind - m.n); this.#flow(); }
    else if (m.type === "colours") for (const k of ["text", "back"] as const) if (/^rgb:[0-9a-f]{2,4}(\/[0-9a-f]{2,4}){2}$/.test(m[k])) this.#colours[k] = m[k];
  }
  /** Puts a command on the line and does not press Enter: you do. As a paste, so no line of it runs by itself. A shell that knows no paste gets one line only. */
  async type(command: string): Promise<void> {
    const text = plain(command), until = Date.now() + (WINDOWS ? 1_500 : READY_MS), /* PowerShell of Windows knows no paste, and keeps what comes early */ open = () => terminals.has(this.id);
    if (!text) return;
    while (!this.#screen.modes.bracketedPasteMode && Date.now() < until && open()) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 100));
    if (!open()) return;
    if (this.#screen.modes.bracketedPasteMode) this.#pty.write(`\x1b[200~${text}\x1b[201~`);
    else if (!text.includes("\n")) this.#pty.write(text.replaceAll("\t", " "));
    else { this.#untyped = !this.#viewers.size; this.#tell({ type: "untyped" }); }
  }
  /** As when you close the window of a terminal. What does not listen is ended by force. */
  close(): void {
    this.#closing = true;
    try { this.#pty.kill(WINDOWS ? undefined : "SIGHUP"); } catch { /* it is gone */ }
    setTimeout(() => { if (terminals.has(this.id)) try { if (WINDOWS) endTree(this.#pty.pid); else process.kill(-this.#pty.pid, "SIGKILL"); } catch { /* it is gone */ } }, 3_000).unref();
  }
}

export const listTerminals = (): TerminalInfo[] => [...terminals.values()].map((t) => t.info);
export const findTerminal = (id: string) => terminals.get(id);
export async function openTerminal(o: { session: string; profile: Profile; cwd: string; text?: string } & Size): Promise<TerminalInfo> {
  // Only now: on a computer that it does not know, everything else must still work.
  const pty = await import("@lydell/node-pty").catch((e: Error) => { console.error(e); throw new HttpError(501, "Terminals do not work on this kind of computer."); });
  if (terminals.size >= MOST) throw new HttpError(409, `${MOST} terminals are open already, in all sessions together. Close one first.`);
  const term = new Term(pty.spawn, o);
  if (o.text) void term.type(o.text);
  return term.info;
}
/** /clear gave the session a new id. */
export function moveTerminals(from: string, to: string): void { for (const t of terminals.values()) if (t.session === from) t.session = to; }
export function closeAll(): void { for (const t of terminals.values()) t.close(); }
/** Calls it as soon as no terminal is open. */
export function onceEmpty(fn: () => void): void { whenEmpty = fn; if (!terminals.size) fn(); }
