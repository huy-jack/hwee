import { execFile, spawn, spawnSync } from "node:child_process";
import { accessSync, constants, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { arch, userInfo } from "node:os";
import { basename, dirname, join, replaceSync, resolve } from "./src/path.ts";
import { createInterface } from "node:readline/promises";
import { parseArgs, promisify } from "node:util";
import { hashPassword, writeSecret } from "./src/login.ts";
import { psNow } from "./src/holder.ts";
import { BUILD, withNode } from "./src/part.ts";
import { funnelOf } from "./src/gate.ts";
import { gb, measureHere } from "./src/health.ts";
import { DIR, EXT, HOME, LINUX, OS, RUN } from "./src/paths.ts";
import { noSherpa, SHERPA_ARGS } from "./src/sherpa.ts";
import { clearWork, foundRelease, HOMEDIR, isAlive, lastJob, prepare, renewCommand, runNew, saveJob, STOPS_SESSIONS, UPDATE_UNIT, usedBy, wasBad, WENT_BACK, type Job, type Live } from "./src/job.ts";
import { FILE, foundDirs, NORMAL_DIR, profileIds, profiles } from "./src/profile.ts";
import { setUpPhone } from "./src/phone.ts";
import { checkProfile, loginCommand, saveProfile } from "./src/profiles.ts";
import { isHigher, publicUpdates, urlOf as releaseUrl } from "./src/release.ts";
import { claudeBin } from "./src/sessions.ts";
import { settings } from "./src/settings.ts";
import { LINK, socketAt } from "./src/socket.ts";
import { gitBash, tell } from "./src/windows.ts";
import { readState, writeState } from "./src/state.ts";
import { NAME, PAGE, RECORDER, SESSIONS, SLICE, TERMINALS, units } from "./src/units.ts";
import { speakerFiles } from "./src/speaker.ts";
import { askTailscale } from "./src/tailscale.ts";
import { askedVoices, getVoices, MODEL_KEYS } from "./src/voice-get.ts";
import { VOICE_KEYS, voiceFiles } from "./src/voices.ts";

/* The command `hwee`. The two services do the work; this sets them up, checks them and updates them. */
const run = promisify(execFile);
const HELP = `hwee: your Claude Code sessions on one page

  hwee init        Set up: profiles, address and password${LINUX ? ", and start with the computer" : ""}
  hwee start       Run in this terminal (Ctrl+C stops it)
  hwee status      Say if it runs, and where
  hwee doctor      Check everything it needs
  hwee phone       Use Hwee on your phone: sets up Tailscale and shows a code to scan
  hwee password    Set a new password
  hwee voice       Load the speech models: to talk, and to hear a summary (0.7 GB)
${LINUX ? `  hwee update      Put the version of this command live
  hwee uninstall   Remove the services. Your settings and conversations stay
` : ""}
  init and start:  --host <address>  --port <number>
  init:            --yes   use the normal answers; the password comes from standard input
  start:           --older   also when your last update from the page is newer than this command
  phone:           --public    no app on the phone, but everybody can open the login page
                   --private   only your own devices can open it
  doctor:          --share     for a problem report: without your name, email and address
  voice:           v3, small or vi (to talk) or speak (to hear), for one of the models${LINUX ? `
  update:          --sessions   also when open sessions stop for a moment
                   --older      also to an older version than the one that runs` : ""}`;

const ROOT = import.meta.dirname, WIN = OS === "win32", SYSTEM = WIN ? "Windows" : OS === "darwin" ? "macOS" : OS;
/** The folder of the npm package, with its own node_modules. */
const PACKAGE = dirname(ROOT);
const VERSIONS = join(HOMEDIR, "versions"), CURRENT = join(HOMEDIR, "current"), LIVES = join(HOMEDIR, "live.json");
const UNITS = `${process.env.XDG_CONFIG_HOME || `${HOME}/.config`}/systemd/user`, PASSWORD = join(DIR, "password");
class Stop extends Error { code: number; constructor(text: string, code = 1) { super(text); this.code = code; } }
const say = (text = "") => console.log(text), ok = (text: string) => say(`  ok    ${text}`), bad = (text: string) => say(`  !!    ${text}`);
type Where = { host: string; port: number };
const saved = (): Where => ({ host: "127.0.0.1", port: 5197, ...readState<Partial<Where>>("server.json", {}) });
const urlOf = (w: Where) => `http://${w.host.includes(":") ? `[${w.host}]` : w.host}:${w.port}`;
const works = (command: string, args: string[]) => spawnSync(command, args, { stdio: "ignore", timeout: 20_000 }).status === 0;
const ctl = (...args: string[]) => run("systemctl", ["--user", ...args], { timeout: 90_000 });
const hasSystemd = () => LINUX && works("systemctl", ["--user", "show", "-p", "Version"]);
const isActive = (unit: string) => works("systemctl", ["--user", "-q", "is-active", unit]);

const { positionals: [does = "help", ...rest], values: flags } = (() => {
  try { return parseArgs({ allowPositionals: true, options: { host: { type: "string" }, port: { type: "string" }, yes: { type: "boolean" }, sessions: { type: "boolean" }, older: { type: "boolean" }, public: { type: "boolean" }, private: { type: "boolean" }, share: { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" } } }); }
  catch (e) { console.error(`${(e as Error).message}\n\n${HELP}`); process.exit(2); }
})();

function where(): Where {
  const now = saved(), host = flags.host ?? now.host, port = Number(flags.port ?? now.port);
  if (host === "0.0.0.0" || host === "::") throw new Stop("Not on every network: who opens this page can run commands on this computer. Use 127.0.0.1, or the address of a private network such as Tailscale.");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Stop("The port must be a number from 1024 to 65535.");
  return { host, port };
}

/* ---------- questions ---------- */
async function ask(question: string, normal: string): Promise<string> {
  if (flags.yes) return normal;
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await io.question(`${question} [${normal}] `)).trim() || normal; } finally { io.close(); }
}
const askYes = async (question: string, normal = true) => /^y/i.test(await ask(question, normal ? "yes" : "no"));
/** Shows nothing while you type. */
async function askPassword(): Promise<string> {
  if (!process.stdin.isTTY) return readFileSync(0, "utf8").split(/\r?\n/)[0];
  const read = (question: string) => new Promise<string>((done, fail) => {
    let text = "";
    process.stdout.write(question); process.stdin.setRawMode(true).setEncoding("utf8").resume();
    const end = (then: () => void) => { process.stdin.off("data", onData).setRawMode(false).pause(); process.stdout.write("\n"); then(); };
    const onData = (keys: string) => { for (const c of keys) {
      if (c === "\r" || c === "\n") return end(() => done(text));
      if (c === "\u0003" || c === "\u0004") return end(() => fail(new Stop("Stopped. No password was set.")));
      text = c === "\u007f" || c === "\b" ? [...text].slice(0, -1).join("") : text + c;
    } };
    process.stdin.on("data", onData);
  });
  for (;;) {
    const first = await read("New password (at least 8 characters): ");
    if (first.length < 8) { say("That is too short."); continue; }
    if (first === await read("The same again: ")) return first;
    say("The two are not the same.");
  }
}
async function setPassword(): Promise<void> {
  const text = await askPassword();
  try { writeSecret(PASSWORD, hashPassword(text)); } catch (e) { throw new Stop((e as Error).message); }
}

/* ---------- checks ---------- */
function needs(): void {
  if (!["linux", "darwin", "win32"].includes(OS)) throw new Stop(`Hwee works on macOS, on Windows and on Linux, also in WSL. This is ${OS}.`);
  if (Number(process.versions.node.split(".")[0]) < 24) throw new Stop(`Node.js 24 or newer is needed. This is ${process.version}.`);
}
const isFree = (w: Where) => new Promise<boolean>((done) => { const s = createServer().once("error", () => done(false)).listen(w.port, w.host, () => s.close(() => done(true))); });
const answers = (w: Where) => fetch(urlOf(w), { signal: AbortSignal.timeout(3_000) }).then((r) => r.status === 200, () => false);
type About = { part?: string; started?: number; sessions?: unknown[]; terminals?: unknown[] };
/** What a service says about itself. Null: it does not answer. */
const about = (socketPath: string, path: string) => new Promise<About | null>((done) => {
  const req = request({ socketPath, path, headers: { "x-link": LINK }, timeout: 5_000 }, (res) => { let text = ""; res.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => { try { done(JSON.parse(text)); } catch { done(null); } }); });
  req.on("error", () => done(null)).on("timeout", () => req.destroy()).end();
});
const asksLive = (w: Where) => about(socketAt(DIR, w.port), "/live"), asksTerminals = (w: Where) => about(socketAt(DIR, w.port, RUN, "term"), "/list");
/** The name of the version of the session service that runs. */
const livePart = async (w: Where): Promise<string> => (await asksLive(w))?.part ?? "";
const openCount = async (w: Where): Promise<number> => (await asksLive(w))?.sessions?.length ?? -1;
/** With `share` the answer can stand on a public page: each line is only the fixed `name` of the check, so nothing that this computer says can get in. */
async function doctor(share = false): Promise<boolean> {
  let fine = true;
  const line = (good: boolean, name: string, text: string) => (good ? ok : bad)(share ? name : text);
  const check = (good: boolean, name: string, yes: string, no: string, must = true) => { line(good, name, good ? yes : no); if (!good && must) fine = false; };
  say(`Hwee ${BUILD?.version ?? "(from the project folder)"}, Node.js ${process.version}, ${SYSTEM} ${arch()}\n`);
  const bin = claudeBin();
  check(Boolean(bin), "Claude Code", `Claude Code: ${bin}`, "Claude Code was not found. Install it: https://claude.com/claude-code");
  if (bin) for (const [i, p] of profiles().entries()) { const r = await checkProfile(p.id); check(r.ok, `Login of profile ${i + 1}`, `Profile ${p.name}: ${r.text}`, `Profile ${p.name}: ${r.text}${p.keys ? "" : ` Run this in a terminal: ${loginCommand(p)}`}`); }
  check(existsSync(PASSWORD), "Password", "A password is set", "No password yet: run hwee password");
  const systemd = hasSystemd(), w = saved(), tail = await askTailscale(w.port, { fresh: true, wait: 20_000 }), funnel = funnelOf(tail.config, w.port), keys = readState<{ keys: unknown[] }>("passkeys.json", { keys: [] }).keys.length;
  check(funnel !== "raw", "Tailscale Funnel", funnel === "web" ? `Tailscale Funnel puts the page on the internet. Only a passkey logs in there: you have ${keys}` : "The page is not on the internet through Tailscale Funnel", `Tailscale Funnel sends the port ${w.port} on as plain TCP. Hwee cannot see then that somebody comes from the internet, so it takes no password. Stop it: tailscale funnel reset. Then: tailscale funnel --bg ${urlOf(w)}`);
  if (funnel === "web" && !keys) line(false, "Passkey for the public address", "No passkey yet, so nobody can log in on the public address. Add one in Settings, Security, with Tailscale on");
  // Warnings only: the doctor still says that all works.
  if (funnel === "web") { const live = currentVersion(), say = publicUpdates(live ? basename(live) : BUILD?.version ?? "", foundRelease()?.version ?? "", settings().updates); if (say.good) line(true, "Updates of a public address", say.good); for (const text of say.warn) line(false, "Updates of a public address", text); }
  if (tail.address) {
    line(true, "Address for other devices", `Your other devices open ${tail.address}`);
    const days = tail.ends === null ? Infinity : Math.ceil((tail.ends - Date.now()) / 86_400_000);
    check(tail.state === "on", "Tailscale", "This computer is in Tailscale", "Tailscale is off or not logged in, so your other devices cannot open Hwee. Run: hwee phone", false);
    check(days > 14, "Tailscale login lasts more than 14 days", days === Infinity ? "The Tailscale login of this computer does not end" : `The Tailscale login of this computer lasts ${days} more days`, `In ${days} days the Tailscale login of this computer ends, and your other devices cannot open Hwee then. Run hwee phone to see how to keep it`, false);
  } else line(true, "Only this computer opens Hwee", "Only this computer opens Hwee. To use it on your phone too: hwee phone");
  if (LINUX) check(systemd, "systemd for this user", "systemd runs for this user", "No systemd for this user, so there are no services and no memory limits. hwee start works.", false);
  else {
    // Without this list, a session that is open in a terminal still shows as open, but it cannot be closed from the page.
    check(await psNow().then(() => true, () => false), "List of programs", "The list of programs can be read", "The list of programs cannot be read, so the page cannot close a session that is open in a terminal", false);
    const m = await measureHere().catch(() => null), level = m?.pressure === 4 ? "almost used up" : m?.pressure === 2 ? "low" : "fine";
    check(Boolean(m), "Memory and disk", `Memory and disk can be measured. ${WIN ? "Memory" : "macOS says that memory"} is ${level}: ${gb(m?.avail_mb ?? 0)} of ${gb(m?.total_mb ?? 0)} is free, and ${gb(m?.disk_free_mb ?? 0)} of the disk`, "Memory and disk cannot be measured, so they do not show and nothing warns you", false);
    check(await answers(w), "The page answers", `The page answers on ${urlOf(w)}`, `The page does not run now. Start it with: hwee start`, false);
  }
  if (systemd && existsSync(join(UNITS, PAGE))) {
    for (const u of [PAGE, SESSIONS, TERMINALS]) check(isActive(u), `Service ${u}`, `${u} runs`, `${u} does not run. Look at: journalctl --user -u ${u} -n 50`);
    check(await answers(w), "The page answers", `The page answers on ${urlOf(w)}`, `The page does not answer on ${urlOf(w)}`);
    if (works("python3", ["--version"])) check(isActive(RECORDER), "Memory and disk", "Memory and disk are measured", `Memory and disk are not measured. Run: systemctl --user enable --now ${RECORDER}`, false);
    check(existsSync(`/var/lib/systemd/linger/${userInfo().username}`), "Runs while you are not logged in", "It also runs while you are not logged in", "It stops when you log out of this computer. To change that: sudo loginctl enable-linger $USER", false);
  }
  if (WIN) check(gitBash() !== null, "Git Bash", `Your commands run in Git Bash: ${gitBash()}`, "Git for Windows is not here, so your commands run in PowerShell. Claude Code works better with it: https://git-scm.com/downloads/win", false);
  check(works("git", ["--version"]), "git", "git is there", "git is missing, so the changes of a session do not show", false);
  check(works("gh", ["auth", "status"]), "gh, logged in", "gh is logged in to GitHub", "gh is missing or not logged in, so the pull requests of GitHub do not show", false);
  if (LINUX) check(works("python3", ["--version"]), "python3", "python3 is there", "python3 is missing, so memory and disk do not show", false);
  // In a process of its own: a native library that does not fit can end the whole process.
  check(spawnSync(process.execPath, [...SHERPA_ARGS, "--input-type=module", "-e", `(await import(${JSON.stringify(new URL(`./src/sherpa${EXT}`, import.meta.url).href)})).sherpa()`], { cwd: ROOT, stdio: "ignore", timeout: 30_000 }).status === 0, "Speech library", "The speech library loads", noSherpa() || "The speech library does not load on this computer, so the microphone button does not work", false);
  check(spawnSync(process.execPath, ["-e", 'require("@lydell/node-pty")'], { cwd: ROOT, stdio: "ignore", timeout: 30_000 }).status === 0, "Terminal library", "Terminals can open", "The library for terminals does not load on this computer, so the Terminal button does not work", false);
  const voices = VOICE_KEYS.filter(voiceFiles);
  check(voices.includes(settings().voice), "Speech models", `Speech models: ${voices.join(", ")}`, `The speech model "${settings().voice}" is not here. For the microphone button, run: hwee voice`, false);
  check(speakerFiles() !== null, "Voice for spoken summaries", "The voice for spoken summaries is here", "The voice for spoken summaries is not here. For the Speak button, run: hwee voice speak", false);
  return fine;
}

/* ---------- versions and services ---------- */
/** Copies this package beside the older versions. A running service keeps the files that it started with. */
function putVersion(): string {
  if (!BUILD) throw new Stop("This is the project folder, not the package. Run hwee start here, or make the package: npm run package");
  const to = join(VERSIONS, BUILD.version);
  if (resolve(PACKAGE) === to) return to;
  if (!existsSync(join(PACKAGE, "node_modules", "@anthropic-ai"))) throw new Stop("Install the package for the whole user: npm install -g <the hwee file>. Then run this again.");
  if (existsSync(to) && currentVersion() === to) {
    if (readFileSync(join(to, "app/build.json"), "utf8") === readFileSync(join(ROOT, "build.json"), "utf8")) return to;
    throw new Stop(`Another build of version ${BUILD.version} is live already. Give the new one a new number.`);
  }
  const half = `${to}.new`;
  mkdirSync(VERSIONS, { recursive: true, mode: 0o700 }); rmSync(half, { recursive: true, force: true });
  cpSync(PACKAGE, half, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  moveIn(half, to);
  return to;
}
/** A scanner for viruses looks at thousands of new files first. */
const MOVES = 30_000;
/** An old version that a program still uses stays for now: Windows does not delete an open file. The next start tries again. */
const drop = (dir: string) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (e) { if (!WIN) throw e; } };
/** Puts a complete version in its place. A session service can still run from the folder that is there, so that one goes away last. */
function moveIn(from: string, to: string): void {
  const old = `${to}.old`;
  rmSync(old, { recursive: true, force: true }); if (existsSync(to)) replaceSync(to, old, MOVES);
  replaceSync(from, to, MOVES); drop(old);
}
const currentVersion = (): string | null => { try { return resolve(HOMEDIR, readlinkSync(CURRENT)); } catch { return null; } };
/** In one step: there is no moment without a version. */
function point(to: string): void {
  const next = `${CURRENT}.new`;
  rmSync(next, { force: true }); symlinkSync(to, next); renameSync(next, CURRENT);
  writeFileSync(LIVES, JSON.stringify([...lives(), { version: basename(to), at: Date.now() }].slice(-50)));
}
const lives = (): Live[] => { try { return JSON.parse(readFileSync(LIVES, "utf8")); } catch { return []; } };
const unitFiles = (w: Where) => units({ app: join(CURRENT, "app"), node: process.execPath, path: process.env.PATH ?? "", dir: DIR, ...w });
const readUnits = () => Object.fromEntries([PAGE, SESSIONS, TERMINALS, RECORDER, SLICE].map((n) => [n, existsSync(join(UNITS, n)) ? readFileSync(join(UNITS, n), "utf8") : null]));
function writeUnits(files: Record<string, string | null>): void {
  mkdirSync(UNITS, { recursive: true });
  for (const [name, text] of Object.entries(files)) if (text === null) rmSync(join(UNITS, name), { force: true }); else writeFileSync(join(UNITS, name), text);
}
/** Is the version live that should be? A page that answers can still be the old one, so the session part counts too. */
async function isLive(w: Where, part: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) { if (await answers(w) && await livePart(w) === part) return true; await new Promise((r) => setTimeout(r, 500)); }
  return false;
}
const versionOf = (app: string): string => JSON.parse(readFileSync(join(app, "build.json"), "utf8")).version;
const partOf = (version: string) => withNode(JSON.parse(readFileSync(join(version, "app/build.json"), "utf8")).part);
/** The service of the app under its old name uses the same settings, so the two must never run together. */
function refuseOld(): void {
  if (existsSync(join(UNITS, "claude-dashboard.service"))) throw new Stop("This computer runs the app under its old name, claude-dashboard, with the same settings. Update that one the way you installed it, or remove its services first.");
}

async function init(): Promise<void> {
  needs(); refuseOld();
  if (LINUX && existsSync(join(UNITS, PAGE))) throw new Stop("Hwee is set up already. Use hwee update for a new version, hwee password, or Settings on the page.");
  const w = where();
  if (!claudeBin()) throw new Stop("Claude Code was not found. Install it first: https://claude.com/claude-code");
  say("Hwee shows your Claude Code sessions on one page. Who has the password can run commands on this computer as you.\n");

  say("1. Profiles. A profile is one Claude login with its own folder.");
  if (!existsSync(join(DIR, FILE))) {
    // The normal folder is always there. It can be empty until the first login.
    writeState(FILE, { profiles: profiles() });
    for (const dir of foundDirs()) if (await askYes(`   Add ${dir.replace(HOME, "~")} as a profile?`, !flags.yes)) {
      const codex = basename(dir) === ".codex", name = codex ? "codex" : basename(dir).replace(/^\.claude-/, "");
      saveProfile({ name: await ask("   Its name:", `${name[0].toUpperCase()}${name.slice(1)}`), dir, ...(codex ? { agent: "codex" } : {}) });
    }
  }
  for (const p of profiles()) say(`   ${p.name}: ${(p.dir ?? NORMAL_DIR).replace(HOME, "~")}${p.agent === "codex" ? " (Codex)" : ""}`);

  say("\n2. Address.");
  if (!(await isFree(w))) throw new Stop(`${urlOf(w)} cannot be used: another program has it, or this computer does not have the address. Choose another one with --host or --port.`);
  writeState("server.json", w); say(`   ${urlOf(w)}`);

  say("\n3. Password.");
  if (!existsSync(PASSWORD)) await setPassword();
  say("   Saved. Only its hash is on the disk.");

  if (!LINUX) { say(`\nReady. Start it with: hwee start${WIN ? "" : "\nThe first time, macOS can ask if it may open folders such as Documents, or keep the login of Claude. That question is for the sessions that you open."}`); return; }
  if (!hasSystemd()) {
    say("\nsystemd does not run for this user, so Hwee cannot start by itself. Start it with: hwee start");
    say("In WSL you can turn it on: put these two lines in /etc/wsl.conf, then run \"wsl --shutdown\" in Windows.\n  [boot]\n  systemd=true");
    return;
  }
  say("\n4. Services.");
  const version = putVersion(); point(version); writeUnits(unitFiles(w));
  await ctl("daemon-reload"); await ctl("enable", "--now", PAGE);
  if (works("python3", ["--version"])) await ctl("enable", "--now", RECORDER).catch(() => bad("The recorder of memory and disk did not start. The page works without it."));
  // Without this, Linux ends your services when you log out.
  if (!works("loginctl", ["enable-linger"])) bad("It stops when you log out of this computer. To change that: sudo loginctl enable-linger $USER");
  if (!(await isLive(w, partOf(version)))) throw new Stop(`The services started, but the page does not answer. Look at: journalctl --user -u ${PAGE} -u ${SESSIONS} -n 50`);
  say(`\nHwee runs. Open ${urlOf(w)}`);
  if (w.host === "127.0.0.1") say("Only this computer can open it. To use it on your phone too, run: hwee phone");
}

const ON_LINUX = `On ${WIN ? "Windows" : "a Mac"}, Hwee runs only while hwee start runs, so there is nothing to set up or remove.`;
async function update(): Promise<void> {
  needs(); refuseOld();
  if (!LINUX) throw new Stop(`${ON_LINUX} For a new version: use Settings, Updates on the page. Or stop it with Ctrl+C, install the new file with npm install -g, and run hwee start again.`);
  if (!existsSync(join(UNITS, PAGE))) throw new Stop("Hwee is not set up yet. Run: hwee init");
  if (!process.env.HWEE_JOB && isActive(UPDATE_UNIT)) throw new Stop("An update from the page runs now. Wait until it ends.");
  const live = currentVersion();
  if (BUILD && live && !flags.older && isHigher(basename(live), BUILD.version)) throw new Stop(`${basename(live)} runs, and this command is older: ${BUILD.version}. Nothing changed. To go back to the older one: hwee update --older`);
  const w = saved(), was = currentVersion(), old = readUnits(), to = putVersion(), next = unitFiles(w), part = partOf(to);
  if (!was || !existsSync(join(was, "app/build.json"))) throw new Stop("The version that runs was not found. Run hwee uninstall, then hwee init. Your settings stay.");
  const stops = await livePart(w) !== part || old[SESSIONS] !== next[SESSIONS];
  // Without your yes, only when none is open. Asked once more when the page is off, because then nobody can open one.
  if (stops && !flags.sessions) {
    const refuse = async () => { if ((await openCount(w)) !== 0) throw new Stop("This update restarts your open sessions. They open again by themselves; one that works waits for your Continue. Nothing changed yet. To go on: hwee update --sessions", STOPS_SESSIONS); };
    await refuse(); await ctl("stop", PAGE);
    try { await refuse(); } catch (e) { await ctl("start", PAGE).catch(() => bad(`The page did not start again. Run: systemctl --user start ${PAGE}`)); throw e; }
  }
  const restart = async () => { await ctl("daemon-reload"); if (stops) { await ctl("stop", PAGE); await ctl("restart", SESSIONS); await ctl("start", PAGE); } else await ctl("restart", PAGE); if (isActive(RECORDER)) await ctl("restart", RECORDER); };
  const tries = (does: () => void) => { try { does(); } catch (e) { bad((e as Error).message.split("\n")[0]); } };
  try { point(to); writeUnits(next); } catch (e) {
    tries(() => point(was)); tries(() => writeUnits(old)); await ctl("start", PAGE).catch(() => {});
    throw new Stop(`The new version could not be put in place: ${(e as Error).message.split("\n")[0]} ${basename(was)} still runs.`);
  }
  let good = false;
  try { await restart(); good = await isLive(w, part); } catch (e) { bad((e as Error).message.split("\n")[0]); }
  if (!good) {
    say("The new version does not answer. Going back.");
    tries(() => point(was)); tries(() => writeUnits(old));
    if (!old[TERMINALS]) await ctl("stop", TERMINALS).catch(() => {}); // the version from before has none
    await restart().catch((e: Error) => bad(e.message.split("\n")[0]));
    throw new Stop(await isLive(w, partOf(was)) ? `Went back to ${basename(was)}. It answers.` : `Went back to ${basename(was)}, but it does not answer. Look at: journalctl --user -u ${PAGE} -n 50`, WENT_BACK);
  }
  // This one and the one before stay, and the one that the session service still runs from: it needs its files for each new session.
  const host = await asksLive(w), shells = await asksTerminals(w), all = readdirSync(VERSIONS), keep = [basename(to), basename(was), ...usedBy(host?.started ?? 0, lives(), all.filter((v) => { try { return partOf(join(VERSIONS, v)) === part; } catch { return false; } }))];
  // The same for the terminals, which can be older than both. No answer: they do not run, or are so old that they do not understand this one. Then nothing goes away.
  if (shells) keep.push(...usedBy(shells.started ?? 0, lives(), all)); else if (isActive(TERMINALS)) keep.push(...all);
  for (const v of all) if (!keep.includes(v)) tries(() => rmSync(join(VERSIONS, v), { recursive: true, force: true }));
  say(`${basename(to)} is live.${stops ? "" : " Your sessions went on."}`);
}

async function uninstall(): Promise<void> {
  if (!LINUX) throw new Stop(`${ON_LINUX} To remove the command: npm uninstall -g ${NAME}. Your settings are in ${DIR.replace(HOME, "~")}.`);
  if (!existsSync(join(UNITS, PAGE))) throw new Stop("There are no services of Hwee.");
  if (!(await askYes("This stops every session and every terminal that is open in Hwee. Go on?", Boolean(flags.yes)))) throw new Stop("Nothing changed.");
  await ctl("disable", "--now", PAGE).catch(() => {}); await ctl("stop", SESSIONS, TERMINALS).catch(() => {}); await ctl("disable", "--now", RECORDER).catch(() => {});
  // The slice stays: the app under its old name uses the same one.
  writeUnits({ [PAGE]: null, [SESSIONS]: null, [TERMINALS]: null, [RECORDER]: null }); await ctl("daemon-reload");
  if (existsSync(CURRENT) && lstatSync(CURRENT).isSymbolicLink()) rmSync(CURRENT);
  rmSync(VERSIONS, { recursive: true, force: true }); rmSync(LIVES, { force: true });
  say(`The services and the program files are gone. Your settings are still in ${DIR.replace(HOME, "~")}, and your Claude folders were not touched.\nThe command itself: npm uninstall -g ${NAME}`);
}

/** Starts the server of one version in this terminal. Gives the process, and its end. */
function serve(app: string, w: Where) {
  const child = spawn(process.execPath, [...(existsSync(join(DIR, "env")) ? [`--env-file=${join(DIR, "env")}`] : []), join(app, `server${BUILD ? ".js" : ".ts"}`)], { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, DASHBOARD_HOST: w.host, DASHBOARD_PORT: String(w.port), DASHBOARD_SPLIT: "", DASHBOARD_STARTER: "1" } });
  return { app, child, end: new Promise<number>((done) => child.on("exit", (code) => done(code ?? 1)).on("error", () => done(1))) };
}
/** The server and the sessions are one program here, so an update stops both. This program stays, and goes back when the new version does not answer. */
async function start(): Promise<void> {
  needs();
  const w = where();
  if (!existsSync(PASSWORD)) { say("Choose a password for the page."); await setPassword(); }
  if (!(await isFree(w))) throw new Stop(`${urlOf(w)} cannot be used: another program has it, or this computer does not have the address.`);
  // With services, the versions belong to them. Else an update from the page put them there. When it could not renew the command, this one is older than what ran last, so that one starts.
  const alone = BUILD && !existsSync(join(UNITS, PAGE)) && !currentVersion(), last = lastJob();
  const ran = last?.step === "done" ? last.version : last?.from; // a try that failed left the one before
  const newer = alone && !flags.older && ran && existsSync(join(VERSIONS, ran, "app/build.json")) && isHigher(ran, BUILD!.version) ? ran : "";
  // Another `hwee start` that did the update can still run, and uses them.
  if (alone && !isAlive(last?.pid ?? 0)) { for (const v of existsSync(VERSIONS) ? readdirSync(VERSIONS) : []) if (v !== newer) drop(join(VERSIONS, v)); clearWork(); }
  if (newer) say(`Hwee ${newer} starts, from your last update. This command is still ${BUILD!.version}. To renew it: npm install -g ${releaseUrl(newer)}\nTo start ${BUILD!.version}: hwee start --older`);
  say(`Open ${urlOf(w)}. Ctrl+C stops it, and with it every session and terminal that is open in Hwee.`);
  let now = serve(newer ? join(VERSIONS, newer, "app") : ROOT, w), stopped = false, swap: Promise<void> | null = null, quit = () => {};
  const asked = new Promise<void>((done) => { quit = done; });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => { stopped = true; tell(now.child, signal); quit(); }); // SIGHUP: the window of the terminal was closed
  const isGood = (app: string) => Promise.race([isLive(w, partOf(dirname(app))), now.end.then(() => false)]);
  const change = async (version: string, sessions: boolean): Promise<void> => {
    const old = now, from = versionOf(old.app), job = begin(version, from);
    try {
      const r = foundRelease();
      if (r?.version !== version) throw new Error("The new version was not found. Look again.");
      say(`Loading Hwee ${version}. The page goes on until it is ready.`);
      const { pkg, file } = await prepare(r, job.step), to = join(VERSIONS, version);
      if (stopped) return;
      if (!sessions && !(await Promise.race([new Promise<boolean>((done) => { old.child.on("message", (m: { free?: boolean }) => { if (typeof m?.free === "boolean") done(m.free); }); old.child.send({ free: true }); }), new Promise<boolean>((done) => setTimeout(done, 5_000, false))]))) throw new Error(OPENED);
      if (stopped) return;
      mkdirSync(VERSIONS, { recursive: true, mode: 0o700 }); moveIn(pkg, to);
      job.step("switch"); tell(old.child); await old.end;
      if (stopped) return;
      now = serve(join(to, "app"), w); listen();
      if (!(await isGood(now.app))) {
        if (stopped) return;
        say("The new version does not answer. Going back."); tell(now.child); const gone = setTimeout(() => now.child.kill("SIGKILL"), 10_000); await now.end; clearTimeout(gone);
        if (stopped) return;
        now = serve(old.app, w); listen();
        return job.fail(`Hwee ${version} did not answer, so ${from} runs again.`, true);
      }
      job.step("command"); job.done(await renewCommand(version, file)); say(`Hwee ${version} is live.`);
      if (!currentVersion()) for (const v of readdirSync(VERSIONS)) if (v !== version) drop(join(VERSIONS, v));
    } catch (e) { job.fail((e as Error).message); say(`The update did not work. ${(e as Error).message}`); }
    finally { clearWork(); }
  };
  const listen = () => { now.child.on("message", (m: { update?: unknown; sessions?: unknown }) => { if (typeof m?.update === "string" && !swap) swap = change(m.update, m.sessions === true).finally(() => { swap = null; }); }); };
  listen();
  // An update ends the server too. Then the next one is there when it is ready.
  for (;;) { const of = now, code = await of.end; if (swap) await Promise.race([swap, asked]); if (stopped) await now.end; if (stopped || of === now) process.exit(code); }
}

