import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { attachment, attempt, getCatalog, isPhoto, MAX_PHOTOS } from "./api.ts";
import { boxes, type Box, type Later } from "./boxes.ts";
import { Icon } from "./icons.tsx";
import { checkFiles, filesChanged, filesOf } from "./kept.ts";
import { EFFORTS, fine, labelOf, SHORT_MODES, store, type Options } from "./lib.ts";
import { Says, usePainter, Words } from "./painter.tsx";
import { SavedRow } from "./saved.tsx";
import { forget } from "./send.ts";
import { askMoved } from "./shortcuts.tsx";
import { get, newKey, useApp, type Attached } from "./state.ts";
import { useSuggest, type Where } from "./suggest.tsx";
import { canTalk, PHONE, setTalks, talkSends } from "./talk.ts";
import { HoldButton } from "./hold.tsx";
import { isShell, rest, spoken } from "./text.ts";
import type { Profile } from "./types.ts";
import { OptionList, QuietSelect, useMedia } from "./ui.tsx";
import { useVoice } from "./voice.tsx";

type Props = {
  /** Its place in `boxes`. */ name: keyof typeof boxes;
  /** The name under which the browser keeps the text. It is another one as soon as you start an edit. */ draft: () => string; placeholder: string; /** A whole message, in grey while the box is empty. Tab puts it in the box. */ hint?: string; label: string; where: Where;
  picks?: ReactNode; /** The buttons at the end. `shell`: the text is a "!" command. */ act: (shell: boolean) => ReactNode;
  below?: ReactNode; /** With the saved prompts above it. */ saved?: boolean;
  /** Another value makes the box fit its height again. */ fit: string | number;
  onFocus?: () => void; shrink?: () => void; /** A promise: it is done when the message is out. */ submit: () => unknown;
  /** The id of the row that the arrow keys chose. */ chosen?: string;
  /** Shift+Tab goes to the next one. */ mode?: PickProps;
  /** Up and Down go through these, the newest first. */ earlier?: () => Promise<string[]>;
  /** Something that goes out with the message, above the text. With it an empty box can be sent too. */ chip?: ReactNode;
};
/**
 * The message box: menus and attachments above, the text, then its buttons.
 * The text area keeps its own text, so the keyboard, "undo" and writing in Vietnamese work as in any other. This only follows it.
 */
