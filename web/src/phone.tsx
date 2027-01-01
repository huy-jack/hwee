import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { attempt, call, copyText, message } from "./api.ts";
import { awakeOf } from "./awake.tsx";
import { isNew } from "./first.tsx";
import { Icon } from "./icons.tsx";
import { Code } from "./invite.tsx";
import { ago, plural, store } from "./lib.ts";
import { comeIn, endOffer, enter, logInWithPasskey } from "./login.tsx";
import { hasNews } from "./news.tsx";
import { isBlocked, pushKey, turnOnPush } from "./push.tsx";
import { set, toast, useApp } from "./state.ts";
import { Command, CopyButton, ErrorLine, Soft, useMedia } from "./ui.tsx";

/* Hwee on your phone: the steps on the computer, the steps on the phone, and the page in the settings that says if all of it still works. */

type Tailscale = { app: "linux" | "windows" | "mac"; state: "none" | "silent" | "login" | "approve" | "stopped" | "on"; account: string; network: string; name: string; way: "off" | "private" | "public" | "raw"; address: string; ends: number | null; soon: boolean; peers: { id: string; name: string; os: string }[] };
type Device = { id: string; name: string; here: boolean; passkey: boolean; hears: boolean; seen: number };
type Phone = {
  tailscale: Tailscale; /** If the computer itself can open the address. Null: not looked yet. */ tried: { ok: boolean | null; at: number }; /** This page came over the open internet. */ open: boolean; /** The clock of the server. */ now: number; /** How many passkeys there are. */ keys: number; /** A version of Hwee that is newer than this one, or "". One that you skipped counts too. */ newer: string;
  link: { made: number; left: number } | null; /** The last device that used a code. */ came: { name: string; at: number; /** Opened from the Home Screen. */ app: boolean; /** The login that gets notifications, or "". */ hears: string } | null;
  devices: Device[];
};
/** Asks again and again while you look: you do things in a terminal and on a phone, and this page goes on by itself. */
function usePhone(every: number): [Phone | null, string, () => Promise<void>] {
  const [now, setNow] = useState<Phone | null>(null), [error, setError] = useState("");
  const load = async () => { try { setNow(await call<Phone>("/api/phone")); setError(""); } catch (e) { setError(message(e)); } };
  useEffect(() => { void load(); const back = () => { if (!document.hidden) void load(); }, timer = setInterval(back, every); document.addEventListener("visibilitychange", back); return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); }; }, [every]);
  return [now, error, load];
}
const isApple = (name: string) => /^(iPhone|iPad)/.test(name), kindOf = (name: string) => name.split(",")[0], days = (t: number) => plural(Math.max(0, Math.ceil(t / 86_400_000)), "day");
const Row = ({ good, name, note, children }: { /** Null: it is not there yet. */ good: boolean | null; name: string; note?: ReactNode; children?: ReactNode }) => <li><Icon name={good === null ? "doing" : good ? "yes" : "alert"} /><span><b>{name}</b>{note && <small>{note}</small>}</span>{children}</li>;

/* ---------- the steps on the computer ---------- */
type At = "choose" | "computer" | "app" | "scan" | "done";
type Kind = "iPhone" | "Android" | "Laptop";
const APPS: Record<Kind, string> = { iPhone: "https://apps.apple.com/app/tailscale/id1470499037", Android: "https://play.google.com/store/apps/details?id=com.tailscale.ipn", Laptop: "https://tailscale.com/download" };
/** Where to begin. What is set up already is not asked again. */
const first = (p: Phone, open: boolean): At => (p.tailscale.state !== "on" || p.tailscale.way !== (open ? "public" : "private") ? "computer" : open ? "scan" : "app");

