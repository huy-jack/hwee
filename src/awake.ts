import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { OS } from "./paths.ts";
import { WINDOWS } from "./path.ts";
import { IN_WSL } from "./tailscale.ts";
import { POWERSHELL } from "./windows.ts";

/*
 * Keeps this computer awake while you want that. A small helper program asks the system not to sleep, and the system forgets that when the helper ends.
 * So nothing in the power settings changes, and after a crash or an update nothing stays behind: the helper ends when its input closes, or when the process of Hwee is gone.
 * Every 30 seconds Hwee compares what you want with what is true. The page says what is true, never only what you chose.
 * It stops only the sleep that comes by itself. Who closes the lid or chooses Sleep still gets it.
 */
export type Awake = { /** "battery": the computer runs on its battery, so it may sleep. */ state: "off" | "starting" | "on" | "battery" | "failed"; /** What went wrong, for a person. */ why: string;
  /** In WSL the computer is a Windows too, and WSL itself can end. */ system: "mac" | "linux" | "windows"; /** Linux gave only the smaller right: a desktop can have a timer of its own that does not listen to it. */ partly: boolean };
export type Helper = { command: string; args: string[]; /** It says "held" and "battery" itself. Else it counts from its start. */ tells: boolean };
/** How the helper says what it has. */
type Word = "held" | "battery";

export const SYSTEM: Awake["system"] = OS === "darwin" ? "mac" : IN_WSL || WINDOWS ? "windows" : "linux";
/** With the thread of PowerShell: Windows forgets the request when that ends. 0 in the power status is "on battery". A closed input ends the wait, so the helper never outlives Hwee. */
const SCRIPT = `$ErrorActionPreference='Stop'
$w=Add-Type -Name P -Namespace Hwee -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f); [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(byte[] s);'
$in=[Console]::OpenStandardInput(); $end=$in.ReadAsync((New-Object byte[] 1),0,1); $s=New-Object byte[] 12; $was=''
do {
  $now=if($w::GetSystemPowerStatus($s) -and $s[0] -eq 0){'battery'}else{'held'}
  if($now -ne $was){
    $flags=if($now -eq 'held'){[uint32]2147483649}else{[uint32]2147483648}
    if($w::SetThreadExecutionState($flags) -eq 0){exit 4}
    [Console]::Out.WriteLine($now); [Console]::Out.Flush(); $was=$now
  }
} while(-not $end.Wait(5000))`;
const ITS_SHELL = WINDOWS ? POWERSHELL : "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"; // the second one from inside WSL
/** "idle" is the timer of Linux itself. A desktop with its own timer asks Linux for "sleep", so that is the one which stops it. Without a desktop, Linux can refuse "sleep". */
const linux = (what: string): Helper => ({ command: "systemd-inhibit", args: [`--what=${what}`, "--mode=block", "--who=Hwee", "--why=Keep this computer awake is on, in the settings of Hwee", "sh", "-c", "echo held; exec cat"], tells: true });
/** The best one first. */
export function helpersOf(system: Awake["system"], pid = process.pid): Helper[] {
  if (system === "mac") return [{ command: "/usr/bin/caffeinate", args: ["-s", "-w", String(pid)], tells: false }]; // -s counts only on mains power
  if (system === "windows") return [{ command: ITS_SHELL, args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], tells: true }];
  return [linux("idle:sleep"), linux("idle")];
}

/** What `pmset -g batt` says. A Mac without a battery says "AC Power" too. */
export const isMacOnBattery = (text: string): boolean => /drawing from 'Battery Power'/.test(text);
type Supply = { type: string; online: string; status: string; scope: string };
/** As systemd judges it: with a plug that gives power it is not on battery. A battery of a mouse or a phone does not count. */
export function isOnBattery(all: Supply[]): boolean {
  const own = all.filter((s) => s.scope !== "Device"), plugs = own.filter((s) => s.type === "Mains" || s.type === "USB" || s.type === "Wireless"), batteries = own.filter((s) => s.type === "Battery");
  return batteries.some((s) => s.status === "Discharging") && !plugs.some((s) => s.online !== "0");
}
const SUPPLIES = "/sys/class/power_supply";
function supplies(): Supply[] {
  const read = (path: string) => { try { return readFileSync(path, "utf8").trim(); } catch { return ""; } };
  try { return readdirSync(SUPPLIES).map((n) => { const at = (f: string) => read(`${SUPPLIES}/${n}/${f}`); return { type: at("type"), online: at("online") || "0", status: at("status"), scope: at("scope") }; }); } catch { return []; }
}
/** When nobody can say it, the computer counts as plugged in. In WSL the helper asks Windows. */
async function onBattery(system: Awake["system"]): Promise<boolean> {
  if (system === "windows") return false;
  if (system === "linux") return isOnBattery(supplies());
  return promisify(execFile)("/usr/bin/pmset", ["-g", "batt"], { timeout: 5_000 }).then((r) => isMacOnBattery(r.stdout), () => false);
}

