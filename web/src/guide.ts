export type Topic = { title: string; text: string };
const REPO = "https://github.com/huy-jack/hwee/blob/main";
/** The parts of a guide, for the page. The files are the ones that GitHub shows, so there is one text for both. `sections`: the name of each part of the settings, with its address. */
export function topicsOf(guide: string, sections: Record<string, string>): Topic[] {
  return guide.split(/^## /m).slice(1).map((part) => {
    const end = part.indexOf("\n"), text = part.slice(end)
      .replace(/^> \[!\w+\]\n/gm, "") // only GitHub knows this line
      .replace(/\]\((?:\.\.\/)?(README\.md[^)]*)\)/g, `](${REPO}/$1)`)
      .replace(/\*\*Settings\*\*, (?:mục )?\*\*([^*]+)\*\*/g, (words, name: string) => (Object.hasOwn(sections, name) ? `[${words}](#/settings/${sections[name]})` : words));
    return { title: part.slice(0, end).replace(/^\d+\. /, "").trim(), text: text.trim() };
  });
}
