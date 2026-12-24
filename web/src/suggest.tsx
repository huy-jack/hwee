import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { call, getCatalog, message } from "./api.ts";
import { Icon } from "./icons.tsx";
import type { Catalog, Profile } from "./types.ts";

/** The folder, and the profile when it is not the one on the screen. */
export type Where = () => [cwd: string, of?: Profile];
type Command = Catalog["commands"][number];
export const about = (c: Command) => c.description.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
type Row = { name: string; note: string; sign: string; /** What it puts in the text, and where. */ start: number; end: number; value: string };
type Menu = { hidden: boolean; say: string; rows: Row[]; active: number };

/** A searchable list under the fingers: commands while the message is only "/something", files after an "@". `changed` runs after it wrote in the text. */
export function useSuggest(ref: RefObject<HTMLTextAreaElement | null>, where: Where, changed: () => void) {
  const [menu, setMenu] = useState<Menu>({ hidden: true, say: "", rows: [], active: 0 }), turn = useRef(0), list = useRef<HTMLDivElement>(null);
  const { hidden, say, rows, active } = menu;
  const put = (r: Row) => { ref.current!.setRangeText(r.value, r.start, r.end, "end"); setMenu((m) => ({ ...m, hidden: true })); ref.current!.focus(); changed(); };
  const mark = (n: number) => setMenu((m) => ({ ...m, active: (n + m.rows.length) % m.rows.length }));
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0; }, [rows]);
  useLayoutEffect(() => { list.current?.querySelectorAll("button")[active]?.scrollIntoView({ block: "nearest" }); }, [rows, active]);

  /** The text or the place of the cursor changed. */
  const look = async () => {
    const mine = ++turn.current, { value, selectionStart: caret } = ref.current!;
    const slash = value.match(/^\/(\S*)$/), at = value.slice(0, caret).match(/(?:^|\s)@(?:"([^"]*)|([^\s"]*))$/);
    if (!slash && !at) return setMenu((m) => (m.hidden ? m : { ...m, hidden: true }));
    setMenu((m) => ({ ...m, hidden: false, say: m.rows.length ? "" : m.say || "Loading…" }));
    if (at) await new Promise((r) => setTimeout(r, 120)); // wait for the next letter
    if (mine !== turn.current) return;
    const tell = (say: string) => setMenu({ hidden: false, say, rows: [], active: 0 });
    let found: Row[];
    try { found = slash ? await commandRows(slash[1].toLowerCase(), where, value.length) : await fileRows(at![1] ?? at![2], where, value.lastIndexOf("@", caret - 1), caret); }
    catch (e) { if (mine === turn.current) tell(`Could not load the list: ${message(e)}`); return; }
    if (mine !== turn.current) return;
    if (!found.length) return tell(slash ? "No command or skill matches." : "No file matches.");
    setMenu({ hidden: false, say: "", rows: found, active: 0 });
  };
  /** Gives true when the key was for the list. */
  const key = (e: React.KeyboardEvent): boolean => {
    if (hidden || !rows.length) return false;
    if (e.key === "ArrowDown") mark(active + 1);
    else if (e.key === "ArrowUp") mark(active - 1);
    else if (e.key === "Enter" || e.key === "Tab") put(rows[active]);
    else if (e.key === "Escape") { turn.current++; setMenu({ ...menu, hidden: true }); }
    else return false;
    e.preventDefault();
    return true;
  };
  const node: ReactNode = <div ref={list} className="menu" role="listbox" aria-label="Suggestions" hidden={hidden}>
    {say ? <p>{say}</p> : rows.map((r, i) => <button key={i} type="button" role="option" aria-selected={i === active} onClick={() => put(r)}>{r.sign && <Icon name={r.sign} />}<b>{r.name}</b>{r.note && <small>{r.note}</small>}</button>)}
  </div>;
  return { node, look, key };
}
async function commandRows(q: string, where: Where, end: number): Promise<Row[]> {
  const { commands } = await getCatalog(...where());
  const rank = (c: Command) => { const n = c.name.toLowerCase(); return n.startsWith(q) ? 0 : n.includes(q) ? 1 : c.description.toLowerCase().includes(q) ? 2 : 3; };
  return commands.map((c) => [rank(c), c] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).slice(0, 60)
    .map(([, c]) => ({ name: `/${c.name}`, note: about(c), sign: "", start: 0, end, value: `/${c.name} ` }));
}
async function fileRows(q: string, where: Where, start: number, end: number): Promise<Row[]> {
  const { files } = await call<{ files: string[] }>(`/api/files?cwd=${encodeURIComponent(where()[0])}&q=${encodeURIComponent(q)}`);
  return files.map((f) => {
    const folder = f.endsWith("/"), quote = f.includes(" ");
    return { name: f, note: "", sign: folder ? "folder" : "page", start, end, value: `@${quote ? '"' : ""}${f}${folder ? "" : quote ? '" ' : " "}` }; // a folder stays open, to choose inside it
  });
}
