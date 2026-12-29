import { useLayoutEffect, useRef, useState } from "react";
import { downloadSrc, openSessionFile } from "./cards.tsx";
import { Icon } from "./icons.tsx";
import { ago, plural, shortPath } from "./lib.ts";
import { Parts } from "./media.tsx";
import { Save } from "./player.tsx";
import { useView } from "./state.ts";
import type { SessionFile } from "./types.ts";
import { panel, Soft } from "./ui.tsx";

/* Every file that Claude named or wrote in this session, in a panel of its own. Pictures, video and sound are not here: they have their own (gallery.tsx). */

const GROUPS = [["finished", "Finished files"], ["document", "Documents"], ["other", "Code and other files"]] as const;
/** The groups that you opened or folded. */
type Folds = Partial<Record<SessionFile["group"], boolean>>;
/** What you did in the panel. A file takes its place, and with this Back draws the panel as it was. */
type Left = { /** In the search field. */ text: string; open: Folds; /** The same during this search: it does not count after it. */ during: Folds; top: number };
export const filesPanel = () => show({ text: "", open: {}, during: {}, top: 0 });
const show = (left: Left) => void panel("Files", <Made left={left} />, { kind: "page", doc: true });

function Made({ left }: { left: Left }) {
  const list = useView((v) => v.files), [text, setText] = useState(left.text), [open, setOpen] = useState(left.open), [during, setDuring] = useState(left.during), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current!.closest(".panel")!.scrollTop = left.top; }, []);
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean), found = (list?.files ?? []).filter((f) => words.every((w) => shortPath(f.path).toLowerCase().includes(w))); // as the rows show it
  const searching = words.length > 0, folds = searching ? during : open;
  const go = (f: SessionFile) => { const now: Left = { text, open, during, top: box.current!.closest(".panel")!.scrollTop }; openSessionFile(f, 0, () => show(now)); };
  return <div className="made" ref={box}>
    <div className="dochead"><input type="search" value={text} placeholder="Find by name" aria-label="Find a file by its name or folder" onChange={(e) => { setText(e.target.value); setDuring({}); }} /></div>
    {list && !list.whole && <Soft>The disk did not answer for some files. Try again later.</Soft>}
    {list && list.files.length > 0 && <Soft>{`${plural(list.files.length, "file")} that Claude named or wrote in this session.`}</Soft>}
    {!found.length && (searching || list?.whole !== false) && <Soft>{list === undefined ? "Loading…" : searching ? "No file matches." : "There are no files."}</Soft>}
    {GROUPS.map(([group, title]) => {
      // "Changes" shows code better, so that group starts folded. A search opens all: what it finds must be in sight.
      const files = found.filter((f) => f.group === group), shown = folds[group] ?? (searching || group !== "other");
      return files.length > 0 && <section key={group} className="req">
        <h4><button type="button" aria-expanded={shown} onClick={() => (searching ? setDuring : setOpen)({ ...folds, [group]: !shown })}><Icon name={shown ? "down" : "right"} /><b>{title}</b><small>{files.length}</small></button></h4>
        {shown && <ul>{files.map((f) => <li key={f.id}>
          <button type="button" onClick={() => go(f)}><Icon name="page" /><b>{f.name}</b><small><Parts text={shortPath(f.path.slice(0, -f.name.length - 1))} />{` · ${ago(f.at)}`}</small></button>
          {list!.open && <Save src={downloadSrc(f)} name={f.name} type="" size={f.size} named />}
        </li>)}</ul>}
      </section>;
    })}
  </div>;
}