function Guide({ now, load, close }: { now: Phone; load: () => Promise<void>; /** Missing when there is nothing to go back to. */ close?: () => void }) {
  const t = now.tailscale, [open, setOpen] = useState(t.way === "public"), [at, setAt] = useState<At>(() => (t.way === "public" || t.way === "private" ? first(now, t.way === "public") : "choose")), [since, setSince] = useState(now.now), came = now.came && now.came.at >= since ? now.came : null;
  // The terminal shows a code too, so a device can come in at each step.
  useEffect(() => { if (came) setAt("done"); }, [came?.at]);
  // The command is done.
  const ready = at === "computer" && first(now, open) !== "computer";
  useEffect(() => { if (ready) setAt(first(now, open)); }, [ready]);
  const number = { choose: 1, computer: 1, app: 2, scan: 2, done: 3 }[at], again = () => { setSince(now.now); setAt(first(now, open)); };
  return <section className="addphone">
    <ol className="path" aria-label="Steps">{["Your computer", "Your device", "Ready"].map((name, i) => <li key={name} className={i + 1 < number || at === "done" ? "done" : i + 1 === number ? "now" : undefined} aria-current={i + 1 === number ? "step" : undefined}><i>{i + 1 < number || at === "done" ? <Icon name="check" /> : i + 1}</i>{name}</li>)}</ol>
    {at === "choose" ? <Choose back={close} pick={(wants) => { setOpen(wants); setAt(first(now, wants)); }} />
      : at === "computer" ? <Computer t={t} open={open} back={() => setAt("choose")} />
      : at === "app" ? <App now={now} back={() => setAt("choose")} next={() => setAt("scan")} />
      : at === "scan" ? <Scan now={now} load={load} back={() => setAt(open ? "choose" : "app")} />
      : <Done came={came ?? now.came!} close={close ?? (() => { location.hash = "#/"; })} again={again} />}
  </section>;
}
const Head = ({ title, children }: { title: string; children: ReactNode }) => <><h3 className="headline">{title}</h3><Soft>{children}</Soft></>;
function Choose({ pick, back }: { pick: (open: boolean) => void; back?: () => void }) {
  return <><Head title="Who can open the login page?">You can change this later. Are you not sure? Take the first one.</Head>
    <div className="ways">
      <button type="button" onClick={() => pick(false)}><b><Icon name="lock" />Only my devices</b><em>Recommended</em><span>You install the Tailscale app on your phone. It is free for personal use. Nobody else can open the login page.</span><small>Two scans. The app must be on when you use Hwee.</small></button>
      <button type="button" onClick={() => pick(true)}><b><Icon name="web" />Any browser, no app</b><em className="risk">More risk</em><span>You install nothing on your phone. You log in with your face, your finger or your PIN.</span><small>One scan. Everybody on the internet can open the login page, so a mistake in Hwee is open to everybody. Keep Hwee up to date. The password does not work there.</small></button>
    </div>
    {back && <div className="actions"><button className="btn" type="button" onClick={back}>Back</button></div>}</>;
}
/** Each line says only what was looked at. */
function Computer({ t, open, back }: { t: Tailscale; open: boolean; back: () => void }) {
  const here = t.state !== "none", on = t.state === "on", there = on && t.way === (open ? "public" : "private");
  const lines: [good: boolean, name: string, note: string][] = [
    [here, "Tailscale is installed", ""],
    [on, "The computer is in Tailscale", on ? t.account || t.network : t.state === "approve" ? "An administrator of your network must let it in" : t.state === "stopped" ? "Tailscale is off" : t.state === "silent" ? "Tailscale does not answer" : ""],
    [there, open ? "The public address is on" : "The private address is on", there ? t.name : t.way === "raw" ? "Another way of Funnel is on that Hwee cannot protect" : open && on ? "After that, it can take 10 minutes until a phone can open it" : ""],
  ];
  const at = lines.findIndex(([good]) => !good);
  return <><Head title="Run this command on the computer with Hwee">In a terminal. It helps you with Tailscale and asks before each change. This page goes on by itself.</Head>
    <div className="runit"><code>{open ? "hwee phone --public" : t.way === "public" ? "hwee phone --private" : "hwee phone"}</code><CopyButton text={() => (open ? "hwee phone --public" : t.way === "public" ? "hwee phone --private" : "hwee phone")} /></div>
    <ul className="health" role="status">{lines.map(([good, name, note], i) => <Row key={name} good={good ? true : null} name={name} note={note || (i === at ? "Not yet" : "")} />)}</ul>
    <div className="actions"><button className="btn" type="button" onClick={back}>Back</button></div></>;
}
function App({ now, back, next }: { now: Phone; back: () => void; next: () => void }) {
  const { account, network, peers } = now.tailscale, [kind, setKind] = useState<Kind>("iPhone"), [before] = useState(() => new Set(peers.map((p) => p.id))), fresh = peers.filter((p) => !before.has(p.id)).at(-1);
  return <><Head title="Get the Tailscale app on your device">{kind === "Laptop" ? "Open the address on the laptop." : "Point the camera of your phone at the code."}</Head>
    <div className="chips kinds" role="group" aria-label="Your device">{(Object.keys(APPS) as Kind[]).map((k) => <label key={k}><input type="radio" name="device" checked={k === kind} onChange={() => setKind(k)} /><span>{k}</span></label>)}</div>
    <div className="scan">{kind !== "Laptop" && <Code text={APPS[kind]} label={`QR code of Tailscale for ${kind}`} />}
      <div><ol className="how"><li>{kind === "Laptop" ? <>Get it from <a href={APPS.Laptop} target="_blank" rel="noreferrer">tailscale.com/download</a>.</> : "Install the app and open it."}</li><li>{account ? <>Log in with the same account as here: <b>{account}</b></> : network ? <>Log in, and choose the network <b>{network}</b></> : "Log in with the same account as here."}</li><li>{kind === "Laptop" ? "Turn it on." : "Allow the VPN, and leave it on."}</li></ol>
        {/* Only a sign: in the network of a company, that can be the device of somebody else. */}
        <p className="state" role="status">{fresh ? <><Icon name="yes" />{`New in your network: ${fresh.name || fresh.os}`}</> : <small>Is it there already? Then go on.</small>}</p></div></div>
    <div className="actions"><button className="btn" type="button" onClick={back}>Back</button><button className="btn primary" type="button" onClick={next}>It has Tailscale</button></div></>;
}
function Scan({ now, load, back }: { now: Phone; load: () => Promise<void>; back: () => void }) {
  const [mine, setMine] = useState<{ link: string; made: number } | null>(null), [error, setError] = useState(""), begun = useRef(false);
  const make = async () => { setError(""); setMine(null); try { const fresh = await call<{ link: string; made: number }>("/api/phone/new", {}); await load(); setMine(fresh); } catch (e) { setError(message(e)); } };
  useEffect(() => { if (!begun.current) { begun.current = true; void make(); } }, []);
  const { link, tried, tailscale } = now, left = mine && link?.made === mine.made ? link.left : null, over = mine !== null && !left;
  return <><Head title="Scan this to open Hwee">Your device then logs in with your face, your finger or your PIN. You type no password.</Head>
    {error ? <ErrorLine>{error}</ErrorLine> : over ? <p className="state warn"><Icon name="alert" />This code does not work any more.</p> : mine && <div className="scan"><Code text={mine.link} label="QR code that opens Hwee on your device" />
      <div><p>It works once, for 10 minutes. Show it only to your own device: who scans it is logged in.</p><p className="soft">On a laptop? Copy the link and open it there.</p><CopyButton text={() => mine.link} label="Copy the link" />
        <p className="state" role="status"><Icon name="doing" />{`Waiting for your device. ${plural(Math.ceil((left ?? 0) / 60_000), "minute")} left.`}</p>
        {tailscale.way === "public" && <Soft>Does the page not open on the phone? A new public address can need 10 minutes. The code can be made again.</Soft>}
        {tailscale.way === "private" && tried.ok === false && <Soft>The computer cannot open its own address yet. A new address can need some minutes.</Soft>}</div></div>}
    {/* A code that nobody needs must not stay good for 10 minutes. */}
    <div className="actions"><button className="btn" type="button" onClick={() => { void call("/api/phone/cancel", {}).catch(() => {}); back(); }}>Back</button>{(error || over) && <button className="btn primary" type="button" onClick={(e) => attempt(e.currentTarget, make)}>Make a new code</button>}</div></>;
}
const sendTest = (button: HTMLButtonElement, login: string) => attempt(button, async () => { await call("/api/push/test", { login }); toast("Sent. It arrives in a few seconds."); });
function Done({ came, close, again }: { came: NonNullable<Phone["came"]>; close: () => void; again: () => void }) {
  const kind = kindOf(came.name), apple = isApple(came.name), ready = Boolean(came.hears) && (!apple || came.app);
  return <><Head title={ready ? `Your ${kind} is ready` : `Your ${kind} is logged in`}>{ready ? "It tells you when a session needs you." : `Go on there: it shows you the next step. You can close this page.`}</Head>
    <ul className="health" role="status"><Row good name="Logged in with a passkey" note={came.name} />
      {apple && <Row good={came.app || null} name="Hwee is on the Home Screen" note={came.app ? "" : "Not yet. Notifications work only from there"} />}
      <Row good={came.hears ? true : null} name="Notifications are on" note={came.hears ? "" : "Not yet"} /></ul>
    <div className="actions"><button className="btn" type="button" onClick={again}>Add another device</button>{came.hears && <button className="btn" type="button" onClick={(e) => void sendTest(e.currentTarget, came.hears)}>Send a test</button>}<button className="btn primary" type="button" onClick={close}>Done</button></div></>;
}