export function MessageBox({ name, draft, placeholder, hint, label, where, picks, act, below, saved, fit, onFocus, shrink, submit, chosen, mode, earlier, chip }: Props) {
  const files = filesOf(draft()), text = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLFormElement>(null), [value, setValue] = useState(() => store.get(draft(), "")), [filesTurn, setFilesTurn] = useState(0);
  const onText = (now: string) => { store.set(draft(), now); if (!now) forget(draft()); };
  const changed = () => { const now = text.current!.value; onText(now); flushSync(() => setValue(now)); void suggest.look(); };
  const suggest = useSuggest(text, where, () => changed()), painter = usePainter(text, where, () => files.length > 0);
  const shell = isShell(value) && !files.length, offer = !value && !files.length ? hint : "";
  /** Where you were in the text. A phone browser puts it at the start while the box has no focus. */
  const cursor = useRef({ text: "", at: [0, 0] }), keepCursor = () => { const t = text.current!; cursor.current = { text: t.value, at: [t.selectionStart, t.selectionEnd] }; };
  // On a phone an empty box is a button to hold. With text or files in it, you see them.
  const phone = useMedia(PHONE) && canTalk(), talks = useApp((s) => s.talks), [goes, setGoes] = useState(false), talking = phone && talks && !chip && (goes || (!value && !files.length));
  const put = (t: string) => { text.current!.value = t; changed(); text.current!.focus(); };
  // At the cursor, or over the text you chose. On a phone the keyboard stays closed.
  const voice = useVoice((words, sends) => {
    const t = text.current!, { value: before } = t, [from, to] = document.activeElement === t ? [t.selectionStart, t.selectionEnd] : cursor.current.text === before ? cursor.current.at : [before.length, before.length];
    t.setRangeText(spoken(before, from, to, words), from, to, "end"); keepCursor();
    // Not when you wrote on after the release, not a "!" command, and not while the message before this one still goes out.
    const out = sends && before === atRelease.current && !isShell(t.value) && !form.current!.querySelector("[type=submit]:disabled");
    if (out) setGoes(true);
    changed();
    if (fine()) t.focus();
    /** The whole box, to read and change it. */
    const show = () => { if (phone) onFocus?.(); };
    if (out) void Promise.resolve(submit()).finally(() => { setGoes(false); if (text.current?.value) show(); }); else show();
  }, () => { if (talking) return; onFocus?.(); if (fine()) text.current!.focus(); /* the button is off for a moment and loses the focus, and Enter has to end the recording */ }, phone && !talks && !value && !files.length ? () => setTalks(true) : undefined), atRelease = useRef("");
  const hold: Box["hold"] = (how) => {
    if (how === "start") return voice.start();
    if (how === "drop") return voice.drop();
    atRelease.current = text.current!.value;
    return voice.release(how === "send" && talkSends());
  };
  const grow = () => { const t = text.current!; t.style.height = "auto"; t.style.height = `${t.scrollHeight + 2}px`; painter.draw(); };
  const redraw = () => { if (text.current) flushSync(() => setFilesTurn(newKey())); };
  const take = (list: File[]) => void bring(list.map((f) => ({ name: f.name || "photo", photo: isPhoto(f), file: async () => f })));
  const bring = (list: Later[]) => Promise.all(list.map(({ name, photo, file }) => attempt(null, async () => {
    const to = draft(), files = filesOf(to), show = () => filesChanged(to); // you can go to another box while it loads
    if (photo && files.filter((f) => f.photo).length >= MAX_PHOTOS) throw new Error(`Send at most ${MAX_PHOTOS} photos at once.`);
    const f: Attached = { id: newKey(), name, busy: true, photo }, drop = () => { if (files.includes(f)) files.splice(files.indexOf(f), 1); };
    files.push(f); show();
    try { Object.assign(f, await attachment(await file()), { busy: false }); f.photo = Boolean(f.data); } catch (e) { drop(); throw e; } finally { show(); }
  })));

  const own = useRef<Box>(null);
  useLayoutEffect(() => { text.current!.value = value; }, []);
  useEffect(() => checkFiles(draft()), []);
  const took: Box["took"] = (sent) => {
    askMoved(); // a second press of the keys that sent it must not answer a request
    const t = text.current!;
    t.setRangeText("", 0, t.value.length - rest(t.value, sent).length, "preserve"); onText(t.value);
    flushSync(() => setValue(t.value));
  };
  useLayoutEffect(() => { own.current = { get draft() { return draft(); }, text: text.current!, take, bring, changed, redraw, grow, shrink, hold, hush: voice.drop, isEmpty: () => !text.current!.value && !filesOf(draft()).length, isBusy: () => filesOf(draft()).length > 0, took, clear: () => { askMoved(); text.current!.value = ""; onText(""); filesOf(draft()).length = 0; flushSync(() => setValue("")); filesChanged(draft()); } }; boxes[name] = own.current; });
  useLayoutEffect(() => () => { if (boxes[name] === own.current) boxes[name] = null; }, [name]);
  useLayoutEffect(grow, [value, filesTurn, fit, talking]);

  const past = useRef({ list: [] as string[], at: -1, text: "" });
  /** As in the terminal: from an empty box, and on as long as you do not change the text or move in it. Gives true when the key was for this. */
  const recall = (older: boolean): boolean => {
    const t = text.current!, p = past.current;
    const show = (at: number) => { p.at = at; p.text = t.value = p.list[at] ?? ""; onText(p.text); flushSync(() => setValue(p.text)); }; // no menu for a "/" here: it would take the next arrow key
    if (!t.value) {
      if (older) void attempt(null, async () => { const list = await earlier!(); if (text.current === t && !t.value && list.length) { p.list = list; show(0); } });
      return older;
    }
    if (t.value !== p.text || t.selectionStart !== t.value.length || t.selectionStart !== t.selectionEnd) return false;
    if (!older || p.at + 1 < p.list.length) show(p.at + (older ? 1 : -1));
    return true;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || suggest.key(e)) return;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey, { view } = get();
    if (offer && plain && !e.shiftKey && (e.key === "Tab" || e.key === "ArrowRight")) { e.preventDefault(); return put(offer); } // as in the terminal: Enter then sends it
    if (earlier && plain && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && recall(e.key === "ArrowUp")) return e.preventDefault();
    // While a request waits above the box, Shift+Tab goes to it as usual.
    if (mode && plain && e.shiftKey && e.key === "Tab" && !(view && (view.pending.length || view.halted))) {
      e.preventDefault();
      if (!mode.disabled) mode.pick(SHORT_MODES[(SHORT_MODES.findIndex(([m]) => m === mode.value) + 1) % SHORT_MODES.length][0]);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && fine() && (store.get("enter", "send") !== "line" || e.metaKey || e.ctrlKey)) { e.preventDefault(); form.current!.requestSubmit(); }
  };
  return <form ref={form} className={talking ? "talking" : undefined} onSubmit={(e) => { e.preventDefault(); if (voice.step === "hears") return voice.press(); /* first the words, then you send them */ if (voice.step !== "writes" && (text.current!.value.trim() || files.length || chip)) submit(); }}>
    {suggest.node}
    {saved && !talking && <SavedRow write={put} />}
    <div className={painter.kind === "cmd" ? "frame cmd" : "frame"}>
      <div className="box">
        {chip}
        <Tray files={files} remove={(f) => { files.splice(files.indexOf(f), 1); filesChanged(draft()); }} />
        <Words of={painter}>
          <textarea ref={text} name="text" rows={1} className={shell ? "mono" : undefined} placeholder={offer || placeholder} aria-label={label} aria-activedescendant={chosen}
            onInput={changed} onKeyDown={onKeyDown} onKeyUp={(e) => { if (e.key === "Escape") painter.draw(true); }} onFocus={onFocus} onBlur={() => { keepCursor(); painter.draw(); }} onScroll={(e) => { painter.paint.current!.scrollTop = e.currentTarget.scrollTop; }} />
          {offer && <button className="offer" type="button" aria-label={`Use the suggested message: ${offer}`} title={offer} onMouseDown={(e) => e.preventDefault()} onClick={() => put(offer)}><kbd>Tab</kbd><Icon name="use" /></button>}
        </Words>
        <Says of={painter} />
        <div className="ctl">
          {/* In the same tap, or an iPhone does not open its keyboard. */}
          {talking && <HoldButton voice={voice} hold={hold} goes={goes} label={name === "home" ? "Hold for a new session" : "Hold to talk"} write={() => { flushSync(() => setTalks(false)); text.current!.focus(); }} />}
          <AddFiles take={take} /><div className="picks">{picks}</div>{voice.node}{act(shell)}
        </div>
      </div>
      {below}
    </div>
  </form>;
}
const Tray = ({ files, remove }: { files: Attached[]; remove: (f: Attached) => void }) => <div className="photos" hidden={!files.length}>
  {files.map((f) => <button key={f.id} type="button" className={f.thumb ? undefined : "file"} aria-label={`Remove ${f.name}`} title={f.name} onClick={() => remove(f)}>
    {f.thumb ? <img src={f.thumb} alt="" /> : <span><Icon name="page" />{f.busy ? `Adding ${f.name}…` : f.name}</span>}<i aria-hidden="true"><Icon name="close" /></i>
  </button>)}