const OPENED = "This update stops what is open, and something was opened in between. Nothing changed. Look again.";
/** Writes for the page how far an update is. */
function begin(version: string, from: string) {
  let j: Job = saveJob({ version, from, step: "download", text: "", bad: wasBad(version), at: Date.now(), pid: process.pid });
  const put = (more: Partial<Job>) => { j = saveJob({ ...j, ...more, at: Date.now() }); };
  return { step: (step: Job["step"]) => put({ step }), done: (text = "") => put({ step: "done", text, bad: false }), fail: (text: string, bad = false) => put({ step: "failed", text, bad: bad || j.bad }) };
}
/** The page starts this one in a systemd unit of its own: `hwee job <version>`. The new version puts itself live with its own `hwee update`, and that one also goes back. */
async function job(): Promise<void> {
  const [version = ""] = rest, r = foundRelease();
  if (!r || r.version !== version) throw new Stop("The page of Hwee starts this command. Use: hwee update");
  const j = begin(version, basename(currentVersion() ?? ""));
  try {
    const { pkg, file } = await prepare(r, j.step);
    j.step("switch");
    const { code, last } = await runNew(pkg, "update", ...(flags.sessions ? ["--sessions"] : []));
    if (code) { j.fail(code === WENT_BACK ? `Hwee ${version} did not answer. ${last}` : code === STOPS_SESSIONS ? OPENED : last || "The new version could not start its update.", code === WENT_BACK); process.exitCode = 1; return; }
    j.step("command"); j.done(await renewCommand(version, file));
  } catch (e) { j.fail((e as Error).message); throw new Stop((e as Error).message); }
  finally { clearWork(); }
}

