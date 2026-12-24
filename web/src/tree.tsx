import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./icons.tsx";
import { setSize, Splitter } from "./layout.tsx";
import { $, fileName, joined, slim, store } from "./lib.ts";
import { toast } from "./state.ts";
import type { Change } from "./types.ts";

/* Changed files as a tree. */
export const KIND: Record<Change["kind"], string> = { added: "New", untracked: "New", deleted: "Deleted", renamed: "Moved", changed: "Changed" };
const FILE_SIGN: Record<Change["kind"], string> = { added: "fileadd", untracked: "fileadd", deleted: "filedel", renamed: "filemove", changed: "fileedit" };
type Dir<T> = { name: string; dirs: Dir<T>[]; files: T[]; plus: number; minus: number };
type Growing<T> = Omit<Dir<T>, "dirs"> & { dirs: Map<string, Growing<T>> };
/** Folders first, by name. A folder that holds only one folder is one row with it: "src/pages/public". */
function treeOf<T extends Change>(files: T[]): Dir<T> {
  const empty = (name: string): Growing<T> => ({ name, dirs: new Map(), files: [], plus: 0, minus: 0 }), root = empty("");
  for (const c of files) {
    let at = root;
    for (const name of c.path.split("/").slice(0, -1)) { if (!at.dirs.has(name)) at.dirs.set(name, empty(name)); at = at.dirs.get(name)!; at.plus += c.plus; at.minus += c.minus; }
    at.files.push(c);
  }
  const order = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const tidy = (d: Growing<T>): Dir<T> => {
    while (!d.files.length && d.dirs.size === 1 && d !== root) { const [only] = d.dirs.values(); d = { ...only, name: `${d.name}/${only.name}` }; }
    return { ...d, dirs: [...d.dirs.values()].map(tidy).sort((a, b) => order(a.name, b.name)), files: d.files.sort((a, b) => order(a.path, b.path)) };
  };
  return tidy(root);
}
const inOrder = <T,>(d: Dir<T>): T[] => [...d.dirs.flatMap(inOrder), ...d.files];
const Counts = ({ of: { plus, minus, binary } }: { of: { plus: number; minus: number; binary?: boolean } }) => <small className="count">{binary && "Binary"}{plus > 0 && <ins>{`+${plus}`}</ins>}{minus > 0 && <del>{`−${minus}`}</del>}</small>;

