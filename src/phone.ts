import encode from "qr";
import { LINK_LASTS, newLink, shownLink } from "./phone-link.ts";
import { OS } from "./paths.ts";
import { askTailscale, freePort, opens, type Found } from "./tailscale.ts";

/*
 * `hwee phone`: everything that changes Tailscale, each step after a question. The page only shows this command. A page that could
 * turn the public address on would let every session do it, and "tailscale set --operator" would let every program do it.
 */

export type Want = "public" | "private" | "";
/** What the command uses from outside, so a test can answer. */
export type Io = {
  say: (text?: string) => void; ok: (text: string) => void; bad: (text: string) => void;
  ask: (question: string, normal: string) => Promise<string>;
  /** Runs a program in this terminal: you see its text, and it can ask you something. True when it went well. */ run: (command: string, args: string[]) => Promise<boolean>;
  stop: (text: string) => Error; wait: (ms: number) => Promise<unknown>;
};

const APP_STORE = "https://apps.apple.com/app/tailscale/id1470499037", GOOGLE_PLAY = "https://play.google.com/store/apps/details?id=com.tailscale.ipn";
/** Two rows of dots in each line of text. With its own black and white, or a terminal with a light background shows it the wrong way round. */
export function codeLines(text: string): string[] {
  const dots = encode(text, "raw", { ecc: "low", border: 2 }), lines: string[] = [];
  for (let y = 0; y < dots.length; y += 2) lines.push(`  \u001b[38;2;0;0;0;48;2;255;255;255m${dots[y].map((up, x) => (up ? (dots[y + 1]?.[x] ? "█" : "▀") : dots[y + 1]?.[x] ? "▄" : " ")).join("")}\u001b[0m`);
  return lines;
}
const account = (t: Found) => t.account || (t.network ? `the network ${t.network}` : "the same account");

