import { execFile } from "node:child_process";
import { release } from "node:os";
import { funnelOf, type Serve } from "./gate.ts";
import { OS } from "./paths.ts";

/* What Tailscale on this computer says. Here it is only read. What changes it is in phone.ts, where a person answers first. */

type Node = { ID?: string; UserID?: number; HostName?: string; DNSName?: string; OS?: string; KeyExpiry?: string; Tags?: string[]; ShareeNode?: boolean };
export type Status = { BackendState?: string; Self?: Node; User?: Record<string, { LoginName?: string }>; CurrentTailnet?: { Name?: string }; Peer?: Record<string, Node> };
/** "none": not installed. "silent": it is there and does not answer. "login": nobody is logged in, or the login ended. "approve": an administrator of the network must let this computer in. "stopped": turned off. */
export type State = "none" | "silent" | "login" | "approve" | "stopped" | "on";
/** "raw": Funnel sends the bytes on without a look at them, see gate.ts. */
export type Way = "off" | "private" | "public" | "raw";
/** The Windows app does the work for a Hwee in Windows, and for one in WSL. */
export type App = "linux" | "windows" | "mac";
export type Look = {
  state: State; app: App;
  /** Who is logged in here. A phone needs the same account, or the same network when this computer has a tag and belongs to nobody. */ account: string; network: string;
  /** "box.example.ts.net" */ name: string; way: Way; /** "https://box.example.ts.net", or "" when no address leads to Hwee. */ address: string;
  /** When the login of this computer ends. Null: never, or not known. */ ends: number | null;
  /** The other devices of your network. */ peers: { id: string; name: string; os: string }[];
};

/** The https ports that Funnel can use. */
const PORTS = [443, 8443, 10000];
const leadsTo = (port: number, to = "") => new RegExp(`(^|:)${port}(/|$)`).test(to);
const flat = (config: Serve): Serve[] => [config, ...Object.values(config.Foreground ?? {}).flatMap(flat)];
const at = (name: string, port: number) => `https://${name}${port === 443 ? "" : `:${port}`}`;

/** Where Hwee is. An address that the internet can open counts before a private one: nobody must overlook it. */
export function addressOf(config: Serve, name: string, port: number): Pick<Look, "way" | "address"> {
  if (funnelOf(config, port) === "raw") return { way: "raw", address: "" };
  let mine: Pick<Look, "way" | "address"> = { way: "off", address: "" };
  for (const one of flat(config)) for (const [host, { Handlers }] of Object.entries(one.Web ?? {})) {
    const cut = host.lastIndexOf(":"), here = host.slice(0, cut);
    // Logged out, this computer has no name, but what it serves is still written down.
    if ((name && here !== name) || !leadsTo(port, Handlers?.["/"]?.Proxy)) continue;
    const open = one.AllowFunnel?.[host] === true;
    if (mine.way === "off" || (open && mine.way === "private")) mine = { way: open ? "public" : "private", address: at(here, Number(host.slice(cut + 1))) };
  }
  return mine;
}
/** The https port to use. One that shows another program is not free: "serve" would put Hwee over it without a word, and Funnel would show that program to the internet. */
export function freePort(config: Serve, name: string, port: number): number | null {
  const all = flat(config), isFree = (p: number) => all.every((c) => {
    if (c.TCP?.[p] && !c.TCP[p].HTTPS) return false;
    return Object.entries(c.Web?.[`${name}:${p}`]?.Handlers ?? {}).every(([path, to]) => path === "/" && leadsTo(port, to.Proxy));
  });
  const has = (p: number) => all.some((c) => c.Web?.[`${name}:${p}`]);
  return PORTS.filter(isFree).sort((a, b) => Number(has(b)) - Number(has(a)))[0] ?? null;
}

/** Every field can be missing: Tailscale says that this format can change. */
export function lookOf(app: App, status: Status, config: Serve, port: number): Look {
  const me = status.Self ?? {}, name = (me.DNSName ?? "").replace(/\.$/, ""), who = status.User?.[String(me.UserID)]?.LoginName ?? "", ends = Date.parse(me.KeyExpiry ?? "");
  const state = ({ Running: "on", Starting: "on", Stopped: "stopped", NeedsLogin: "login", NeedsMachineAuth: "approve", NoState: "silent" } as Record<string, State>)[status.BackendState ?? ""] ?? "silent";
  return {
    state, app, name, ...addressOf(config, name, port), account: me.Tags?.length || !who.includes("@") ? "" : who, network: status.CurrentTailnet?.Name ?? "",
    ends: ends > 0 ? ends : null, // the year 1 is their word for "never"
    // A device that somebody only shared with this computer is not one of yours.
    peers: Object.values(status.Peer ?? {}).flatMap((p) => (p.ID && p.OS && !p.ShareeNode ? [{ id: p.ID, name: p.HostName ?? "", os: p.OS }] : [])),
  };
}