/* ---------- Settings, Phone and devices ---------- */
/** One thing at a time, the worst first, each with what to do. */
function Trouble({ now }: { now: Phone }) {
  const { app, state, way, soon, ends, address } = now.tailscale, mode = useApp((s) => s.settings.updates);
  const updates = <div className="actions"><a className="btn" href="#/settings/updates">Open Updates</a></div>;
  const show = (bad: boolean, title: string, text: ReactNode, what: ReactNode) => <section className={bad ? "newer trouble critical" : "newer trouble"}><h4><Icon name="alert" />{title}</h4><p>{text}</p>{what}</section>;
  if (way === "raw") return show(true, "The password is off", "Tailscale Funnel sends the port of Hwee on as plain TCP, so Hwee cannot see who comes from the internet. Until that Funnel is off, nobody can log in with the password. Stop it with this command on the computer. Then run hwee phone.", <Command text={`${app === "linux" ? "sudo " : ""}tailscale funnel reset`} />);
  if (address && state !== "on") return show(true, "Your devices cannot open Hwee now", state === "login" ? "The Tailscale login of the computer ended. Run this command there:" : "Tailscale is off on the computer. Run this command there:", <Command text="hwee phone" />);
  if (way === "public" && now.newer) return show(true, `Hwee ${now.newer} is out, and this one is on the internet`, "Everybody on the internet can open the login page. A mistake that the new version fixes is open to all of them. Update now, or make the address private until you do.", updates);
  if (soon && ends) return show(false, `In ${days(ends - now.now)} your devices stop opening Hwee`, <>The Tailscale login of the computer ends then. To keep it, open your <a href="https://login.tailscale.com/admin/machines" target="_blank" rel="noreferrer">Tailscale machines</a>, press the three dots beside <b>{now.tailscale.name.split(".")[0]}</b>, and choose <b>Disable key expiry</b>.</>, null);
  if (way === "public" && !now.keys) return show(false, "Nobody can log in at the public address", "Only a passkey works there, and you have none. Add a device to make one.", null);
  if (way === "public" && mode === "off") return show(false, "Nobody tells you about a new version", "Hwee does not look for new versions, and everybody on the internet can open the login page. In Updates, choose Tell me or Automatic.", updates);
  if (address && now.tried.ok === false) return show(false, "The address does not answer", "The computer cannot open its own address. A new address can need some minutes. Does it stay like this? Then run this command:", <Command text="hwee doctor" />);
  return null;
}
export function PhoneSettings() {
  const [adds, setAdds] = useState(false), [quick, setQuick] = useState(true), [now, error, load] = usePhone(quick ? 2_500 : 20_000), mode = useApp((s) => s.settings.updates), stays = useApp((s) => s.settings.awake), awake = useApp((s) => s.awake), sleeps = awakeOf({ settings: useApp((s) => s.settings), awake });
  // Nothing is set up: the steps begin by themselves, and then stay until the end.
  const bare = now !== null && !now.open && now.tailscale.way === "off" && now.devices.length < 2, guided = adds || bare;
  useEffect(() => { if (bare) setAdds(true); }, [bare]);
  useEffect(() => setQuick(guided), [guided]);
  if (!now) return error ? <ErrorLine>{error}</ErrorLine> : <Soft>Loading…</Soft>;
  const add = () => setAdds(true), { address, way } = now.tailscale;
  if (guided) return <Guide now={now} load={load} close={bare ? undefined : () => setAdds(false)} />;
  return <>
    {error && <ErrorLine>{error}</ErrorLine>}<Trouble now={now} />
    <div className="set">{way === "raw" ? <small>First stop this Funnel. Then you can add a device.</small> : now.open ? <small>To add a device, open Hwee on your computer. Or turn on Tailscale on this device and come back here.</small> : <div className="actions"><button className="btn primary" type="button" onClick={add}>Add a device</button></div>}</div>
    <h3>How your devices open Hwee</h3>
    <ul className="health">
      {way === "raw" ? <Row good={false} name="Tailscale Funnel, as plain TCP" note="Everybody on the internet can reach Hwee, so the password is off" /> : address ? <Row good={now.tailscale.state === "on"} name={address.replace("https://", "")} note={way === "public" ? "Everybody on the internet can open the login page. Only a passkey logs in there" : "Only your own devices with Tailscale can open it"} /> : <Row good={null} name="No address yet" note="Only this computer, or a device with SSH, can open Hwee" />}
      {address && now.tried.ok !== null && <Row good={now.tried.ok} name={now.tried.ok ? "The address answers" : "The address does not answer"} note={`The computer looked ${ago(now.tried.at) === "now" ? "just now" : `${ago(now.tried.at)} ago`}`} />}
      <Row good={stays && awake?.state === "on" && !awake.partly ? true : stays && sleeps.level ? false : null} name={!stays ? "The computer can go to sleep" : awake?.state === "on" ? "The computer stays awake" : sleeps.title} note={stays ? sleeps.text : "Then no device can open Hwee"}>{(!stays || sleeps.level) && <a className="btn" href="#/settings/awake">{stays ? "Look" : "Keep awake"}</a>}</Row>
    </ul>
    {way === "public" && mode === "tell" && !now.newer && <div className="set"><small>With a public address, a new version should not wait for you. In <a href="#/settings/updates">Updates</a>, with Automatic Hwee updates by itself when the version is 3 days old, no session works, and no open session has to restart. Else it tells you here.</small></div>}
    {address && !now.open && <details className="set"><summary>{way === "public" ? "Make it private" : "Open it without an app on the phone"}</summary><small>{way === "public" ? "Then only devices with the Tailscale app can open Hwee. Run this in a terminal on the computer. It asks first." : "Then everybody on the internet can open the login page, and only a passkey logs in there. A mistake in Hwee is then open to everybody, so keep Hwee up to date. Run this in a terminal on the computer. It asks first."}</small><Command text={way === "public" ? "hwee phone --private" : "hwee phone --public"} /></details>}
    <h3>Your devices</h3>
    <ul className="health">{now.devices.map((d) => <Row key={d.id} good={d.hears || null} name={kindOf(d.name)} note={[d.here && "This device", d.name.split(", ")[1], d.passkey ? "logged in with a passkey" : "logged in with the password", d.hears ? "notifications are on" : isApple(d.name) && !d.name.endsWith(", app") ? "notifications work only in the Home Screen app" : "notifications are off", !d.here && (ago(d.seen) === "now" ? "used now" : `used ${ago(d.seen)} ago`)].filter(Boolean).join(", ")}>
      {d.hears ? <button className="btn" type="button" aria-label={`Send a test to ${d.name}`} onClick={(e) => void sendTest(e.currentTarget, d.id)}>Send a test</button> : d.here && <a className="btn" href="#/settings/notifications">Turn on notifications</a>}</Row>)}</ul>
    <div className="set"><small>Is a device lost? Log it out and remove its passkey in <a href="#/settings/security">Security</a>.</small></div>
  </>;
}

