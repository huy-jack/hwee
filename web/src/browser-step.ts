/* What Claude does in its browser, in words. The panel shows it under the page. */
const quoted = (v: unknown) => (typeof v === "string" && v ? ` “${v.length > 60 ? `${v.slice(0, 59)}…` : v}”` : "");
const host = (v: unknown) => (typeof v === "string" && URL.canParse(v) ? ` ${new URL(v).host || v}` : " a page");
type Input = Record<string, unknown>;
/** Now, and after it. What Claude types is not here: it can be long, and the page shows it. */
const WORDS: Record<string, (i: Input) => [string, string]> = {
  navigate: (i) => [`opens${host(i.url)}`, `opened${host(i.url)}`],
  navigate_back: () => ["goes back", "went back"],
  click: (i) => [`clicks${quoted(i.element) || " in the page"}`, `clicked${quoted(i.element) || " in the page"}`],
  hover: (i) => [`points at${quoted(i.element) || " the page"}`, `pointed at${quoted(i.element) || " the page"}`],
  type: (i) => [`types in${quoted(i.element) || " a field"}`, `typed in${quoted(i.element) || " a field"}`],
  fill_form: () => ["fills in a form", "filled in a form"],
  select_option: (i) => [`chooses in${quoted(i.element) || " a list"}`, `chose in${quoted(i.element) || " a list"}`],
  press_key: () => ["presses a key", "pressed a key"],
  file_upload: () => ["adds a file", "added a file"],
  snapshot: () => ["reads the page", "read the page"],
  find: () => ["searches the page", "searched the page"],
  take_screenshot: () => ["takes a picture", "took a picture"],
  wait_for: () => ["waits for the page", "waited for the page"],
  tabs: () => ["looks at the tabs", "looked at the tabs"],
  resize: () => ["changes the size", "changed the size"],
  close: () => ["closes the browser", "closed the browser"],
};
/** Null: this tool is not of a browser. `detail` is what the tool got, as JSON. It is cut when it is long. */
export function stepWords(name: string, detail: string): { now: string; past: string } | null {
  const what = name.match(/^mcp__.*__browser_(\w+)$/)?.[1];
  if (!what) return null;
  let input: Input = {};
  try { input = JSON.parse(detail) ?? {}; } catch { /* cut: then without its name */ }
  const [now, past] = Object.hasOwn(WORDS, what) ? WORDS[what](input) : ["works in the page", "worked in the page"];
  return { now, past };
}