type Props<T> = {
  files: T[]; /** The file to start with. */ first?: string; /** A phone starts with its lines, not with the list. */ inFile?: boolean; onShow?: (path: string) => void;
  lines: (c: T) => ReactNode; tools?: (c: T) => ReactNode;
  /** Saves a tick. Without it there are none. */ view?: (c: T, on: boolean) => void;
};
/** The tree beside the lines of one file. A phone shows one of the two. */
export function FileTree<T extends Change>({ files, first, inFile, onShow, lines, tools, view }: Props<T>) {
  const tree = useMemo(() => treeOf(files), [files]), order = inOrder(tree), node = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), kept = useRef(0);
  const [path, setPath] = useState(() => (order.find((c) => c.path === first) ?? order[0]).path), [turn, setTurn] = useState(0);
  const [showing, setShowing] = useState(() => Boolean(inFile) && order.some((c) => c.path === first)), [opened, setOpened] = useState(showing), [notree, setNotree] = useState(() => Boolean(store.get("panel:tree", "")));
  const c = order.find((x) => x.path === path)!, next = order[order.indexOf(c) + 1], dir = c.path.replace(/[^/]*$/, "");
  const scroller = () => node.current!.closest(".panel")!, page = () => $(".file", node.current!)!;
  useEffect(() => { if (!c.hidden) onShow?.(c.path); }, [path]);

  const show = (to: T) => {
    if (!showing) kept.current = scroller().scrollTop;
    flushSync(() => { setPath(to.path); setTurn(turn + 1); setShowing(true); setOpened(true); });
    $('[aria-current="true"]', side.current!)!.scrollIntoView({ block: "nearest" });
    if (slim()) scroller().scrollTop = 0; else if (page().getBoundingClientRect().top < scroller().getBoundingClientRect().top) page().scrollIntoView();
  };
  const back = () => { flushSync(() => setShowing(false)); scroller().scrollTop = kept.current; };
  const tick = (on: boolean) => {
    view!(c, on);
    if (!on) return;
    const at = order.indexOf(c), after = [...order.slice(at + 1), ...order.slice(0, at)].find((x) => x.viewed !== "yes");
    if (after) show(after); else toast("You viewed every file.");
  };
  const hideTree = (hide: boolean) => { store.set("panel:tree", hide ? "hidden" : ""); flushSync(() => setNotree(hide)); };
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [...side.current!.querySelectorAll<HTMLElement>("summary, button")].filter((x) => x.checkVisibility()), at = all.indexOf(document.activeElement as HTMLElement);
    if (!step || at < 0) return;
    e.preventDefault();
    const to = all[at + step]; to?.focus();
    if (to?.matches("button") && !slim()) to.click();
  };
  const level = (d: Dir<T>): ReactNode => <ul>
    {d.dirs.map((x) => <li key={x.name}><details open><summary title={x.name}><Icon name="down" /><Icon name="folder" /><span>{x.name}</span><Counts of={x} /></summary>{level(x)}</details></li>)}
    {d.files.map((x) => <li key={x.path}><button type="button" className={view && x.viewed === "yes" ? "viewed" : undefined} title={x.old ? `${KIND[x.kind]} from ${x.old}` : `${KIND[x.kind]}: ${x.path}`} aria-current={x === c ? "true" : undefined} onClick={() => show(x)}>
      <i className={`kind ${x.kind}`} role="img" aria-label={KIND[x.kind]}><Icon name={FILE_SIGN[x.kind]} /></i><span>{fileName(x.path)}</span><Counts of={x} />{view && x.viewed && <Seen of={x.viewed} />}</button></li>)}
  </ul>;
  return <div ref={node} className={["split", notree && "notree", showing && "showing", opened && "opened"].filter(Boolean).join(" ")}>
    <nav ref={side} className="tree" aria-label="Changed files" onKeyDown={onKey}>{level(tree)}</nav>
    <Splitter label="File list width" range={() => [140, Math.max(140, node.current!.clientWidth / 2)]} now={() => side.current!.offsetWidth - 8} set={(px) => setSize("tree", px)} reset={() => setSize("tree", null)} hide={() => { hideTree(true); $(".treeshow", node.current!)?.focus(); }} />
    <section className="file">
      <header>
        <button className="ico treeshow" type="button" aria-label="Show or hide the file list" title="Show or hide the file list" onClick={() => hideTree(!notree)}><Icon name="side" /></button>
        <button className="copy all" type="button" onClick={back}><Icon name="back" />All files</button>
        <div><b>{c.path.slice(dir.length)}</b><small>{joined(c.kind !== "changed" && KIND[c.kind], c.old && `from ${c.old}`, dir.replace(/\/$/, ""))}</small></div>
        <Counts of={c} /><span className="filetools">{!c.hidden && tools?.(c)}</span>
        {view && <label className="viewtick"><input type="checkbox" checked={c.viewed === "yes"} onChange={(e) => tick(e.target.checked)} />Viewed</label>}
      </header>
      {view && c.viewed === "again" && <p className="again">This file changed since you viewed it.</p>}
      <div key={`${path} ${turn}`}>{c.hidden ? <p className="soft">This file can hold keys, so its text is not shown.</p> : lines(c)}</div>
      {next && <button className="btn next" type="button" onClick={() => show(next)}>Next: <b>{fileName(next.path)}</b><Icon name="right" /></button>}
    </section>
  </div>;
}
/** The tick in the tree only shows; you set it above the lines, where you read the file. */
function Seen({ of }: { of: "yes" | "again" }) {
  const says = of === "yes" ? "Viewed" : "Changed since you viewed it";
  return <i className={`seen ${of}`} role="img" aria-label={says} title={says}>{of === "yes" && <Icon name="check" />}</i>;
}
