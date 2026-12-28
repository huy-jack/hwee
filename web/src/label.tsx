import { useId, useRef, useState } from "react";
import { isLabelColour, LABEL_COLOURS, labelText, signsIn, type Label, type LabelColour } from "../../src/label.ts";
import { attempt, setLabel } from "./api.ts";
import { Icon } from "./icons.tsx";
import { get, isOldPart, useApp } from "./state.ts";
import type { Session } from "./types.ts";
import { Choice, closeDialog, openDialog } from "./ui.tsx";

/* Your label on a session: a square tile, so nobody takes it for the round dot of the status. */
export function Tag({ label }: { label: Label | null | undefined }) {
  return label ? <span className="tag" data-who={label.colour || "none"} data-n={signsIn(label.text).length} role="img" aria-label={`Label ${label.text}`}>{label.text}</span> : null;
}
export const useLabel = (id: string | undefined): Label | undefined => useApp((s) => (id ? s.labels[id] : undefined));
export const TagOf = ({ id }: { id: string }) => <Tag label={useLabel(id)} />;
export function LabelChoice({ s }: { s: Session }) {
  const label = useLabel(s.id);
  return <Choice sign="tag" label={label ? "Change label" : "Add a label"} value={label?.text} fn={() => labelDialog(s)} />;
}

/** They differ in shape and in main colour, also at the size of a tile. */
const READY = ["🚀", "🐛", "🔥", "⭐", "🎨", "🧪", "🔒", "💡", "📦", "📝", "🔧", "🌍", "📱", "🎯", "💰", "🧹", "🍒", "🐟", "🌵", "🎸", "⚓️", "🍋", "👀", "⏳"];
const NAMES: Record<LabelColour, string> = { "": "None", pink: "Pink", teal: "Teal", blue: "Blue", orange: "Orange", purple: "Purple", green: "Green" };
export const labelDialog = (s: Session) => openDialog(<Picker s={s} />);
function Picker({ s }: { s: Session }) {
  const now = useLabel(s.id), [text, setText] = useState(now?.text ?? ""), [colour, setColour] = useState<LabelColour>(now?.colour ?? ""), send = useRef<HTMLButtonElement>(null), name = useId();
  const others = useApp((x) => x.sessions), labels = useApp((x) => x.labels), good = labelText(text);
  const has = (sign: string) => others.find((x) => x.id !== s.id && labels[x.id]?.text === sign && !isOldPart(x)), other = good && has(good);
  const save = (label: Label | null, button: HTMLButtonElement | null) => attempt(button, async () => { await setLabel(s, label); closeDialog(); });
  return <form className="label" onSubmit={(e) => { e.preventDefault(); if (good) void save({ text: good, colour }, send.current); }}>
    <h3>Label</h3><p>{s.title}</p>
    <fieldset><legend>Colour</legend><div className="chips">{(["", ...LABEL_COLOURS] as const).map((c) => <label key={c} title={NAMES[c]}><input type="radio" name={name} aria-label={NAMES[c]} checked={colour === c} onChange={() => { if (isLabelColour(c)) setColour(c); }} /><span className="tag" data-who={c || "none"} data-n="1" aria-hidden="true">{good && signsIn(good).length === 1 ? good : "A"}</span></label>)}</div></fieldset>
    <fieldset><legend>Choose one</legend><div className="ready">{READY.map((sign) => { const at = has(sign); return <button key={sign} type="button" aria-label={at ? `${sign}, already on ${at.title}` : sign} title={at && `Already on ${at.title}`} aria-pressed={now?.text === sign} data-used={at ? "" : undefined} onClick={(e) => void save({ text: sign, colour }, e.currentTarget)}>{sign}</button>; })}</div></fieldset>
    <label className="own">Or write your own<small>One emoji, or 1 to 3 letters or digits, as PR or 782.</small>
      <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-invalid={text.trim() !== "" && !good} /></label>
    <p className="note" role="status">{text.trim() && !good ? "That is too long, or it has a sign that is no letter, digit or emoji." : other ? `Already on: ${other.title}` : ""}</p>
    <div className="actions">{now && <button className="btn bad" type="button" onClick={(e) => void save(null, e.currentTarget)}>Remove</button>}<button className="btn" type="button" onClick={closeDialog}>Cancel</button><button ref={send} className="btn primary" type="submit" disabled={!good}>Save</button></div>
  </form>;
}

/** The empty place of a tile in the list. It is not in the order of the Tab key: "More" has the same choice. */
export const AddTag = ({ s }: { s: Session }) => <button className="addtag" type="button" tabIndex={-1} aria-label={`Add a label: ${s.title}`} title="Add a label" onClick={() => labelDialog(s)}><Icon name="plus" /></button>;
/** In the header of the open session. On a phone only a label that is there shows: there is no room, and the menu has the choice too. */
export function TopTag() {
  const s = useApp((x) => x.view?.session), label = useLabel(s?.id);
  return s ? <button className={label ? "toptag" : "toptag none"} type="button" aria-label={label ? `Change label ${label.text}` : "Add a label"} title={label ? "Change label" : "Add a label"} onClick={() => labelDialog(get().view!.session!)}>{label ? <Tag label={label} /> : <Icon name="tag" />}</button> : null;
}
