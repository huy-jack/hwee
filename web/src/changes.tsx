import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, message, readChanges } from "./api.ts";
import { AskHint, GitDiff, openFile } from "./files.tsx";
import { review } from "./live.ts";
import { plural, shortPath } from "./lib.ts";
import { SHOWN } from "./markdown.tsx";
import { RemarkBar } from "./remarks.tsx";
import { get, isCurrent, newKey, place, setView, toast } from "./state.ts";
import { FileTree, KIND } from "./tree.tsx";
import type { Change, FileDiff, Folder, Scope } from "./types.ts";
import { ErrorLine, OptionList, panel, Small, Soft } from "./ui.tsx";

/** What the session's folder changes: the whole branch, only what has no commit yet, or what this session committed, also after it went into the main branch. */
export const changesPanel = (folder = "", scope: Scope = "branch", file = "") => void panel("Changes", <Changes folder={folder} first={scope} file={file} />, { kind: "diff", doc: true });
type Loaded = { key: number; folders: Folder[] };
function Changes({ folder, first, file }: { folder: string; first: Scope; file: string }) {
  const [v] = useState(() => get().view!), [loaded, setLoaded] = useState<Loaded | null>(null), [error, setError] = useState(""), [want, setWant] = useState(folder), [scope, setScope] = useState(first);
  const on = useRef(true), top = useRef<HTMLDivElement>(null), /** The file you read, for after a reload. */ at = useRef(file);
  const load = async (quietly = false) => {
    if (!quietly) setLoaded(null);
    review.waits = false;
    try {
      const { folders, sum } = await readChanges(v);
      if (isCurrent(v)) setView({ sum });
      if (on.current && isCurrent(v)) { setLoaded({ key: newKey(), folders }); review.reload = () => void load(true); }
    } catch (e) { setError(message(e)); }
  };
  useEffect(() => { on.current = true; void load(); return () => { on.current = false; review.reload = null; }; }, []);
  useLayoutEffect(() => { const s = top.current?.closest(".panel"); if (s) s.scrollTop = 0; }, [loaded?.key, want, scope]);
  if (error) return <ErrorLine>{error}</ErrorLine>;
  if (!loaded) return <Soft>Comparing files…</Soft>;
  const { folders, key } = loaded, used = folders.filter((f) => f.branchFiles.length || f.mine.length);
  if (!used.length) return <><Soft>{folders.length ? `No changes in ${folders.map((f) => shortPath(f.path)).join(", ")}.` : "This session has no Git folder."}</Soft><RemarkBar back={() => changesPanel()} /></>;

  const f = used.find((x) => x.path === want) ?? used[0], both = Boolean(f.base) && f.commits > 0, have: Scope[] = [...(both ? ["branch" as const] : []), ...(both || f.openFiles.length ? ["open" as const] : []), ...(f.mine.length ? ["session" as const] : [])];
  const now = have.includes(scope) ? scope : have[0], files = { open: f.openFiles, branch: f.branchFiles, session: f.mine }[now], more = { open: 0, branch: f.more, session: f.mineMore }[now];
  const nameOf = (x: Folder) => `${place(x.path) || shortPath(x.path)} · ${x.branch === "HEAD" ? "no branch" : x.branch || "worktree removed"}`, sum = (k: "plus" | "minus") => files.reduce((n, x) => n + x[k], 0), viewed = files.filter((c) => c.viewed === "yes").length;
  const tab = (key: Scope, label: string, n: number) => <button className="tab" type="button" aria-pressed={now === key} onClick={() => setScope(key)}>{`${label} ${n}`}</button>;
  /** The same file can be in more than one list. The tick goes back when the server did not save it. */
  const view = (c: Change, on: boolean) => {
    const put = (viewed: Change["viewed"]) => { const mark = (list: Change[]) => list.map((x) => (x.path === c.path ? { ...x, viewed } : x)); setLoaded((l) => l && { ...l, folders: l.folders.map((x) => (x.path === f.path ? { ...x, branchFiles: mark(x.branchFiles), openFiles: mark(x.openFiles), mine: mark(x.mine) } : x)) }); };
    put(on ? "yes" : undefined);
    call("/api/viewed", { folder: f.path, path: c.path, stamp: on ? c.stamp : null }).catch((e) => { put(c.viewed); toast(message(e)); });
  };
  return <>
    <div className="dochead" ref={top}>{used.length > 1 ? <select aria-label="Folder" value={f.path} onChange={(e) => setWant(e.target.value)}><OptionList of={used.map((x) => [x.path, nameOf(x)])} /></select> : <small className="all" title={f.path}>{nameOf(f)}</small>}
      <span className="tabs">{have.length > 1 ? <>{both && tab("branch", "Whole branch", f.branchFiles.length + f.more)}{have.includes("open") && tab("open", "Not committed", f.openFiles.length)}{f.mine.length > 0 && tab("session", "This session", f.mine.length + f.mineMore)}</> : <small>{now === "session" ? "Committed by this session" : "Not committed yet"}</small>}</span><Small label="Reload" sign="reload" onClick={() => { setWant(f.path); void load(); }} /></div>
    <p className="soft">{`${plural(files.length + more, "file")} · `}<ins>{`+${sum("plus")}`}</ins> <del>{`−${sum("minus")}`}</del>{now === "branch" && ` · ${plural(f.commits, "commit")} since ${f.base}`}{now === "session" && ` · ${plural(f.mineCommits, "commit")} by this session`}<span>{viewed > 0 && ` · ${viewed} of ${files.length} viewed`}</span></p>
    {files.length > 0 && <FileTree key={`${key} ${now} ${f.path}`} files={files} first={at.current} inFile={file !== "" && at.current === file} onShow={(path) => { at.current = path; }} view={view} lines={(c) => <ChangeLines f={f} c={c} now={now} />}
      tools={(c) => c.kind !== "deleted" && SHOWN.test(c.path) && <Small label="Preview" sign="eye" onClick={() => openFile(`${f.path}/${c.path}`, f.path, () => changesPanel(f.path, scope))} />} />}
    {more > 0 && <Soft>{`${more} more files are not listed.`}</Soft>}
    <RemarkBar back={() => changesPanel(f.path, scope, at.current)} />
  </>;
}
function ChangeLines({ f, c, now }: { f: Folder; c: Change; now: Scope }) {
  const [d, setDiff] = useState<FileDiff | null>(null), [error, setError] = useState("");
  useEffect(() => {
    if (!c.binary) call<FileDiff>(`/api/diff?${new URLSearchParams({ cwd: f.path, scope: now, path: c.path, ...(c.old ? { old: c.old } : {}), ...(now === "session" ? { session: get().view!.id, profile: get().view!.session!.profile } : {}) })}`).then(setDiff, (e) => setError(message(e)));
  }, []);
  if (c.binary) return <Soft>This is not a text file.</Soft>;
  if (error) return <ErrorLine>{error}</ErrorLine>;
  if (!d) return <Soft>Loading…</Soft>;
  return <>{d.text ? <GitDiff text={d.text} path={c.path} files={d.files} on={{ folder: f.path, scope: now, file: c.path, path: f.path === get().view!.session!.cwd ? c.path : `${f.path}/${c.path}` }} /> : <Soft>{KIND[c.kind] === "New" ? "This new file is empty." : "Only the name or the rights changed."}</Soft>}
    {d.cut && <Soft>The rest is too long to show here.</Soft>}{d.text && <AskHint />}</>;
}
