import { useEffect, useRef, useState } from "react";
import { attempt, call, clearCatalogs, copyText, message, refreshList } from "./api.ts";
import { plural } from "./lib.ts";
import { nameOf, set, toast, useApp } from "./state.ts";
import type { Detail, LoginCheck, ProfileInfo } from "./types.ts";
import { Choice, closeDialog, confirmDialog, openDialog, Soft } from "./ui.tsx";

/* Settings, Profiles: one login of Claude Code or Codex each, with its own folder. */
const COLOURS: ProfileInfo["colour"][] = ["pink", "teal", "blue", "orange", "purple", "green"];
type Found = { profiles: Detail[]; found: string[] };

export function Profiles() {
  // The list of the page changes when another device adds a profile, so this asks again then.
  const names = useApp((s) => s.profiles.map((p) => p.name).join()), [all, setAll] = useState<Found | null>(null), [problem, setProblem] = useState("");
  const load = () => call<Found>("/api/profiles").then((r) => { setAll(r); setProblem(""); }, (e) => setProblem(message(e)));
  useEffect(() => void load(), [names]);
  const changed = async () => { clearCatalogs(); await refreshList(); await load(); };
  if (!all) return <Soft>{problem || "Loading…"}</Soft>;
  const edit = (p?: Detail, dir?: string) => openDialog(<Edit p={p} dir={dir} done={changed} />);
  return <>
    <small>A profile is one login of Claude Code or Codex with its own folder, so work and private accounts stay apart. The same on every device.</small>
    <ul className="profiles">{all.profiles.map((p) => <Row key={p.id} p={p} only={all.profiles.length === 1} edit={() => edit(p)} done={changed} />)}</ul>
    {all.found.length > 0 && <div className="set"><span>Found on this computer</span><small>Claude Code or Codex uses these folders too.</small><div className="chips">{all.found.map((d) => <button key={d} className="btn" type="button" onClick={() => edit(undefined, d)}>{`Add ${d}`}</button>)}</div></div>}
    <div className="actions"><button className="btn primary" type="button" onClick={() => edit()}>Add a profile</button></div>
  </>;
}
function Row({ p, only, edit, done }: { p: Detail; only: boolean; edit: () => void; done: () => Promise<void> }) {
  const [is, setIs] = useState<LoginCheck | null>(null), again = useRef<HTMLButtonElement>(null), sendsTo = (p.sendsTo ?? []).map(nameOf).join(", ");
  const ask = () => call<LoginCheck>(`/api/profiles/check?profile=${p.id}`).then(setIs, (e) => setIs({ ok: false, text: message(e) }));
  useEffect(() => { setIs(null); void ask(); }, [p.id, p.keys]);
  const remove = () => confirmDialog(`Remove ${p.name}?`, `It is no longer shown here. The folder ${p.dir}, its login and its conversations stay on the computer.`, "Remove", () => attempt(null, async () => { await call("/api/profiles/remove", { id: p.id }); await done(); toast(`${p.name} is removed.`); }));
  return <li data-who={p.colour}>
    <b>{p.name}</b><code>{p.dir}</code>
    <small className={is && !is.ok ? "bad" : undefined} role="status">{is ? is.text : `Asking ${p.agent === "codex" ? "Codex" : "Claude Code"}…`}</small>
    {p.folders.length > 0 && <small>{`Only this profile starts in ${p.folders.join(", ")}`}</small>}
    {sendsTo && <small>{`Its sessions may continue in ${sendsTo}`}</small>}
    {is && !is.ok && (!p.keys || p.agent === "codex") && <div className="how"><small>{`Log in with ${p.agent === "codex" ? "Codex" : "Claude Code"} itself.`} Run this in a terminal on the computer:</small><code>{p.login}</code><button className="btn" type="button" onClick={async () => toast(await copyText(p.login) ? "Copied." : "This browser did not allow the copy.")}>Copy</button></div>}
    <div className="chips"><button className="btn" type="button" aria-label={`Edit ${p.name}`} onClick={edit}>Edit</button>
      {is && !is.ok && <button ref={again} className="btn" type="button" onClick={() => attempt(again.current, ask)}>Check again</button>}
      {!only && <button className="btn" type="button" aria-label={`Remove ${p.name}`} onClick={remove}>Remove</button>}</div>
  </li>;
}
function Edit({ p, dir = "", done }: { p?: Detail; dir?: string; done: () => Promise<void> }) {
  const send = useRef<HTMLButtonElement>(null), guess = dir === "~/.codex" ? "codex" : dir.replace(/^~\/\.claude-?/, "");
  const [name, setName] = useState(p?.name ?? (guess && guess[0].toUpperCase() + guess.slice(1))), [at, setAt] = useState(p?.dir ?? dir), [own, setOwn] = useState(!p && !dir), [codex, setCodex] = useState(p ? p.agent === "codex" : dir === "~/.codex");
  const [folders, setFolders] = useState(p?.folders.join("\n") ?? ""), [colour, setColour] = useState<ProfileInfo["colour"] | undefined>(p?.colour), [keys, setKeys] = useState(p?.keys ?? false);
  const others = useApp((s) => s.profiles).filter((x) => x.id !== p?.id && !x.agent), [sendsTo, setSendsTo] = useState(p?.sendsTo ?? []);
  // The folder follows the name until you write one yourself.
  const write = (v: string, to = codex) => { setName(v); if (own) { const word = v.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("đ", "d").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); setAt(word && (to ? word === "codex" ? "~/.codex" : `~/.codex-${word}` : `~/.claude-${word}`)); } };
  const use = (to: boolean) => { setCodex(to); write(name, to); };
  const save = () => attempt(send.current, async () => {
    const list = folders.split("\n").map((f) => f.trim()).filter(Boolean);
    const { profiles } = await call("/api/profiles/save", { ...(p ? { id: p.id } : { dir: at, ...(codex ? { agent: "codex" } : {}) }), name, folders: list, colour, keys, sendsTo });
    set({ profiles }); closeDialog(); await done();
    toast(p ? "Saved." : `${name.trim()} is added.${list.length ? ` ${plural(list.length, "folder")} belong${list.length === 1 ? "s" : ""} to it.` : ""}`);
  });
  return <form className="profile" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <h3>{p ? `Edit ${p.name}` : "Add a profile"}</h3>
    <label>Name<input value={name} onChange={(e) => write(e.target.value)} required maxLength={40} autoComplete="off" /></label>
    {!p && !dir && <label>Program<select value={codex ? "codex" : "claude"} onChange={(e) => use(e.target.value === "codex")}><option value="claude">Claude Code</option><option value="codex">Codex</option></select></label>}
    <label>{codex ? "Codex folder" : "Claude folder"}<small>{p ? "This stays the same, because its conversations are in it." : codex ? "Hwee makes this folder when you save. Use the login command shown for this profile." : "The login and the conversations of this profile are in it. A new one is made when you log in."}</small>
      <input value={at} onChange={(e) => { setOwn(false); setAt(e.target.value); }} required disabled={Boolean(p)} placeholder={codex ? "~/.codex" : "~/.claude-work"} autoCapitalize="off" autoComplete="off" spellCheck={false} /></label>
    <label>Its project folders<small>One on each line. Sessions in these folders start in this profile only. Can be empty.</small><textarea rows={3} value={folders} onChange={(e) => setFolders(e.target.value)} placeholder="~/dev/work" autoCapitalize="off" spellCheck={false} /></label>
    <fieldset><legend>Colour</legend><small>Shown when the colour mark is on, in Settings, Look.</small><div className="chips">{COLOURS.map((c) => <label key={c}><input type="radio" name="colour" checked={colour === c} onChange={() => setColour(c)} /><i className="sample who" data-who={c} aria-hidden="true" /><span>{c[0].toUpperCase() + c.slice(1)}</span></label>)}</div></fieldset>
    <div className="choices"><Choice sign="default" label={codex ? "Pass OPENAI_… to a custom provider" : "Use an API key or a cloud provider"} name={codex ? "Pass OPENAI_… to a custom provider" : "Use an API key or a cloud provider"} note={codex ? "Only for a provider configured to read these variables. For OpenAI, use codex login --with-api-key with this profile’s CODEX_HOME." : "From the environment of the service (ANTHROPIC_… and CLAUDE_CODE_USE_…), not the login of this profile."} on={keys} fn={() => setKeys(!keys)} /></div>
    {!codex && others.length > 0 && <fieldset><legend>Its sessions may continue in</legend><small>{`For when ${name.trim() || "this account"} is out of its limit. The whole conversation then goes to the organization of that account, with code and command output. This cannot be undone.`}</small>
      <div className="choices">{others.map((o) => <Choice key={o.id} sign="right" label={o.name} name={`Continue in ${o.name}`} on={sendsTo.includes(o.id)} fn={() => setSendsTo(sendsTo.includes(o.id) ? sendsTo.filter((x) => x !== o.id) : [...sendsTo, o.id])} />)}</div></fieldset>}
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button ref={send} className="btn primary" type="submit">{p ? "Save" : "Add"}</button></div>
  </form>;
}
