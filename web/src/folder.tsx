import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, message } from "./api.ts";
import { Icon } from "./icons.tsx";
import { fine, joined, plural } from "./lib.ts";
import type { FolderLook, Profile } from "./types.ts";
import { closeDialog, ErrorLine, openDialog, Soft } from "./ui.tsx";

/** Asks for a folder on the computer. `done` gets one that is there and that this profile may use, as "~/dev/shop". */
export const folderDialog = (p: Profile, done: (folder: string) => void) => openDialog(<PickFolder p={p} done={done} />);

/** Write a path or walk through the folders. The keys are those of the W3C "combobox"; Tab completes a name, as in the terminal. */
function PickFolder({ p, done }: { p: Profile; done: (folder: string) => void }) {
  const [text, setText] = useState("~/"), [look, setLook] = useState<(FolderLook & { of: string }) | null>(null), [error, setError] = useState(""), [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), turn = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const now = look?.of === text ? look : null, rows = look ? [...(look.up ? [{ path: look.up, name: "Up", git: false, owner: "", up: true }] : []), ...look.folders.map((f) => ({ ...f, up: false }))] : [];

  /** Null when it failed, or when something newer was asked. */
  const ask = async (of: string): Promise<FolderLook | null> => {
    clearTimeout(timer.current);
    const mine = ++turn.current;
    try {
      const r = await call<FolderLook>(`/api/folders?profile=${p}&path=${encodeURIComponent(of)}`);
      if (mine !== turn.current) return null;
      setLook({ ...r, of }); setError(""); setActive(r.state === "part" ? 0 : -1); // Enter takes the first one only when what you wrote is not a folder itself
      return r;
    } catch (e) { if (mine === turn.current) setError(message(e)); return null; }
  };
  useEffect(() => { input.current!.setSelectionRange(2, 2); void ask(text); return () => { turn.current++; clearTimeout(timer.current); }; }, []);
  useLayoutEffect(() => { list.current!.scrollTop = 0; }, [look]);
  useLayoutEffect(() => { document.getElementById(`folder-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const write = (to: string) => { setText(to); setActive(-1); turn.current++; clearTimeout(timer.current); timer.current = setTimeout(() => void ask(to), 120); };
  const open = (path: string) => { const to = `${path}/`; setText(to); setActive(-1); void ask(to); if (fine()) input.current!.focus(); };
  const complete = async () => { const first = (now ?? (await ask(text)))?.folders[0]; if (first) open(first.path); };
  const use = async () => { const r = now ?? (await ask(text)); if (r?.state === "ok") { closeDialog(); done(r.path); } };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { if (rows.length) setActive(active < 0 ? (step > 0 ? 0 : rows.length - 1) : (active + step + rows.length) % rows.length); }
    else if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && rows[active]) open(rows[active].path);
    else if (e.key === "Tab" && !e.shiftKey && !error && !text.endsWith("/") && (!now || now.folders.length)) void complete(); // with nothing to complete, Tab goes to the buttons
    else return;
    e.preventDefault();
  };
  return <form className="folders" onSubmit={(e) => { e.preventDefault(); void use(); }}>
    <h3>Choose a folder</h3><Soft>Write a path, or open the folders below. It must be inside your home folder on the computer.</Soft>
    <input ref={input} value={text} onChange={(e) => write(e.target.value)} onKeyDown={onKeyDown} aria-label="Folder" autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={1000}
      role="combobox" aria-expanded={rows.length > 0} aria-controls="folders" aria-autocomplete="list" aria-activedescendant={rows[active] ? `folder-${active}` : undefined} aria-describedby="folder-is" aria-invalid={now?.state === "no"} />
    <div id="folder-is" role="status">{error ? <ErrorLine>{error}</ErrorLine> : look?.state === "no" ? <ErrorLine>{look.say}</ErrorLine> : <Soft>{look?.say ?? "Loading…"}</Soft>}</div>
    <div id="folders" ref={list} className="choices" role="listbox" aria-label="Folders">
      {rows.map((r, i) => <button key={r.path + r.up} id={`folder-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === active} onClick={() => open(r.path)}>
        <Icon name={r.up ? "up" : "folder"} /><b>{r.up ? `Up to ${r.path}` : r.name}</b><small className="value">{joined(r.git && "Git", r.owner && `Only ${r.owner}`)}</small></button>)}
      {look && look.more > 0 && <Soft>{`${plural(look.more, "more folder")}. Write a part of the name to find one.`}</Soft>}
      {look?.state === "ok" && !look.folders.length && <Soft>No folders in here.</Soft>}
    </div>
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button className="btn primary" type="submit" disabled={Boolean(now && now.state !== "ok")}>Use this folder</button></div>
  </form>;
}
