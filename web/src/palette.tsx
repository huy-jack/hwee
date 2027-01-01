import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { hrefOf } from "./actions.tsx";
import { attempt, setPin, switchProfile } from "./api.ts";
import { boxes } from "./boxes.ts";
import { canMove, carryPanel } from "./carry.tsx";
import { changesPanel } from "./changes.tsx";
import { docsPanel } from "./files.tsx";
import { Icon } from "./icons.tsx";
import { isFocused, isListHidden, showList, toggleFocus } from "./layout.tsx";
import { $, dialog, slim, viewer } from "./lib.ts";
import { Dot, dotOf } from "./list.tsx";
import { allPanel, closeThis, contextPanel, copyPanel, mcpPanel, promptsPanel, renameDialog, searchPanel, tasksPanel } from "./panels.tsx";
import { prsPanel } from "./prs.tsx";
import { pushPanel } from "./push.tsx";
import { go, openNew, route } from "./route.ts";
import { savedPanel } from "./saved.tsx";
import { serverPanel } from "./server.tsx";
import { keysPanel, openPick, pickOf } from "./shortcuts.tsx";
import { toggleSide } from "./side.tsx";
import { get, isOldPart, isOpen, isPinned, isWorking, needsYou, nextNeed, place, pullsIn, pullsOf } from "./state.ts";
import type { Session } from "./types.ts";
import { labelDialog, TagOf } from "./label.tsx";
import { hasTicket, openTicket } from "./ticket.tsx";
import { closeDialog, openDialog, Soft } from "./ui.tsx";

