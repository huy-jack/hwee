import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { attempt, call, loadSaved, message, saveSetting } from "./api.ts";
import { useModels } from "./compose.tsx";
import { GitDiff } from "./files.tsx";
import { folderDialog } from "./folder.tsx";
import { Icon } from "./icons.tsx";
import { EFFORTS, fine, joined, KEY, MODES, store, type Options } from "./lib.ts";
import { Markdown } from "./markdown.tsx";
import { Profiles } from "./profiles.tsx";
import { endpointHere, Push } from "./push.tsx";
import { firstFolder, knownFolders, lastPage } from "./route.ts";
import { savedPanel } from "./saved.tsx";
import { get, set, startWith, toast, useApp } from "./state.ts";
import { canTalk, listen, PHONE, talkKey, talkKeyName, talkSends } from "./talk.ts";
import { FIRST_KEY } from "./talkkey.ts";
import type { Profile } from "./types.ts";
import { Usage } from "./usage.tsx";
import { Choice, confirmDialog, OptionList, Soft, useMedia } from "./ui.tsx";

/* The settings page. A choice counts at once: there is no Save button. The look and the Enter key belong to this device, the rest to the server. */
const SECTIONS: Record<string, [name: string, sign: string, note: string, part: () => ReactNode]> = {
  look: ["Look", "eye", "Theme, fonts and sizes", Look], profiles: ["Profiles", "plug", "Claude logins and their folders", Profiles], start: ["New sessions", "plus", "Folder, model and mode", Start], messages: ["Messages", "reply", "Enter key, speech and Run", Messages],
  notifications: ["Notifications", "bell", "What you hear, and when", Notices], sessions: ["Sessions", "side", "Restart, idle time and more", Sessions], usage: ["Usage", "tokens", "Tokens for each session", Usage], security: ["Security and version", "default", "Password and devices", Security],
};
/** `at` is "" on the list of the sections, which only a phone shows alone. */
export function SettingsPage({ at }: { at: string }) {
  const picked = Object.hasOwn(SECTIONS, at), key = picked ? at : "look", [name, , , Part] = SECTIONS[key];
  return <>
    <div className="top"><a className="ico back" href={picked ? "#/settings" : lastPage} aria-label="Back"><Icon name="back" /></a><div className="name"><b className="one">{name}</b><b className="all">Settings</b></div><div id="topaction"><a className="ico shut" href={lastPage} aria-label="Close settings" title="Close (Esc)"><Icon name="close" /></a></div></div>
    <div className={picked ? "settings picked" : "settings"}>
      <nav className="setnav" aria-label="Settings">{Object.entries(SECTIONS).map(([k, [name, sign, note]]) => <a key={k} href={`#/settings/${k}`} aria-current={k === key ? "page" : undefined}><Icon name={sign} /><b>{name}</b><small>{note}</small><Icon name="right" /></a>)}</nav>
      <div className="setbody"><h2>{name}</h2><Part /></div>
    </div>
  </>;
}

type ChipsProps<T> = { label: string; of: readonly (readonly [T, string])[]; value: T; pick: (value: T) => void; note?: string; off?: boolean; /** Shows a colour before the name. */ sample?: string };
/** One choice out of a few, all on the screen. */
export function Chips<T extends string | number>({ label, of, value, pick, note, off, sample }: ChipsProps<T>) {
  return <fieldset className="set" disabled={off}><legend>{label}</legend>{note && <small>{note}</small>}<div className="chips">
    {of.map(([v, text]) => <label key={v}><input type="radio" name={label} data-set={`${label}:${v}`} checked={v === value} onChange={() => pick(v)} />{sample && <i className={`sample ${sample}`} aria-hidden="true" {...{ [`data-${sample}`]: v }} />}<span>{text}</span></label>)}</div></fieldset>;
}
type FieldProps = { label: string; name?: string; note?: string; value: string; pick: (value: string) => void; of: Options };
const Field = ({ label, name, note, value, pick, of }: FieldProps) => <label className="set"><span>{label}</span>{note && <small>{note}</small>}<select aria-label={name} data-set={label} value={value} onChange={(e) => pick(e.target.value)}><OptionList of={of} /></select></label>;
const Flip = ({ sign, label, note, on, pick }: { sign: string; label: string; note: string; on: boolean; pick: (on: boolean) => void }) => <div className="choices set"><Choice sign={sign} label={label} note={note} name={label} on={on} fn={() => pick(!on)} /></div>;

