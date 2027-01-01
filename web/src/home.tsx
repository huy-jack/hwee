import { useEffect, useRef, useState } from "react";
import { attempt, call, linkRow, outgoing, refreshList } from "./api.ts";
import { boxes } from "./boxes.ts";
import { EffortPick, MessageBox, ModelPick, ModePick, useModels } from "./compose.tsx";
import { isNew, startedOne } from "./first.tsx";
import { folderDialog } from "./folder.tsx";
import { Icon } from "./icons.tsx";
import { filesOf } from "./kept.ts";
import { KEY, shortPath, store } from "./lib.ts";
import { sendOnce, wentOut } from "./send.ts";
import { chooseTask, TaskSelectOptions } from "./tasks.tsx";
import { get, set, useApp, type State } from "./state.ts";
import type { Session } from "./types.ts";
import { QuietSelect, useMedia } from "./ui.tsx";

const HINTS = [[`${KEY}K`, "find anything"], ["?", "all keys"]];

/** The prompt box under the list. It starts a new session. */
export function Home() {
  const home = useApp((s) => s.home), open = useApp((s) => s.homeOpen);
  return <div id="compose" className={open ? "open" : undefined}>{home && <NewSession key={home.id} home={home} />}</div>;
}
function NewSession({ home: { profile: p, start, known: first } }: { home: NonNullable<State["home"]> }) {
  const visit = useApp((s) => s.homeVisit), picked = useApp((s) => s.picked), slim = useMedia("(max-width: 800px)"), begin = useApp((s) => s.begin), rows = useApp((s) => (s.agenda?.on ? s.agenda.rows : null));
  const [known, setKnown] = useState(first), [cwd, setCwd] = useState(first[0]);
  const [model, setModel] = useState(start.model || "default"), [mode, setMode] = useState(() => start.mode || store.get("mode", "default")), [effort, setEffort] = useState(start.effort);
  const [git, setGit] = useState(false), [apart, setApart] = useState(false); // the folder is the top of a Git project; the session gets its own worktree
  const { models, efforts } = useModels(model, cwd, p), send = useRef<HTMLButtonElement>(null), draft = `draft:new:${p}`;
  useEffect(() => {
    let on = true;
    setGit(false); setApart(false);
    call<{ git: boolean }>(`/api/folder?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (on && r.git) { setGit(true); setApart(start.worktree); } }, () => {});
    return () => { on = false; };
  }, [cwd, start]);

  // A row of the to-do list proposes the folder where its repository was worked on before.
  useEffect(() => { const to = begin?.folder && shortPath(begin.folder); if (to) { setCwd(to); setKnown((k) => (k.includes(to) ? k : [to, ...k])); } }, [begin?.key]);

  const pickFolder = (to: string) => {
    if (to === "+") folderDialog(p, (f) => { setCwd(f); setKnown((k) => (k.includes(f) ? k : [f, ...k])); boxes.home?.text.focus(); });
    else if (to === "wt") setApart(!apart);
    else setCwd(to);
  };
  const pickMode = (m: string) => { if (!start.mode) store.set("mode", m); setMode(m); /* with a setting, another mode is for one session */ };
  const level = efforts.some(([v]) => v === effort) ? effort : "";
  const submit = () => attempt(send.current, async () => {
    // The row of the to-do list comes first, then what you wrote about it.
    const { value: text } = boxes.home!.text, sent = [...filesOf(draft)], what = { profile: p, cwd, ...outgoing([begin?.say, text].filter((t) => t?.trim()).join("\n\n"), sent), worktree: apart }, wasNew = isNew(get());
    const made = await sendOnce<Session>(draft, "/api/sessions", { ...what, mode, model: model === "default" ? undefined : model, effort: level || undefined }, what);
    if (begin) { set({ begin: null }); void linkRow(begin.key, made.id); }
    store.set(`cwd:${p}`, cwd); startedOne(wasNew);
    if (start.model) setModel(start.model); if (start.effort) setEffort(start.effort); if (start.mode) setMode(start.mode);
    setApart(git && start.worktree); if (start.folder) setCwd(start.folder);
    wentOut(draft, text, sent);
    await refreshList();
  });
  return <MessageBox name="home" draft={() => draft} placeholder={begin ? "Say what to do, or send it as it is" : "Describe a task for a new session"} chip={begin && <div className="photos for"><button type="button" className="file" aria-label={`Do not start it for: ${begin.title}`} title={begin.say} onClick={() => set({ begin: null })}><span><Icon name="tasks" />{begin.title}</span><i aria-hidden="true"><Icon name="close" /></i></button></div>} label="New session: message, / for commands, @ for files, ! for a shell command" where={() => [cwd]} fit={`${visit} ${cwd} ${git}`} chosen={picked ? `s-${picked}` : undefined}
    onFocus={() => set({ homeOpen: true })} submit={submit} mode={{ value: mode, pick: pickMode }}
    picks={<><ModelPick value={model} pick={setModel} models={models} /><ModePick value={mode} pick={pickMode} /><EffortPick efforts={efforts} value={level} pick={setEffort} first="Default effort" /></>}
    act={() => <span className="act"><button ref={send} className="send" type="submit" aria-label="Start session" title="Start session"><Icon name="up" /></button></span>}
    below={<div className="stats">
      <QuietSelect aria-label="Folder" sign="folder" value={cwd} pick={pickFolder} text={apart && slim ? `${cwd} › new worktree` : cwd}>
        {known.map((f) => <option key={f} value={f}>{f}</option>)}<option value="+">Another folder…</option>{git && slim && <option value="wt">{apart ? "Do not use an own worktree" : "Work in an own worktree"}</option>}
      </QuietSelect>
      {rows && rows.length > 0 && <QuietSelect aria-label="Task" sign="tasks" value={begin?.key ?? ""} pick={chooseTask} text={begin ? `Task: ${begin.title}` : "Task: none"}><TaskSelectOptions rows={rows} /></QuietSelect>}
      <button className="alone" type="button" hidden={!git} aria-pressed={apart} title="Start from HEAD on a new branch. Uncommitted changes stay in your original folder." onClick={() => setApart(!apart)}><Icon name="branch" />Own worktree</button>
      <div className="keys">{HINTS.map(([k, what]) => <span key={k}><kbd>{k}</kbd>{what}</span>)}</div>
    </div>} />;
}
