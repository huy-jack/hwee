import { sawNews } from "./api.ts";
import { isNew } from "./first.tsx";
import { store } from "./lib.ts";
import { get, set, useApp, type State } from "./state.ts";
import type { NewsItem } from "./types.ts";

/* What is new after an update: one card on the start page, in the row of the other offers. It blocks nothing, and it is there from the start of the page or not at all. */
/** Where "Show me" goes. `can`: this profile has it. An item whose place is off here does not show. */
const TARGETS: Record<string, { can: (s: State) => boolean; go: () => void }> = {
  awake: { can: () => true, go: () => { location.hash = "#/settings/awake"; } },
  todo: { can: (s) => s.agenda?.on === true, go: () => {
    // Where both lists show, the field to add gets the cursor. Behind the switch the list takes the place of the sessions, and no keyboard opens over it.
    const both = matchMedia("(min-width: 1100px)").matches;
    if (!both) { store.set("hometab", "agenda"); set({ tab: "agenda" }); }
    requestAnimationFrame(() => { const list = document.getElementById("agenda"); list?.scrollIntoView({ block: "nearest" }); if (both) list?.querySelector<HTMLInputElement>(".addrow input")?.focus(); });
  } },
};
const shownIn = (s: State): NewsItem[] => (s.news?.items ?? []).filter((i) => !Object.hasOwn(TARGETS, i.target) || TARGETS[i.target].can(s));
/** Only on the start page, and never for somebody who is new: the first steps come first. */
export const hasNews = (s: State) => s.listLoaded && !s.login && !s.offer && !isNew(s) && !s.view && !s.setPage && shownIn(s).length > 0;

export function NewsCard() {
  const shown = useApp(hasNews), news = useApp((s) => s.news);
  if (!shown || !news) return null;
  const items = shownIn(get()), [one] = items, more = /^https:\/\//.test(news.more) ? news.more : "";
  const can = (i: NewsItem) => Object.hasOwn(TARGETS, i.target), show = (i: NewsItem) => { void sawNews([i.id]); TARGETS[i.target].go(); };
  return <section id="whatsnew" className={items.length === 1 ? "newer one" : "newer"} aria-label={`New in Hwee ${news.version}`}>
    <small>{`New in Hwee ${news.version}`}</small>
    {items.map((i) => <div key={i.id}><h4>{i.title}</h4><p>{i.text}</p>{items.length > 1 && can(i) && <button className="btn" type="button" onClick={() => show(i)}>Show me</button>}</div>)}
    <div className="actions">{more && <a className="btn" href={more} target="_blank" rel="noreferrer">All changes</a>}<button className="btn" type="button" onClick={() => void sawNews(items.map((i) => i.id))}>Got it</button>
      {items.length === 1 && can(one) && <button className="btn primary" type="button" onClick={() => show(one)}>Show me</button>}</div></section>;
}