/* ⌘K: find a session or an action. */
type Entry = { group: string; sign: ReactNode; tag?: ReactNode; label: string; note: string; /** More words to find it with. */ more: string; run: () => void };
export function togglePalette() {
  if (dialog().open && $("#dialog .palette")) return closeDialog();
  viewer().close(); dialog().close(); openDialog(<Palette />);
  $("#dialog .find input")!.focus();
}
const act = (group: string, sign: string, label: string, run: () => void, more = ""): Entry => ({ group, sign: <Icon name={sign} />, label, note: "", more, run });
const ORDER = { "needs-you": 0, busy: 1, idle: 2, stopped: 3 }, orderOf = (s: Session) => (needsYou(s) ? 0 : isWorking(s) ? 1 : ORDER[s.status]);
const sessionEntries = (): Entry[] => get().sessions.filter((s) => !isOpen(s)).sort((a, b) => Number(isOldPart(a)) - Number(isOldPart(b)) || orderOf(a) - orderOf(b) || Number(isPinned(b.id)) - Number(isPinned(a.id)) || b.updatedAt - a.updatedAt)
  .map((s) => ({ group: "Sessions", sign: <Dot kind={needsYou(s) ? "need" : dotOf(s)} />, tag: <TagOf id={s.id} />, label: s.title, note: place(s.cwd), more: `${s.cwd} ${get().labels[s.id]?.text ?? ""} ${pullsIn(s).map((p) => `#${p.number}`).join(" ")}`, run: () => go(`#/s/${s.profile}/${s.id}`) }));
function hereEntries(): Entry[] {
  const v = get().view, s = v?.session, here = (sign: string, label: string, run: () => void, more = "") => act("This session", sign, label, run, more);
  if (!v || !s) return [];
  const full = s.control === "full";
  return [s.status === "busy" && full && here("stop", "Stop what Claude does now", () => $("#act .stop")?.click(), "interrupt cancel"), here("diff", "Changes", () => changesPanel(), "diff files review"), pullsOf(v).length > 0 && here("pull", "Pull requests", prsPanel, "pr github bitbucket checks"), hasTicket(v.ticket) && here("ticket", v.ticket.main ? `Ticket ${v.ticket.main.id}` : "Choose a ticket", openTicket, "linear issue status"), here("read", "Markdown files", () => docsPanel(), "docs"),
    here("panel", get().review?.kind === "side" ? "Hide the details" : "Show the details", toggleSide, "right sidebar panel finished screenshots links videos sound results"), !slim() && here("focus", isFocused() ? "Leave focus mode" : "Focus mode", toggleFocus, "zen simple quiet hide panels only conversation"), here("tasks", "Tasks", tasksPanel), full && here("gauge", "Context", contextPanel, "tokens compact clear"), full && here("plug", "MCP servers", mcpPanel), here("search", "Search this conversation", searchPanel, "find"), boxes.session && here("history", "Earlier prompts", promptsPanel),
    here("copy", "Copy conversation", copyPanel, "fork branch"), canMove(s) && here("move", "Continue in another profile", () => void attempt(null, () => carryPanel(s)), "account limit move"), here("pin", isPinned(s.id) ? "Unpin" : "Pin to the top", () => void setPin(s, !isPinned(s.id))), here("tag", get().labels[s.id] ? "Change label" : "Add a label", () => labelDialog(s), "mark emoji colour recognize"), full && here("pencil", "Rename", () => renameDialog(s)), full && here("close", "Close session", closeThis, "done finish end exit")].filter((x) => x !== undefined && x !== false && x !== null);
}
/** The choices under the message box on the screen. */
const pickEntries = (): Entry[] => ([["model", "Model"], ["default", "Permission mode"], ["effort", "Effort level"]] as const).filter(([, label]) => !get().setPage && pickOf(label))
  .map(([sign, label]) => act(get().view ? "This session" : "New session", sign, `Change ${label.toLowerCase()}`, () => openPick(label), { Model: "opus sonnet haiku fable", "Permission mode": "ask plan auto accept", "Effort level": "low medium high" }[label]));
function allEntries(): Entry[] {
  const { profile, view } = get(), next = nextNeed(get()), hidden = isListHidden(), all = (sign: string, label: string, run: () => void, more = "") => act("Everywhere", sign, label, run, more);
  return [next && all("right", `Next session that needs you: ${next.title}`, () => go(hrefOf(next)), "answer waits"), all("plus", "New session", openNew, "start prompt"), view?.session && all("side", hidden ? "Show the session list" : "Hide the session list", () => showList(hidden), "sidebar panel"),
    all("ask", "Help", () => go("#/settings/help"), "guide manual documentation vietnamese tiếng việt tieng viet hướng dẫn huong dan trợ giúp tro giup problem report bug doctor"), all("gear", "Settings", () => go("#/settings"), "preferences look theme dark light colour font size password quiet hours"), all("tokens", "Usage", () => go("#/settings/usage"), "tokens limit sessions cost"), all("bell", "Notifications", pushPanel, "push phone"), all("awake", "Keep awake", () => go("#/settings/awake"), "sleep computer suspend power battery lid caffeinate always on"), all("install", "Updates", () => go("#/settings/updates"), "new version upgrade release"), get().measures && all("gauge", "Server", serverPanel, "memory ram swap disk space full slow close idle clean"), all("page", "Keys", keysPanel, "keyboard shortcuts help"), all("model", "Saved prompts", () => savedPanel(profile)),
    all("web", "Connections", () => go("#/settings/tickets"), "linear jira bitbucket tickets issues pull requests connect"), all("default", "Profiles", () => go("#/settings/profiles"), "account login add"), ...get().profiles.filter((p) => p.id !== profile).map((p) => all("history", `Switch to ${p.name}`, () => { switchProfile(p.id); if (get().view) go("#/"); else route(); }, "profile account"))].filter((x) => x !== undefined && x !== null && x !== false);
}
function Palette() {
  const [found] = useState(() => ({ sessions: sessionEntries(), here: [...hereEntries(), ...pickEntries()], all: allEntries() })), [text, setText] = useState(""), [active, setActive] = useState(0), list = useRef<HTMLDivElement>(null);
  const q = text.trim(), words = q.toLowerCase().split(/\s+/).filter(Boolean), fits = (x: Entry) => words.every((w) => `${x.label} ${x.note} ${x.more}`.toLowerCase().includes(w));
  // A name that starts with your words comes before one that only holds them.
  const starts = (x: Entry) => Number(q !== "" && x.label.toLowerCase().startsWith(words[0])), pick = (entries: Entry[], max: number) => entries.filter(fits).sort((a, b) => starts(b) - starts(a)).slice(0, max);
  const rows = [...pick(found.sessions, q ? 12 : 7), ...pick(found.here, 20), ...pick(found.all, 20), ...(q.length > 2 ? [act("Everywhere", "search", `Search all conversations for “${q}”`, () => allPanel(q))] : [])];
  useLayoutEffect(() => { list.current!.scrollTop = 0; }, [text]);
  useLayoutEffect(() => { document.getElementById(`found-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  const run = (r: Entry) => { closeDialog(); r.run(); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { if (rows.length) setActive((active + step + rows.length) % rows.length); } else if (e.key === "Enter") { if (rows[active]) run(rows[active]); } else return;
    e.preventDefault();
  };
  return <div className="palette">
    <div className="find"><Icon name="search" /><input type="text" value={text} onChange={(e) => { setText(e.target.value); setActive(0); }} onKeyDown={onKeyDown} placeholder="Find a session or an action" aria-label="Find a session or an action" autoComplete="off" spellCheck={false} role="combobox" aria-controls="found" aria-expanded aria-autocomplete="list" aria-activedescendant={rows.length ? `found-${active}` : undefined} /></div>
    <div id="found" ref={list} role="listbox" aria-label="Results">
      {rows.flatMap((r, i) => [r.group !== rows[i - 1]?.group && <h4 key={r.group} role="presentation">{r.group}</h4>,
        <div key={i} id={`found-${i}`} role="option" aria-selected={i === active} onClick={() => run(r)} onPointerMove={() => setActive(i)}>{r.sign}{r.tag}<b>{r.label}</b>{r.note && <small>{r.note}</small>}</div>])}
      {!rows.length && <Soft>Nothing found.</Soft>}
    </div>
    <p className="keys">{[["↑ ↓", "choose"], ["Enter", "open"], ["Esc", "close"]].map(([k, what]) => <span key={k}><kbd>{k}</kbd>{what}</span>)}</p>
  </div>;
}