const WINDOWS = "/mnt/c/Program Files/Tailscale/tailscale.exe";
export const IN_WSL = OS === "linux" && /microsoft/i.test(release());
/** The first that runs is the one, else the first that is there. In WSL, a Tailscale inside Linux comes before the app of Windows: it is there because somebody chose it. */
const PLACES: [string, App][] = process.env.DASHBOARD_TAILSCALE ? [[process.env.DASHBOARD_TAILSCALE, (process.env.DASHBOARD_TAILSCALE_APP as App) || "linux"]]
  : OS === "darwin" ? [["tailscale", "mac"], ["/usr/local/bin/tailscale", "mac"], ["/opt/homebrew/bin/tailscale", "mac"], ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "mac"]]
  : OS === "win32" ? [["tailscale", "windows"], ["C:/Program Files/Tailscale/tailscale.exe", "windows"]]
  : [["tailscale", "linux"], ["/usr/bin/tailscale", "linux"], ...(IN_WSL ? [[WINDOWS, "windows"]] as [string, App][] : [])];
type Told = { there: boolean; json: any; read: boolean };
/** `there` is false only when there is no such program. `read`: it gave a whole answer, also when that is "null" for "nothing". */
const tell = (command: string, args: string[], wait: number) => new Promise<Told>((done) => {
  execFile(command, [...args, "--json"], { timeout: wait, maxBuffer: 20_000_000 }, (e, text) => {
    const there = !["ENOENT", "ENOTDIR", "EACCES"].includes((e as { code?: string } | null)?.code ?? "");
    try { done({ there, json: JSON.parse(text), read: !e }); } catch { done({ there, json: null, read: false }); }
  });
});
export type Found = Look & { /** The program that answered, or "". */ command: string; config: Serve; /** Each program that is there answered, and said what it serves. Without this, "off" can also mean "not known". */ sure: boolean };
const NOTHING: Omit<Found, "app"> = { state: "none", command: "", config: {}, account: "", network: "", name: "", way: "off", address: "", ends: null, peers: [], sure: true };
async function read(port: number, wait: number): Promise<Found> {
  let first: Found | null = null, sure = true;
  for (const [command, app] of PLACES) {
    const status = await tell(command, ["status"], wait);
    if (!status.there) continue;
    const serve = status.json ? await tell(command, ["serve", "status"], wait) : null, config: Serve = serve?.json || {}, look = status.json ? lookOf(app, status.json, config, port) : { ...NOTHING, app, state: "silent" as const };
    sure &&= serve?.read === true && look.state !== "silent";
    const found: Found = { ...look, command, config, sure };
    if (found.state === "on") return found;
    first ??= found;
  }
  return first ? { ...first, sure } : { ...NOTHING, app: OS === "darwin" ? "mac" : IN_WSL || OS === "win32" ? "windows" : "linux" };
}
let last: { port: number; at: number; look: Promise<Found> } | null = null;
/** A page that waits asks every few seconds, and the app of Windows needs almost a second for an answer. So several questions share one. */
export function askTailscale(port: number, { fresh = false, wait = 5_000 } = {}): Promise<Found> {
  if (fresh || !last || last.port !== port || Date.now() - last.at > 2_000) {
    const now = last = { port, at: Date.now() + 4 * wait, look: read(port, wait) }; // while it runs, everybody waits for the same answer, but not for ever
    const done = () => { now.at = Date.now(); }; now.look.then(done, done);
  }
  return last.look;
}
/** If the open internet can come in. Null: no Tailscale here, or it does not answer. */
export async function funnelNow(port: number, wait = 3_000): Promise<ReturnType<typeof funnelOf> | null> {
  const { command, state, config } = await askTailscale(port, { wait });
  return command && state !== "silent" ? funnelOf(config, port) : null;
}

/** If this computer itself can open the address, and Hwee is what answers there. */
export const opens = (address: string, wait = 10_000): Promise<boolean> => fetch(`${address}/api/login`, { signal: AbortSignal.timeout(wait) }).then((r) => r.json()).then((a) => typeof (a as { passkey?: unknown }).passkey === "boolean").catch(() => false);
