import { useEffect, useRef, useState } from "react";
import { attempt, call, outgoing, refreshList } from "./api.ts";
import { boxes } from "./boxes.ts";
import { EffortPick, MessageBox, ModelPick, ModePick, useModels } from "./compose.tsx";
import { Icon } from "./icons.tsx";
import { KEY, store } from "./lib.ts";
import { set, useApp, type Attached, type State } from "./state.ts";
import { closeDialog, openDialog, QuietSelect, Soft, useMedia } from "./ui.tsx";

export function folderDialog(done: (folder: string) => void) {
  openDialog(<form onSubmit={(e) => { e.preventDefault(); const to = e.currentTarget.querySelector("input")!.value; closeDialog(); done(to.trim().replace(/(.)\/+$/, "$1")); }}>
    <h3>Another folder</h3><Soft>A folder inside your home folder on the computer.</Soft>
    <input defaultValue="~/" required aria-label="Folder" autoCapitalize="off" autoComplete="off" spellCheck={false} />
    <div className="actions"><button className="btn" type="button" onClick={closeDialog}>Cancel</button><button className="btn primary" type="submit">Use this folder</button></div>
  </form>);
}
const HINTS = [[`${KEY}K`, "find anything"], ["?", "all keys"]];

/** The prompt box under the list. It starts a new session. */
export function Home() {
  const home = useApp((s) => s.home), open = useApp((s) => s.homeOpen);
  return <div id="compose" className={open ? "open" : undefined}>{home && <NewSession key={home.id} home={home} />}</div>;
}
function NewSession({ home: { profile: p, start, known: first } }: { home: NonNullable<State["home"]> }) {
  const visit = useApp((s) => s.homeVisit), picked = useApp((s) => s.picked), slim = useMedia("(max-width: 800px)");
  const [files] = useState<Attached[]>([]), [known, setKnown] = useState(first), [cwd, setCwd] = useState(first[0]);
  const [model, setModel] = useState(start.model || "default"), [mode, setMode] = useState(() => start.mode || store.get("mode", "default")), [effort, setEffort] = useState(start.effort);
  const [git, setGit] = useState(false), [apart, setApart] = useState(false); // the folder is the top of a Git project; the session gets its own worktree
  const models = useModels(model, first[0]), send = useRef<HTMLButtonElement>(null), draft = `draft:new:${p}`;
  useEffect(() => {
    let on = true;
    setGit(false); setApart(false);
    call<{ git: boolean }>(`/api/folder?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (on && r.git) { setGit(true); setApart(start.worktree); } }, () => {});
    return () => { on = false; };
  }, [cwd, start]);

  const pickFolder = (to: string) => {
    if (to === "+") folderDialog((f) => { setCwd(f); setKnown((k) => (k.includes(f) ? k : [f, ...k])); boxes.home?.text.focus(); });
    else if (to === "wt") setApart(!apart);
    else setCwd(to);
  };
  const pickMode = (m: string) => { if (!start.mode) store.set("mode", m); setMode(m); /* with a setting, another mode is for one session */ };
  const submit = () => attempt(send.current, async () => {
    await call("/api/sessions", { profile: p, cwd, ...outgoing(boxes.home!.text.value, files), mode, model: model === "default" ? undefined : model, effort: effort || undefined, worktree: apart });
    store.set(`cwd:${p}`, cwd);
    if (start.model) setModel(start.model); if (start.effort) setEffort(start.effort); if (start.mode) setMode(start.mode);
    setApart(git && start.worktree); if (start.folder) setCwd(start.folder);
    boxes.home?.clear();
    await refreshList();
  });
  return <MessageBox name="home" first={store.get(draft, "")} placeholder="Describe a task for a new session" label="New session: message, / for commands, @ for files, ! for a shell command" where={() => [cwd]} files={files} fit={`${visit} ${cwd} ${git}`} chosen={picked ? `s-${picked}` : undefined}
    onText={(text) => store.set(draft, text)} onFocus={() => set({ homeOpen: true })} submit={submit} mode={{ value: mode, pick: pickMode }}
    picks={<><ModelPick value={model} pick={setModel} models={models} /><ModePick value={mode} pick={pickMode} /><EffortPick value={effort} pick={setEffort} first="Default effort" /></>}
    act={() => <span className="act"><button ref={send} className="send" type="submit" aria-label="Start session" title="Start session"><Icon name="up" /></button></span>}
    below={<div className="stats">
      <QuietSelect aria-label="Folder" sign="folder" value={cwd} pick={pickFolder} text={apart && slim ? `${cwd} › new worktree` : cwd}>
        {known.map((f) => <option key={f} value={f}>{f}</option>)}<option value="+">Another folder…</option>{git && slim && <option value="wt">{apart ? "Do not use an own worktree" : "Work in an own worktree"}</option>}
      </QuietSelect>
      <button className="alone" type="button" hidden={!git} aria-pressed={apart} title="Claude works in a new copy of the project, on its own branch. The files in your folder stay as they are." onClick={() => setApart(!apart)}><Icon name="branch" />Own worktree</button>
      <div className="keys">{HINTS.map(([k, what]) => <span key={k}><kbd>{k}</kbd>{what}</span>)}</div>
    </div>} />;
}