/* ---------- look ---------- */
function Look() {
  const slim = useMedia("(max-width: 800px)"), [, redraw] = useReducer((n: number) => n + 1, 0), black = lookOf("theme") === "black", keys = Object.keys(LOOK) as LookKey[];
  const row = (key: LookKey, more: { note?: string; off?: boolean; sample?: string } = {}) => <Chips label={LOOK[key][0]} of={LOOK[key][1]} value={key === "scheme" && black ? "dark" : lookOf(key)} pick={(v) => { setLook(key, v); redraw(); }} {...more} />;
  return <>
    <small>For this device only.</small><Preview />
    {row("scheme", { off: black, note: black ? "The Black theme is always dark." : "" })}{row("theme", { sample: "theme" })}{row("accent", { sample: "accent", note: "The send button, links and the selected row." })}{row("font")}{row("code")}{row("size")}{row("codesize")}{row("spacing")}
    {!slim && row("width", { note: "The width of the text in a session." })}{row("lines")}{row("motion", { note: "Windows, panels and buttons move a little. A device with less motion set shows none." })}{row("mark", { note: "Each profile has a colour: a dot beside the name and a line on the message box. Choose it in Profiles." })}
    <div className="actions"><button className="btn" type="button" disabled={keys.every((k) => lookOf(k) === lookFirst(k))} onClick={() => { for (const k of keys) setLook(k, null); redraw(); toast("The normal look is back."); }}>Reset look</button></div>
  </>;
}
const PREVIEW = "The page now has **one language**. See the [plan](https://example.com). Tiếng Việt: ưu, ệ, ữ, đ.\n\n```bash\npnpm test --run\n```";
const Preview = () => <div className="preview" aria-hidden="true" inert><div className="user">Fix the sign-up page.</div><Markdown text={PREVIEW} base={null} /><GitDiff text={"@@ -1,2 +1,2 @@\n-const pages = 1;\n+const pages = 2;"} />
  <div className="frame"><div className="box"><span>Message Claude</span><span className="send"><Icon name="up" /></span></div></div></div>;

/* ---------- new sessions ---------- */
const LAST = ["", "The last one used on this device"] as const;
function Start() {
  const p = useApp((s) => s.setPage!.profile), here = useApp((s) => s.profile), all = useApp((s) => s.profiles), s = useApp(() => startWith(p)), models = useModels(s.model || "default", s.folder || firstFolder(p), p);
  const save = (key: string) => (value: string | boolean) => void saveSetting(key, value, p), known = [...new Set([s.folder, ...(p === here ? knownFolders(p) : [firstFolder(p)])].filter(Boolean))];
  return <>
    <Chips label="Profile" of={all.map((x) => [x.id, x.name] as const)} value={p} pick={(v: Profile) => set({ setPage: { ...get().setPage!, profile: v } })} />
    <Field label="Folder" value={s.folder} pick={(f) => { if (f === "+") folderDialog(p, save("folder")); else save("folder")(f); }} of={[LAST, ...known.map((f) => [f, f] as const), ["+", "Another folder…"]]} />
    <Field label="Model" name="Model" value={s.model || "default"} pick={(m) => save("model")(m === "default" ? "" : m)} of={models} />
    <Field label="Effort" name="Effort level" value={s.effort} pick={save("effort")} of={[["", "Default"], ...EFFORTS]} />
    <Field label="Mode" value={s.mode} pick={save("mode")} of={[LAST, ...MODES]} note="What Claude may do without asking you." />
    <Flip sign="branch" label="Own worktree" note="Claude works in a new copy of the project, on its own branch. Only in a Git project." on={s.worktree} pick={save("worktree")} />
  </>;
}