const NAMES = { mac: "macOS", linux: "Linux", windows: "Windows" };
type Options = { system: Awake["system"]; helpers: Helper[]; battery: () => Promise<boolean>; /** How long a helper may take to say something. Windows needs a few seconds after its own start. */ patience?: number };
export class Keeper {
  readonly #o: Required<Options>;
  #wanted = false;
  #state: Awake["state"] = "off";
  #why = "";
  #child: ChildProcess | null = null;
  /** Which helper is tried. A refusal goes on to the next one. */
  #at = 0;
  #fails = 0;
  #again = 0;
  /** Who waits until it is known. */
  #waiting: (() => void)[] = [];
  /** Changes that came while one still ran. */
  #turn: Promise<void> = Promise.resolve();
  constructor(o: Options) { this.#o = { ...o, patience: o.patience ?? 20_000 }; }

  now(): Awake { return { state: this.#state, why: this.#why, system: this.#o.system, partly: this.#state === "on" && this.#at > 0 }; }
  /** What you want. It answers when that is so, or when it is clear why not, or after `wait` at the latest. */
  async set(on: boolean, wait = 6_000): Promise<Awake> {
    if (on !== this.#wanted) { this.#wanted = on; this.#fails = this.#again = this.#at = 0; if (on) this.#is("starting"); }
    await this.look();
    if (this.#state === "starting") await new Promise<void>((done) => { const t = setTimeout(done, wait); this.#waiting.push(() => { clearTimeout(t); done(); }); });
    return this.now();
  }
  /** Repairs the difference between what you want and what is. */
  look(): Promise<void> { return (this.#turn = this.#turn.then(() => this.#look()).catch((e: Error) => {
    // The computer has no room for one more program, for example. The next look tries again.
    console.error(`Keep awake: ${e.message}`); this.#end(); this.#is("failed", "Hwee could not start it.");
  })); }
  async #look(): Promise<void> {
    const battery = this.#wanted && await this.#o.battery();
    if (!this.#wanted) { this.#end(); return this.#is("off"); }
    if (battery) { this.#end(); return this.#is("battery"); }
    if (this.#child || Date.now() < this.#again) return;
    this.#start();
  }
  #start(): void {
    const { command, args, tells } = this.#o.helpers[this.#at], child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.#child = child; if (this.#state !== "failed") this.#is("starting");
    let held = false, text = "", trouble = "", told = false;
    const mine = () => this.#child === child, late = tells ? setTimeout(() => this.#fail(child, `${NAMES[this.#o.system]} did not answer.`), this.#o.patience) : undefined;
    const say = (word: Word) => { if (!mine()) return; clearTimeout(late); held = true; this.#fails = 0; this.#is(word === "held" ? "on" : "battery"); };
    child.stdin!.on("error", () => {}); // it ended first
    child.stdout!.on("data", (d) => { text += d; const lines = text.split(/\r?\n/); text = lines.pop()!.slice(-1_000); for (const l of lines) if (l === "held" || l === "battery") say(l); });
    child.stderr!.on("data", (d) => { trouble = (trouble + d).slice(0, 2_000); });
    if (!tells) child.once("spawn", () => setTimeout(() => { if (!told) say("held"); }, 300));
    const ended = (why: string) => {
      if (told) return; told = true; clearTimeout(late);
      if (!mine()) return;
      if (trouble) console.error(`Keep awake: ${trouble.trim().split("\n")[0]}`);
      // A refusal comes at once. The next helper asks for less.
      if (!held && this.#at < this.#o.helpers.length - 1) { this.#child = null; this.#at++; return this.#start(); }
      this.#fail(child, why);
    };
    child.once("error", (e: NodeJS.ErrnoException) => ended(e.code === "ENOENT" ? `${command.split("/").at(-1)} is not on this computer.` : "Its helper program does not start."));
    child.once("exit", () => ended(held ? "Its helper program stopped." : `${NAMES[this.#o.system]} refused it.`));
  }
  /** Tries again later: after 1 minute, then 2, and at most 10. */
  #fail(child: ChildProcess, why: string): void {
    if (this.#child !== child) return;
    this.#end(); this.#fails++; this.#at = 0; this.#again = Date.now() + Math.min(10, this.#fails) * 60_000 - 5_000;
    this.#is("failed", why);
  }
  /** Ends the helper: its input closes, and one that does not listen to that is stopped. */
  #end(): void {
    const child = this.#child; this.#child = null;
    if (!child) return;
    child.stdin?.end();
    const hard = setTimeout(() => child.kill("SIGKILL"), 3_000); hard.unref(); child.once("exit", () => clearTimeout(hard));
    if (this.#o.system === "mac") child.kill(); // caffeinate reads no input
  }
  #is(state: Awake["state"], why = ""): void { this.#state = state; this.#why = why; if (state !== "starting") for (const go of this.#waiting.splice(0)) go(); }
  /** Hwee stops. */
  stop(): void { this.#wanted = false; this.#end(); this.#is("off"); }
}

/** DASHBOARD_AWAKE is for the tests: a program in the place of the helper, so no test keeps a real computer awake. */
const TEST = process.env.DASHBOARD_AWAKE, keeper = new Keeper({ system: SYSTEM, helpers: TEST ? [{ command: TEST, args: ["awake"], tells: true }] : helpersOf(SYSTEM), battery: () => (TEST ? Promise.resolve(false) : onBattery(SYSTEM)) });
export const awakeNow = (): Awake => keeper.now();
export const keepAwake = (on: boolean): Promise<Awake> => keeper.set(on);
export const stopAwake = (): void => keeper.stop();
/** Starts with what you chose before, and looks after it from then on. */
export function beginAwake(on: boolean): void {
  void keeper.set(on).then((a) => { if (a.state === "failed") console.error(`Keep awake: ${a.why}`); });
  setInterval(() => void keeper.look(), 30_000);
}
