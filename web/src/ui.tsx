import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { copyText } from "./api.ts";
import { Icon } from "./icons.tsx";
import { isNear, leaveReview, placeList, toBottom } from "./layout.tsx";
import { $, dialog, KEY, type Options } from "./lib.ts";
import { sidePanel } from "./side.tsx";
import { get, newKey, setNow, set, useApp } from "./state.ts";

/* ---------- windows: one at a time ---------- */
export function openDialog(body: ReactNode) {
  setNow({ dialog: { key: newKey(), body } });
  if (!dialog().open) dialog().showModal();
}
let fades = false;
export function closeDialog() { fades = dialog().open; dialog().close(); set({ dialog: null }); }
export function Dialog() {
  const now = useApp((s) => s.dialog), view = useApp((s) => s.view?.key), [last, keep] = useState<{ shown: typeof now; view: typeof view } | null>(null);
  // While a closed window fades out it still shows its content, but not that of a session that is gone.
  const shown = now ?? (fades && last?.view === view ? last?.shown : null);
  useEffect(() => {
    if (now) return keep({ shown: now, view });
    let on = true;
    void Promise.allSettled(dialog().getAnimations().map((a) => a.finished)).then(() => { if (on) keep(null); });
    return () => { on = false; };
  }, [now]);
  // The signal of the Esc key comes late: another window can be open already.
  return <dialog id="dialog" className={shown && !now ? "closing" : undefined} onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); closeDialog(); }} onClose={() => { if (!dialog().open && get().dialog) { fades = false; set({ dialog: null }); } }}>{shown && <Fragment key={shown.key}>{shown.body}</Fragment>}</dialog>;
}
export function confirmDialog(title: string, text: string, action: string, fn: () => unknown) {
  openDialog(<><h3>{title}</h3><p>{text}</p><div className="actions"><button className="btn" onClick={closeDialog}>Cancel</button><button className="btn primary" onClick={() => { closeDialog(); fn(); }}>{action}</button></div></>);
}
type PanelOptions = { /** Set for what can open beside the conversation. "side" is the narrow right sidebar. */ kind?: "side" | "diff" | "pull" | "page" | "web" | "term" | "out" | "shots" | "links" | "ticket"; /** It opens by itself. */ auto?: boolean; /** With the lines of a file: wide, and its own head stays on top. */ doc?: boolean };
/** On a wide screen, files and pull requests open beside the conversation, so the message box stays usable. Gives the element with the content. */
export function panel(title: string, content: ReactNode, { kind, doc = false, auto }: PanelOptions = {}): HTMLElement {
  const body = <div className={doc ? "panel doc" : "panel"} tabIndex={-1}>{content}</div>;
  if (kind && get().view && matchMedia("(min-width: 1100px)").matches) {
    const near = isNear(), was = get().review, side = kind === "side", back = side ? undefined : was?.kind === "side" ? document.activeElement?.closest<HTMLElement>("#review [data-go]")?.dataset.go ?? "" : was?.back;
    dialog().close(); document.body.classList.toggle("reviewing", !side); document.body.classList.toggle("sided", side);
    setNow({ dialog: null, review: { key: newKey(), kind, back, still: was ? was.still : auto, body: <><div className="panelhead"><h3>{title}</h3><button className="ico" type="button" aria-label={back === undefined ? "Close" : "Back to the details"} title={side ? `Close (${KEY}.)` : back === undefined ? "Close (Esc)" : "Back to the details (Esc)"} onClick={() => leaveReview()}><Icon name={back === undefined ? "close" : "shrink"} /></button></div>{body}</> } });
    placeList();
    if (near) toBottom(true);
    return $("#review .panel")!;
  }
  // On a phone the sidebar is a window, and what you open from it takes its place.
  const from = kind !== "side" && dialog().open && Boolean($("#dialog :is([data-side], .toside)"));
  openDialog(<><div className="panelhead">{from && <button className="ico toside" type="button" aria-label="Back to the details" onClick={() => sidePanel()}><Icon name="back" /></button>}<h3>{title}</h3><button className="ico" type="button" aria-label="Close" title="Close (Esc)" onClick={closeDialog}><Icon name="close" /></button></div>{body}</>);
  const node = $("#dialog .panel")!;
  node.focus(); // else the browser marks the Close button, and the arrow keys do not scroll
  return node;
}

/* ---------- small parts ---------- */
export const Soft = ({ children }: { children: ReactNode }) => <p className="soft">{children}</p>;
export const ErrorLine = ({ children }: { children: ReactNode }) => <p className="error">{children}</p>;
/** A small button. `sign` is the icon before its text. New text is a new element: else a phone, where nothing leaves a button, keeps showing it as if the mouse is on it. */
export function Small({ label, sign, ...rest }: { label: string; sign?: string } & React.ComponentProps<"button">) {
  return <button className="copy" type="button" {...rest}><Fragment key={label}>{sign && <Icon name={sign} />}<span>{label}</span></Fragment></button>;
}
export function CopyButton({ text, label = "Copy", title }: { text: () => string; label?: string; title?: string }) {
  const [done, setDone] = useState<boolean | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = async () => {
    setDone(await copyText(text()));
    clearTimeout(timer.current); timer.current = setTimeout(() => setDone(null), 1500);
  };
  return <Small label={done === null ? label : done ? "Copied" : "Could not copy"} sign={done === null ? "copy" : done ? "check" : "no"} title={title} onClick={copy} />;
}
/** A command for a terminal. */
export const Command = ({ text }: { text: string }) => <div className="command"><code>{text}</code><CopyButton text={() => text} /></div>;
type ChoiceProps = { sign: string; label: string; note?: string; /** How it is now, at the end of the row. */ value?: string; fn: (button: HTMLButtonElement) => void; bad?: boolean; /** Makes it a switch that stays open. */ on?: boolean; name?: string };
/** A row in a menu: an icon, a name, a note. */
export function Choice({ sign, label, note, value, fn, bad, on, name }: ChoiceProps) {
  const isSwitch = on !== undefined;
  return <button className={bad ? "bad" : undefined} type="button" data-set={name} role={isSwitch ? "switch" : undefined} aria-checked={on} onClick={(e) => { if (!isSwitch) closeDialog(); fn(e.currentTarget); }}>
    <Fragment key={name && String(on)}><Icon name={sign} /><b>{label}</b>{note && <small>{note}</small>}{value && <small className="value">{value}</small>}{isSwitch && <i className="switch" aria-hidden="true" />}</Fragment>
  </button>;
}
export const OptionList = ({ of }: { of: Options }) => of.map(([value, label]) => <option key={value} value={value}>{label}</option>);
type QuietProps = Omit<React.ComponentProps<"select">, "onChange" | "value"> & { value: string; pick: (value: string) => void; text: string; /** Left out where there is no room for it. */ wide?: string; sign?: string };
/** A select that looks like plain text. The real one lies on top, so a tap opens the phone's own list. */
export function QuietSelect({ value, pick, text, wide, sign, children, ...rest }: QuietProps) {
  return <label className="quiet" data-value={value}>{sign && <em><Icon name={sign} /></em>}<span>{text}{value && wide && <i>{wide}</i>}</span><select {...rest} value={value} onChange={(e) => pick(e.target.value)}>{children}</select></label>;
}
export function useMedia(query: string): boolean {
  return useSyncExternalStore((changed) => { const m = matchMedia(query); m.addEventListener("change", changed); return () => m.removeEventListener("change", changed); }, () => matchMedia(query).matches);
}