/* ---------- messages ---------- */
/** The key you hold to speak. The button listens for the next key you press. */
function TalkKey() {
  const [key, setKey] = useState(talkKey), [waits, setWaits] = useState(false), [no, setNo] = useState("");
  const save = (k: string) => { store.set("talkkey", k); setKey(k); setNo(""); }, stop = () => { listen(null); setWaits(false); };
  useEffect(() => () => listen(null), []);
  const ask = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (waits) return stop();
    e.currentTarget.focus(); // Safari does not do it by itself, and leaving the button ends the waiting
    setNo(""); setWaits(true);
    listen((found) => { if (found && "no" in found) return setNo(found.no); if (found) save(found.key); stop(); });
  };
  return <div className="set"><span>Key to speak</span><small>For this device only. Hold it, speak, release it. It works while this page is the window in front. Alt, Option or Ctrl alone starts after a moment, because other shortcuts use them too.</small><div className="chips">
      <button className="btn" type="button" data-set="Key to speak" aria-label={waits ? undefined : `Key to speak: ${talkKeyName(key)}. Change it`} onClick={ask} onBlur={stop}>{waits ? "Press the key now… (Esc keeps the old one)" : <>Hold <kbd>{talkKeyName(key)}</kbd></>}</button>
      {!waits && key !== FIRST_KEY && <button className="btn" type="button" onClick={() => save(FIRST_KEY)}>{`Back to ${talkKeyName(FIRST_KEY)}`}</button>}
    </div><small role="status">{no}</small></div>;
}
function TalkEnd({ what }: { what: "key" | "button" }) {
  const [sends, setSends] = useState(talkSends);
  return <Chips label={`When you release the ${what}`} of={[["yes", "Send the message"], ["no", "Only write it down"]]} value={sends ? "yes" : "no"} pick={(v) => { store.set("talksends", v); setSends(v === "yes"); }} note={`For this device only. On the page with all sessions, sending starts a new session.${what === "key" ? " The microphone button never sends." : ""}`} />;
}
function Messages() {
  const phone = useMedia(PHONE), { steps, run, voice } = useApp((s) => s.settings), profiles = useApp((s) => s.profiles), [enter, setEnter] = useState(() => store.get("enter", "send"));
  return <>
    {fine() && <Chips label="Enter key" of={[["send", "Sends the message"], ["line", "Makes a new line"]]} value={enter} pick={(v) => { store.set("enter", v); setEnter(v); }} note={`For this device only. ${enter === "line" ? `${KEY}Enter sends.` : "Shift+Enter makes a new line."}`} />}
    <Chips label="Speech to text" of={[["v3", "Precise"], ["small", "Fast"]]} value={voice} pick={(v) => void saveSetting("voice", v)} note="The model behind the microphone button. English only, and your voice stays on your computer. Fast is about 3 times faster, but can make more mistakes." />
    {fine() ? <><TalkKey /><TalkEnd what="key" /></> : phone && canTalk() && <TalkEnd what="button" />}
    <Chips label="Tool steps" of={[["folded", "Folded"], ["open", "Open"]]} value={steps} pick={(v) => void saveSetting("steps", v)} note="The files Claude read and the commands it ran." />
    <Chips label="The Run button asks first" of={[["risky", "For risky commands"], ["always", "Always"]]} value={run} pick={(v) => void saveSetting("run", v)} note="Risky: it deletes, stops or publishes something. This is a word list, so it can miss one." />
    <div className="set"><span>Saved prompts</span><small>The buttons above an empty message box.</small><div className="chips">{profiles.map(({ id: p, name }) => <button key={p} className="btn" type="button" onClick={async () => { await loadSaved(p); savedPanel(p); }}>{`Edit for ${name}`}</button>)}</div></div>
  </>;
}