/* ---------- once, above the list on a computer ---------- */
const SHOWN = "phoneoffer";
export function PhoneOffer() {
  const [shown, setShown] = useState(false), login = useApp((s) => s.login), other = useApp((s) => s.offer || isNew(s) || hasNews(s)), loaded = useApp((s) => s.listLoaded), wide = useMedia("(min-width: 801px)");
  // An https address means that it is done already.
  useEffect(() => {
    if (login || !loaded || !wide || location.protocol === "https:" || store.get(SHOWN, "") === "no") return;
    let here = true;
    void call<Phone>("/api/phone").then((p) => { if (here) setShown(p.tailscale.way === "off" && p.devices.length < 2); }, () => {});
    return () => { here = false; };
  }, [login, loaded, wide]);
  const end = () => { store.set(SHOWN, "no"); setShown(false); };
  return shown && !login && !other && wide && <section id="phoneoffer" className="newer" aria-labelledby="phoneoffer-title"><h4 id="phoneoffer-title">Use Hwee on your phone too?</h4>
    <p>Answer Claude from everywhere, and hear when it needs you. You also find it in Settings, Phone and devices.</p>
    <div className="actions"><button className="btn" type="button" onClick={end}>Not now</button><button className="btn primary" type="button" onClick={() => { end(); location.hash = "#/settings/phone"; }}>Show me how</button></div></section>;
}

