import { useMemo, useState } from "react";
import en from "../../docs/guide.md?raw";
import vi from "../../README.vi.md?raw";
import { setLang, type Lang } from "./first.tsx";
import { topicsOf, type Topic } from "./guide.ts";
import { Icon } from "./icons.tsx";
import { Page, render } from "./markdown.tsx";
import { Chips, SECTIONS } from "./settings.tsx";
import { useApp } from "./state.ts";

/* Settings, Help: the guide itself, in two languages. */
function Text({ text }: { text: string }) {
  const of = useMemo(() => {
    const made = render(text, { base: null, breaks: false });
    // A place in Hwee opens here, and not in a new tab.
    for (const n of made.nodes) if (n instanceof Element) for (const a of n.querySelectorAll('a[href^="#/"]')) a.removeAttribute("target");
    return made;
  }, [text]);
  return <Page of={of} />;
}
/** The text is made when you open the part. */
function Part({ of: { title, text }, begins }: { of: Topic; begins: boolean }) {
  const [open, setOpen] = useState(begins);
  return <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary><Icon name="right" />{title}</summary>{open && <Text text={text} />}</details>;
}
export function Help() {
  const lang = useApp((s) => s.lang), topics = useMemo(() => {
    const all = topicsOf(lang === "vi" ? vi : en, Object.fromEntries(Object.entries(SECTIONS).map(([key, [name]]) => [name, key])));
    return lang === "vi" ? all.slice(1) : all; // the Vietnamese file begins with the install, and who reads this has done that
  }, [lang]);
  return <>
    <Chips label="Language of the guide" of={[["vi", "Tiếng Việt"], ["en", "English"]]} value={lang as Lang} pick={setLang} />
    <div className="guide set" lang={lang}>{topics.map((t, i) => <Part key={`${lang} ${t.title}`} of={t} begins={i === 0} />)}</div>
  </>;
}
