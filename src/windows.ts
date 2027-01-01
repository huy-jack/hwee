import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { delimiter, dirname, isAbsolute, isNetwork, join, slash, WINDOWS } from "./path.ts";

/* What Windows does in its own way: shells, and how a program ends with all that it started. */
const SYSTEM = join(process.env.SystemRoot ?? "C:/Windows", "System32");
/** Each by its full path: a program with the same name somewhere in PATH must not take its place. */
const KILL = join(SYSTEM, "taskkill.exe");
export const POWERSHELL = join(SYSTEM, "WindowsPowerShell/v1.0/powershell.exe");

/** Where PATH says that programs are. Not a folder on another computer, and not one that depends on where Hwee runs. */
export const placesOf = (env: NodeJS.ProcessEnv = process.env): string[] => (env.PATH ?? env.Path ?? "").split(delimiter).filter((d) => isAbsolute(d) && !isNetwork(d)).map(slash);

/**
 * The bash of Git for Windows, found as Claude Code finds it. Never the "bash" in PATH: on most computers that one starts Linux (WSL), with other files and programs.
 * Null: Git for Windows is not there.
 */
export function gitBash(env: NodeJS.ProcessEnv = process.env): string | null {
  const said = env.CLAUDE_CODE_GIT_BASH_PATH, beside = placesOf(env).filter((d) => existsSync(join(d, "git.exe"))).flatMap((d) => [dirname(d), dirname(dirname(d))]);
  const tops = [...beside, ...[env.ProgramFiles, env["ProgramFiles(x86)"]].filter((d) => d !== undefined).map((d) => join(d, "Git")), ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Programs/Git")] : [])];
  return [...(said && isAbsolute(said) && !isNetwork(said) ? [slash(said)] : []), ...tops.map((d) => join(d, "bin/bash.exe"))].find((p) => existsSync(p)) ?? null;
}
/** PowerShell 7 when you have it, else the one that each Windows has. */
export const powerShell = (env: NodeJS.ProcessEnv = process.env): string => [...(env.ProgramFiles ? [join(env.ProgramFiles, "PowerShell/7/pwsh.exe")] : []), ...placesOf(env).map((d) => join(d, "pwsh.exe"))].find((p) => existsSync(p)) ?? POWERSHELL;

/** Node.js cannot start "npm.cmd" without a shell, so it runs the program of npm itself. The one beside this Node.js comes first. */
export function npm(args: string[]): [string, string[]] {
  const at = [dirname(process.execPath), ...placesOf()].map((d) => join(d, "node_modules/npm/bin/npm-cli.js")).find((p) => existsSync(p));
  if (!at) throw new Error("npm was not found.");
  return [process.execPath, [at, ...args]];
}

/** What runs a command of yours on Windows. Empty: this is not Windows. */
export const shellName = (env?: NodeJS.ProcessEnv): "" | "bash" | "powershell" => (!WINDOWS ? "" : gitBash(env) ? "bash" : "powershell");
/** Full, and not by the name alone: the "tar" of Git Bash takes "C:" for another computer. */
export const TAR = WINDOWS ? join(SYSTEM, "tar.exe") : "tar";

/** How a command of yours starts. In bash, `$$` comes first on the error line: Git Bash has process numbers of its own. */
export function shellCommand(command: string, env?: NodeJS.ProcessEnv): { file: string; args: string[]; bash: string | null } {
  const bash = gitBash(env);
  if (bash) return { file: bash, args: ["-c", 'echo $$ >&2; exec bash -c "$0" 2>&1', command], bash };
  // Else PowerShell writes in the old letters of this country, and says 1 for each program that failed.
  return { file: powerShell(env), args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $LASTEXITCODE = 0; ${command}\nif (!$?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }`], bash: null };
}

/**
 * Ends a program and all that it started. Windows knows the children only while their parents live, and Git Bash replaces its programs all the time,
 * so Windows alone would miss most of them. Git Bash itself knows its group: `group` is the number of its first program.
 * `now`: Hwee itself ends right after this, so it waits until that is done.
 */
const GROUP = 'kill=$1; set --; for p in /proc/[0-9]*; do { read -r g < $p/pgid && read -r w < $p/winpid; } 2>/dev/null && [ "$g" = "$0" ] && set -- "$@" //PID "$w"; done; "$kill" //T //F "$@"';
export function endTree(pid: number | undefined, o: { bash?: string | null; group?: string; now?: boolean } = {}): void {
  const does: [string, string[]][] = [...(o.bash && o.group ? [[o.bash, ["-c", GROUP, o.group, KILL]] as [string, string[]]] : []), ...(pid ? [[KILL, ["/T", "/F", "/PID", String(pid)]] as [string, string[]]] : [])];
  if (o.now) { for (const [file, args] of does) spawnSync(file, args, { stdio: "ignore", windowsHide: true, timeout: 5_000 }); return; }
  const next = () => { const one = does.shift(); if (one) spawn(one[0], one[1], { stdio: "ignore", windowsHide: true }).on("error", next).on("close", next); };
  next();
}

/**
 * Calls `end` when this service should stop. Windows has no signal from one program to another: a "kill" there ends it at once, in the middle of its work.
 * So who started it can also send it a message. Ctrl+C and a closed window come as signals, there too.
 */
export function whenTold(end: () => void): void {
  let told = false;
  const once = () => { if (!told) { told = true; end(); } };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, once);
  process.on("message", (m: { stop?: true } | null) => { if (m?.stop) once(); });
}
/** Asks a service to stop, the way that this system has. */
export function tell(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void { if (WINDOWS && child.connected) child.send({ stop: true }, () => {}); else child.kill(signal); }

const LIST = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $from = [DateTime]'1970-01-01'
Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate, WorkingSetSize, CommandLine, Name | ForEach-Object {
  '{0} {1} {2} {3} {4}' -f $_.ProcessId, $_.ParentProcessId, [long]($_.CreationDate.ToUniversalTime() - $from).TotalMilliseconds, [long]($_.WorkingSetSize / 1024), ("$(if ($_.CommandLine) { $_.CommandLine } else { $_.Name })" -replace '\\s+', ' ')
}`;
const run = promisify(execFile);
/** One line for each program: number, parent, start in milliseconds, memory in KB, command. It takes half a second. */
export const listPrograms = async (): Promise<string> => (await run(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", LIST], { timeout: 20_000, maxBuffer: 32_000_000, windowsHide: true })).stdout;