/* ---------- the steps on the phone ---------- */
const APPLE = isApple(navigator.userAgent.match(/iPhone|iPad/)?.[0] ?? (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 ? "iPad" : ""));
const Screen = ({ step, title, children }: { step: string; title: string; children: ReactNode }) => <section className="form enter" aria-live="polite"><img src="/icon.svg" alt="" width="44" height="44" />{step && <small className="step">{step}</small>}<h1>{title}</h1>{children}</section>;

/** Opened with the code. The first look does not use it up. */
export function PhonePage({ token }: { token: string }) {
  const button = useRef<HTMLButtonElement>(null), [step, setStep] = useState<"" | "ready" | "again" | "has" | "dead">("");
  useEffect(() => { call("/api/phone/ask", { token }).then(() => setStep("ready"), (e) => setStep(e.status === 403 ? "dead" : "ready")); }, []);
  const add = () => attempt(button.current, async () => {
    try {
      const answer = await startRegistration({ optionsJSON: await call("/api/phone/ask", { token }) });
      await call("/api/phone/add", { token, answer });
    } catch (e) {
      const { status, name } = e as { status?: number; name?: string };
      if (status === 403) return setStep("dead");
      // For example from your other Apple devices. The browser wants a new tap before it asks again.
      if (name === "InvalidStateError") return setStep("has");
      setStep("again"); throw name === "NotAllowedError" || name === "AbortError" ? new Error("Nothing was saved. Try again.") : e;
    }
    endOffer(); await comeIn(true);
  });
  const copy = async () => toast(await copyText(`${location.origin}/#/phone/${token}`) ? "Copied. Paste it in Safari or Chrome." : "Could not copy. Scan the code again with the camera."), can = browserSupportsWebAuthn();
  const of = APPLE ? "Step 1 of 4" : "Step 1 of 2";
  if (!step) return null;
  if (step === "dead") return <Screen step="" title="This code does not work"><p>It was used already, or it is too old. Make a new one on your computer.</p>{can && <button ref={button} className="btn" type="button" onClick={() => void attempt(button.current, () => logInWithPasskey())}>Log in with a passkey</button>}</Screen>;
  if (!can) return <Screen step={of} title="Open this in your browser"><p>Here you cannot log in with your face or your finger. Copy the link and open it in Safari or Chrome.</p><button className="btn primary" type="button" onClick={() => void copy()}>Copy the link</button></Screen>;
  if (step === "has") return <Screen step={of} title="This device knows Hwee already"><p>It has a passkey for this address. Log in with it.</p><button ref={button} className="btn primary" type="button" onClick={() => void attempt(button.current, () => logInWithPasskey(token))}>Log in</button></Screen>;
  return <Screen step={of} title="Log in with your face, finger or PIN"><p>This device then keeps a passkey for Hwee. You need no password here.</p><button ref={button} className="btn primary" type="button" onClick={() => void add()}>Go on</button>
    {step === "again" && <><button className="btn" type="button" onClick={() => void copy()}>Copy the link</button><small>Does it not work here? Copy the link and open it in Safari or Chrome.</small></>}</Screen>;
}

