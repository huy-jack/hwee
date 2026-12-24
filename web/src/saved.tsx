import { useEffect, useRef, useState } from "react";
import { attempt, call, loadSaved } from "./api.ts";
import { get, nameOf, set, useApp } from "./state.ts";
import type { Profile } from "./types.ts";
import { panel, Small, Soft } from "./ui.tsx";

/** Above an empty message box. A tap fills the box and does not send: "merge" is one tap away from a mistake. */
export function SavedRow({ write }: { write: (text: string) => void }) {
  const [p] = useState(() => get().profile), saved = useApp((s) => s.saved[p]) ?? [];
  useEffect(() => void loadSaved(p), [p]);
  return <div className="saved" aria-label="Saved prompts" onMouseDown={(e) => e.preventDefault() /* the box keeps the focus, and the phone its keyboard */}>
    {saved.map((t) => <button key={t} type="button" title={t} onClick={() => write(t)}>{t}</button>)}
    <button className="edit" type="button" onClick={() => savedPanel(p)}>{saved.length ? "Edit" : "Save a prompt"}</button>
  </div>;
}
export const savedPanel = (p: Profile) => void panel("Saved prompts", <SavedPrompts p={p} />);
function SavedPrompts({ p }: { p: Profile }) {
  const saved = useApp((s) => s.saved[p]) ?? [], text = useRef<HTMLTextAreaElement>(null), save = useRef<HTMLButtonElement>(null);
  const change = (button: HTMLButtonElement, what: "add" | "remove", value: string) => attempt(button, async () => {
    const { prompts } = await call(`/api/prompts/${what}`, { profile: p, text: value });
    set({ saved: { ...get().saved, [p]: prompts } });
    if (what === "add" && text.current) text.current.value = "";
  });
  return <>
    <Soft>{`For ${nameOf(p)}, on all your devices. A tap puts one in the message box. It is not sent yet.`}</Soft>
    <ul className="mcp">{saved.map((t) => <li key={t}><b>{t}</b><Small label="Remove" onClick={(e) => change(e.currentTarget, "remove", t)} /></li>)}</ul>
    <form onSubmit={(e) => { e.preventDefault(); if (text.current!.value.trim()) void change(save.current!, "add", text.current!.value); }}>
      <textarea ref={text} rows={2} maxLength={2000} placeholder="A prompt you use often" aria-label="New saved prompt" />
      <div className="actions"><button ref={save} className="btn primary" type="submit">Save</button></div>
    </form>
  </>;
}