</div>;
function AddFiles({ take }: { take: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <span><button className="ico" type="button" aria-label="Attach files" title="Attach files" onClick={() => input.current!.click()}><Icon name="plus" /></button>
    <input ref={input} type="file" multiple hidden onChange={(e) => { take([...e.currentTarget.files!]); e.currentTarget.value = ""; }} /></span>;
}

/* ---------- the choices under the text ---------- */
/** The models of a folder, or only the one in use without a folder. A model that is not in the list, because an older version chose it, is added. */
export function useModels(value: string, cwd: string | null, of: Profile = get().profile) {
  const [list, setList] = useState<{ key: string; models: { value: string; displayName: string; codexEfforts?: string[] }[] }>();
  const key = `${of}:${cwd}`;
  useEffect(() => {
    if (cwd === null) return;
    let on = true;
    getCatalog(cwd, of).then((c) => { if (on) setList({ key, models: c.models }); }, () => {});
    return () => { on = false; };
  }, [cwd, of, key]);
  const all = list?.key === key ? list.models : [];
  const models: Options = all.length ? all.map((m) => [m.value, m.value === "default" ? "Default" : m.displayName]) : [["default", "Default"]];
  const allowed = all.find((m) => m.value === value)?.codexEfforts;
  const efforts: Options = allowed?.map((v) => [v, labelOf(EFFORTS, v) ?? v[0].toUpperCase() + v.slice(1)] as const) ?? EFFORTS;
  return { models: labelOf(models, value) ? models : [...models, [value, value] as const], efforts };
}
type PickProps = { value: string; pick: (value: string) => void; disabled?: boolean };
/** `usual` is what "Default" means now, when that is known. */
export function ModelPick({ models, usual = "Default model", ...rest }: PickProps & { models: Options; usual?: string }) {
  return <QuietSelect aria-label="Model" sign="model" text={rest.value === "default" ? usual : labelOf(models, rest.value)!} {...rest}><OptionList of={models} /></QuietSelect>;
}
export function ModePick(props: PickProps) {
  return <QuietSelect name="mode" aria-label="Permission mode" sign={props.value} text={labelOf(SHORT_MODES, props.value) ?? props.value} {...props}><OptionList of={SHORT_MODES} /></QuietSelect>;
}
export function EffortPick({ first, fixed, efforts, ...rest }: PickProps & { efforts: Options; first: string; /** You can only go from one level to another. */ fixed?: boolean }) {
  return <QuietSelect aria-label="Effort level" sign="effort" text={labelOf(efforts, rest.value) ?? (rest.value || "Effort")} wide=" effort" {...rest}><option value="" disabled={fixed}>{first}</option><OptionList of={efforts} /></QuietSelect>;
}