/** What comes after the login. Worked out from this device, not saved: the app on the Home Screen of an iPhone knows nothing of Safari. */
export function nextStep(link: boolean, installed: boolean): "home" | "bell" | "" {
  if (link && APPLE && !installed) return "home";
  return (link || (APPLE && installed)) && !isBlocked() && Notification.permission === "default" && store.get("belloffer", "") !== "no" ? "bell" : "";
}
export const isPhoneApp = (installed: boolean) => APPLE && installed;
export function NextStep({ step }: { step: "home" | "bell" }) {
  const button = useRef<HTMLButtonElement>(null), [no, setNo] = useState(false), [key, setKey] = useState(""), done = () => { store.set("belloffer", "no"); set({ setup: "" }); void enter(); };
  useEffect(() => { if (step === "bell") void pushKey().then(setKey, () => {}); }, [step]);
  if (step === "home") return <Screen step="Step 2 of 4" title="Put Hwee on your Home Screen"><p>On an iPhone or iPad, notifications work only from there.</p>
    <ol className="taps"><li><Icon name="share" /><span>Tap <b>Share</b>. No such button? Tap the three dots first.</span></li><li><Icon name="fileadd" /><span>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</span></li><li><img src="/icon.svg" alt="" width="24" height="24" /><span>Open <b>Hwee</b> from your Home Screen.</span></li></ol>
    <button className="btn" type="button" onClick={() => { set({ setup: "" }); void enter(); }}>Not now</button></Screen>;
  const turnOn = () => attempt(button.current, async () => { if (!(await turnOnPush(key || await pushKey()))) return setNo(true); done(); toast("This device is ready."); });
  return <Screen step={APPLE ? "Step 4 of 4" : "Step 2 of 2"} title="Hear when Claude needs you"><p>{no ? "Notifications are blocked for this page. You can allow them later in the settings of this device." : "You get one notification when a session waits for your answer. It shows the name of the session, not the request."}</p>
    {!no && <button ref={button} className="btn primary" type="button" onClick={() => void turnOn()}>Turn on notifications</button>}<button className={no ? "btn primary" : "btn"} type="button" onClick={done}>{no ? "Go on" : "Not now"}</button></Screen>;
}