async function status(): Promise<void> {
  const w = saved(), v = currentVersion();
  say(existsSync(join(UNITS, PAGE)) ? `Version ${v ? basename(v) : "unknown"}. The page ${isActive(PAGE) ? "runs" : "does not run"}, the sessions ${isActive(SESSIONS) ? "run" : "do not run"}, the terminals ${isActive(TERMINALS) ? "run" : "do not run"}.` : LINUX ? "Hwee has no services on this computer. Run hwee init, or hwee start." : `Version ${BUILD?.version ?? "(from the project folder)"}. On ${WIN ? "Windows" : "a Mac"} it runs while hwee start runs.`);
  say(`${urlOf(w)} ${await answers(w) ? "answers" : "does not answer"}.`);
  say(`Profiles: ${profileIds().map((id) => profiles().find((p) => p.id === id)!.name).join(", ")}`);
}

async function phone(): Promise<void> {
  if (flags.public && flags.private) throw new Stop("Choose one: --public or --private.");
  // Without a person there is nobody to ask, and the code at the end logs a device in: it must not go to a log.
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Stop("This asks you before each change and shows a secret code, so run it yourself in a terminal: hwee phone");
  const w = saved();
  if (!(await answers(w))) throw new Stop(`Hwee does not run on this computer, so a phone cannot open it. ${LINUX && existsSync(join(UNITS, PAGE)) ? "Look at: hwee doctor" : `Start it first: ${existsSync(join(DIR, "server.json")) ? "hwee start" : "hwee init"}`}`);
  ok("Hwee runs on this computer"); flags.yes = false; // each question here needs a real answer
  await setUpPhone(w.port, urlOf(w), flags.public ? "public" : flags.private ? "private" : "", {
    say, ok, bad, ask, stop: (text) => new Stop(text), wait: (ms) => new Promise((done) => setTimeout(done, ms)),
    run: (command, args) => new Promise((done) => { spawn(command, args, { stdio: "inherit" }).on("error", () => done(false)).on("close", (code) => done(code === 0)); }),
  });
}
async function voice(): Promise<void> {
  const voices = askedVoices(rest);
  if (!voices) throw new Stop(`Choose from: ${MODEL_KEYS.join(", ")}. Without a name you get all of them.`);
  if (!(await getVoices(voices))) process.exitCode = 1;
}

const DOES: Record<string, () => unknown> = { init, start, status, update, job, uninstall, voice, phone, password: async () => { await setPassword(); say("The password is changed. It works at once."); }, doctor: async () => { if (!(await doctor(flags.share))) process.exitCode = 1; }, help: () => say(HELP) };
try {
  if (flags.version) say(BUILD?.version ?? "project folder");
  else if (flags.help || !Object.hasOwn(DOES, does)) { say(HELP); if (!flags.help) process.exitCode = 2; }
  else { if (does !== "help") { mkdirSync(DIR, { recursive: true, mode: 0o700 }); accessSync(DIR, constants.W_OK); } await DOES[does](); }
} catch (e) {
  // The page shows the last line of an update, so that must be the reason and not the end of a stack.
  if (!(e instanceof Stop) && !process.env.HWEE_JOB) throw e;
  console.error((e as Error).message); process.exitCode = e instanceof Stop ? e.code : 1;
}