export async function setUpPhone(port: number, target: string, want: Want, io: Io): Promise<void> {
  const { say, ok, bad, stop } = io, yes = async (question: string, normal = true) => /^y/i.test(await io.ask(question, normal ? "yes" : "no"));
  const fresh = () => askTailscale(port, { fresh: true, wait: 20_000 });
  /** On Linux only the administrator can change Tailscale. */
  const change = (t: Found, args: string[]) => {
    const [command, ...all] = t.app === "linux" && process.getuid?.() ? ["sudo", t.command, ...args] : [t.command, ...args];
    say(`        ${[command, ...all].join(" ")}`);
    return io.run(command, all);
  };
  /** Waits for something that you do in another window. */
  const until = async (good: (t: Found) => boolean, minutes: number): Promise<Found> => {
    for (const end = Date.now() + minutes * 60_000; ; await io.wait(2_000)) { const t = await fresh(); if (good(t) || Date.now() >= end) return t; }
  };

  let now = await fresh();
  if (now.state === "none") now = await install(now);
  ok("Tailscale is installed");
  if (now.state !== "on") now = await turnOn(now);
  ok(`This computer is in Tailscale: ${now.account || now.network || now.name}`);
  if (!now.name) throw stop("Tailscale gave this computer no name. Turn on MagicDNS in https://login.tailscale.com/admin/dns, then run hwee phone again.");
  now = await address(now);
  ending(now);
  await link(now);

  async function install(t: Found): Promise<Found> {
    say("\n  Tailscale connects your own devices with each other. It is free for personal use.");
    if (t.app === "linux") {
      say("  Its official script comes from https://tailscale.com/install.sh and needs your password for this computer (sudo).");
      if (!(await yes("  Install Tailscale with it?"))) throw stop("Nothing was changed. Install it another way: https://tailscale.com/download/linux. Then run hwee phone again.");
      say("        curl -fsSL https://tailscale.com/install.sh | sh");
      await io.run("sh", ["-c", "curl -fsSL https://tailscale.com/install.sh | sh"]);
    } else {
      say(t.app === "mac" ? "  Get the app here: https://tailscale.com/download/mac" : OS === "win32" ? "  Get the app here: https://tailscale.com/download/windows" : "  In WSL, use the Tailscale app of Windows. Get it here: https://tailscale.com/download/windows");
      say("  Install it, open it and log in. Is Tailscale new for you? Then it makes your account.");
      await io.ask("  Press Enter when that is done.", "Enter");
    }
    const after = await fresh();
    if (after.state === "none") throw stop(t.app === "mac" ? "Tailscale was not found. In the app, open Settings and turn on its command line (CLI integration). Then run hwee phone again." : "Tailscale was not found. Install it from https://tailscale.com/download, then run hwee phone again.");
    return after;
  }
  async function turnOn(t: Found): Promise<Found> {
    if (t.app !== "linux") {
      say(`  Open the Tailscale app ${t.app === "mac" ? "of this Mac" : "in Windows"}, log in, and turn it on. This goes on by itself.`);
      t = await until((x) => x.state === "on" || x.state === "approve", 10);
    } else if (t.state === "silent") {
      if (await yes("\n  Tailscale does not answer. Start its service?")) { await change({ ...t, command: "systemctl" }, ["enable", "--now", "tailscaled"]); await io.wait(1_500); t = await fresh(); }
      if (t.state === "silent") throw stop("Tailscale is installed, but it does not answer. Look at: systemctl status tailscaled");
    }
    if (t.app === "linux" && (t.state === "login" || t.state === "stopped")) {
      say(t.state === "login" ? "\n  Tailscale shows a link and a code now. Open one of them and log in. This goes on by itself." : "\n  Tailscale is off. This turns it on.");
      // Its own text stays on the screen: it can ask for something that we do not know.
      await change(t, t.state === "login" ? ["up", "--qr"] : ["up"]);
      t = await until((x) => x.state === "on" || x.state === "approve", 0.25);
    }
    if (t.state === "approve") throw stop("An administrator of your Tailscale network must let this computer in: https://login.tailscale.com/admin/machines. Then run hwee phone again.");
    if (t.state !== "on") throw stop(t.app === "linux" ? "Tailscale is not on yet. Its own text above says why. Then run hwee phone again." : "Tailscale is not on yet. Log in there, then run hwee phone again.");
    return t;
  }

  async function address(t: Found): Promise<Found> {
    if (t.way === "raw") throw stop(`Tailscale Funnel sends the port ${port} on as plain TCP. Hwee cannot see then that somebody comes from the internet, so it takes no password. Stop it with "${t.app === "linux" ? "sudo " : ""}tailscale funnel reset", then run hwee phone again.`);
    // Without a wish, what is there stays. Going private closes the door for a phone that has only a passkey.
    const to: Want = want || (t.way === "off" ? "private" : t.way);
    if (to === t.way) { ok(to === "public" ? "The public address is on. To make it private: hwee phone --private" : "The private address is on. Only your own devices can open it"); return works(t); }
    if (to === "public") {
      say("\n  With a public address your phone needs no app. Everybody on the internet can open the login page.\n  The password does not work there. Only a passkey does: your face, your finger or the PIN of your device.\n  It is the way with more risk: a mistake in Hwee is then open to everybody. Keep Hwee up to date.\n  The private address is the one we recommend.");
      if (!(await yes("  Turn the public address on?", false))) throw stop("Nothing was changed. For an address that only your own devices can open, run: hwee phone");
    } else if (t.way === "public") {
      say("\n  Then only devices with Tailscale can open Hwee. A phone without the Tailscale app cannot.");
      if (!(await yes("  Make the address private?"))) throw stop("Nothing was changed.");
    }
    if (t.way === "off") {
      say(`\n  The address needs a certificate, and the name of this computer then stands in a public list:\n  ${t.name}`);
      if (!(await yes("  Is that name fine?"))) throw stop(`Nothing was changed. Choose another name for this computer in https://login.tailscale.com/admin/machines, then run hwee phone${want ? ` --${want}` : ""} again.`);
    }
    const free = freePort(t.config, t.name, port);
    if (!free) throw stop("Other programs use all three addresses that Tailscale has for this computer. Look at: tailscale serve status");
    if (free !== 443) say(`  Another program has the normal address, so Hwee gets the port ${free}.`);
    const args = [to === "public" ? "funnel" : "serve", "--bg", ...(free === 443 ? [] : [`--https=${free}`]), target];
    const isOn = (x: Found) => x.way === to;
    if (t.app === "windows") {
      say(`\n  ${OS === "win32" ? "Run this in another PowerShell window" : "Run this in PowerShell in Windows"}. This goes on by itself:\n\n        tailscale ${args.join(" ")}\n`);
      t = await until(isOn, 10);
    } else {
      say("\n  Does Tailscale show a link now? Open it and allow what it asks. This goes on by itself.");
      await change(t, args);
      t = await until(isOn, 0.1);
    }
    if (!isOn(t)) throw stop(`Tailscale did not turn the ${to} address on. Its own text above says why. Then run hwee phone${want ? ` --${want}` : ""} again.`);
    ok(`The ${to} address is on`);
    return works(t);
  }
  /** The first time, Tailscale gets the certificate now, and that takes a moment. */
  async function works(t: Found): Promise<Found> {
    if (t.app === "windows" && OS !== "win32") { say(`        ${t.address}`); return t; }
    let good = await opens(t.address, 30_000);
    for (let i = 0; !good && i < 5; i++) { await io.wait(3_000); good = await opens(t.address, 15_000); }
    if (good) ok(`${t.address} answers`);
    else bad(`${t.address} does not answer on this computer yet. The first time it can take some minutes`);
    if (t.way === "public") say("        A new public address can need up to 10 minutes before a phone can open it.");
    return t;
  }
  function ending(t: Found): void {
    const days = t.ends === null ? Infinity : Math.ceil((t.ends - Date.now()) / 86_400_000);
    if (days > 14) return;
    bad(`In ${days} ${days === 1 ? "day" : "days"} the Tailscale login of this computer ends, and your devices cannot open Hwee then`);
    say("        Open https://login.tailscale.com/admin/machines, press the three dots beside this computer, and choose Disable key expiry.");
  }

  async function link(t: Found): Promise<void> {
    if (t.way === "private") {
      say(`\n  Your phone needs the Tailscale app too, logged in with ${account(t)}.`);
      if (!(await yes("  Is it on your phone, and is it on?"))) {
        const android = /^a/i.test(await io.ask("  iPhone or Android?", "iPhone")), store = android ? GOOGLE_PLAY : APP_STORE;
        say(`\n  Scan this with the camera of your phone:\n`); for (const l of codeLines(store)) say(l);
        say(`  ${store}\n\n  Install the app, log in with ${account(t)}, and allow the VPN.`);
        await io.ask("  Press Enter when that is done.", "Enter");
      }
    }
    const { link: secret, made } = newLink(t.address, "");
    say("\n  Now scan this with the camera of your phone. It logs the phone in, so show it to nobody else.\n"); for (const l of codeLines(secret)) say(l);
    say(`  ${secret}\n\n  It works once, for 10 minutes. This waits for your phone. Ctrl+C ends the waiting.`);
    for (;;) {
      await io.wait(1_500);
      const s = shownLink("terminal");
      if (s?.made !== made) return say("\n  hwee phone runs somewhere else too, and made a newer code. This one does not work any more.");
      if (s.came) { say(); return ok(`${s.came.name} is logged in. Go on there: it shows you the next steps`); }
      if (!s.left || Date.now() - made > LINK_LASTS) return bad("The 10 minutes are over. For a new code, run hwee phone again");
    }
  }
}