/* ---------- notifications ---------- */
function Notices() {
  const { quiet: q, warnAt } = useApp((s) => s.settings), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const time = (key: "from" | "to", label: string) => <label>{label}<input type="time" value={q![key]} required onChange={(e) => {
    const { value } = e.target;
    if (value && value !== q![key === "from" ? "to" : "from"]) void saveSetting("quiet", { ...q, zone, [key]: value }); else toast("The two times must be different."); // the old time comes back
  }} /></label>;
  return <>
    <h3>On this device</h3><div className="set"><Push /></div>
    <h3>On all devices</h3><Chips label="Warn when this much of the 5-hour limit is used" of={[[70, "70%"], [80, "80%"], [90, "90%"], [0, "Never"]]} value={warnAt} pick={(v) => void saveSetting("warnAt", v)} note="Once for each 5 hours." />
    <Flip sign="bell" label="Quiet hours" note="No notifications. What still waits for you is told when they end." on={Boolean(q)} pick={(on) => void saveSetting("quiet", on ? { from: "22:00", to: "07:00", zone } : null)} />
    {q && <div className="times set">{time("from", "From")}{time("to", "Until")}{q.zone !== zone && <small>{`In the time zone ${q.zone}`}</small>}</div>}
  </>;
}

/* ---------- sessions ---------- */
function Sessions() {
  const { reopen, idleHours, days, sessionMemory, guard } = useApp((s) => s.settings), measures = useApp((s) => s.measures);
  return <>
    <Flip sign="reload" label="Open sessions again after a restart" note="They come back by themselves. A session that was working waits for your Continue." on={reopen} pick={(on) => void saveSetting("reopen", on)} />
    <Chips label="Close a session that did nothing for" of={[[0, "Never"], [2, "2 hours"], [6, "6 hours"], [12, "12 hours"], [24, "24 hours"]]} value={idleHours} pick={(v) => void saveSetting("idleHours", v)} note="Only 20 can be open at once. The conversation is saved, and your next message opens it again. A session that waits for its own timer counts as doing nothing." />
    {measures && <><Chips label="Memory for each session" of={[[4, "4 GB"], [6, "6 GB"], [8, "8 GB"], [12, "12 GB"], [0, "No limit"]]} value={sessionMemory} pick={(v) => void saveSetting("sessionMemory", v)} note="When a session with its tests needs more, its biggest command ends and the session says so. The other sessions go on. For sessions that open from now on." />
    <Flip sign="gauge" label="Protect the server" note="Asks before a new session when memory or disk is low, and refuses when almost no memory is left." on={guard} pick={(on) => void saveSetting("guard", on)} /></>}
    <Chips label="Show stopped sessions of the last" of={[[3, "3 days"], [7, "7 days"], [14, "14 days"], [30, "30 days"]]} value={days} pick={(v) => void saveSetting("days", v)} note="Older ones are in the search: “Search all conversations”." />
  </>;
}

/* ---------- security ---------- */
function Security() {
  const send = useRef<HTMLButtonElement>(null), out = useRef<HTMLButtonElement>(null), [version, setVersion] = useState("Loading…");
  useEffect(() => {
    const day = (t: string) => new Date(t).toLocaleDateString([], { dateStyle: "medium" }), moment = (t: number) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    call<{ id: string; date: string; started: number }>("/api/version").then((v) => setVersion(joined(v.id && `Version ${v.id}`, v.date && `made ${day(v.date)}`, `running since ${moment(v.started)}`)), (e) => setVersion(message(e)));
  }, []);
  const change = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, [now, next] = [...form.querySelectorAll("input")].map((i) => i.value);
    void attempt(send.current, async () => { await call("/api/password", { now, next }); form.reset(); toast("The password is changed. Devices that are logged in stay logged in."); });
  };
  const logOut = () => confirmDialog("Log out all other devices?", "They need the password again, and their notifications stop. This device stays logged in.", "Log out the others", () => attempt(out.current, async () => {
    await call("/api/logout-others", { endpoint: await endpointHere() }); toast("All other devices are logged out.");
  }));
  return <>
    <h3>Password</h3><form className="set" onSubmit={change}><label>Current password<input type="password" required autoComplete="current-password" /></label><label>New password<small>At least 8 characters.</small><input type="password" required minLength={8} maxLength={200} autoComplete="new-password" /></label><div className="actions"><button ref={send} className="btn primary" type="submit">Change password</button></div></form>
    <h3>Devices</h3><div className="set"><small>Use this when a phone or a computer is lost.</small><div className="actions"><button ref={out} className="btn bad" type="button" onClick={logOut}>Log out all other devices</button></div></div>
    <h3>Version</h3><Soft>{version}</Soft>
  </>;
}
