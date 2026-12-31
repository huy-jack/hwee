/** Of the messages between the extension and Hwee, as in src/chromes.ts. */
export const SPEAKS = 1;
/** Why Hwee ended a line, as in src/chromes.ts. */
export const ENDS = { unknown: 4401, code: 4403, late: 4408, twice: 4409, old: 4426 } as const;

/** What stays in this Chrome. The secret is only for this line: with it nobody can log in to Hwee. */
export type Me = { site: string; id: string; secret: string; name: string };
/** `state` is for the popup and the button. */
export type Status = { state: "off" | "trying" | "on" | "bad"; text: string };
/** From Hwee: a session wants this Chrome, or not any more; a Playwright starts; the user pressed Stop there. `key` and `title` are of the session. */
export type FromHwee = { ask?: number; cancel?: number; open?: string; stop?: 1; key?: string; title?: string };
/** To Hwee, beside the sign of life. */
export type ToHwee = { answer: number; yes: "yes" | "no" | "busy" } | { failed: string; why: string } | { state: Pick<Access, "used" | "sites"> & { passwords: string[]; /** Of these sessions, the next step is refused because of it. */ waits: string[] } };
/** `line` and `name`: the popup asks to connect with a line that you copied. */
export type Asked = { site: string; line: string; name: string };
/** For the popup, and a part of it for Hwee. `sessions`: the names that Hwee gave. `passwords`: a page of this session has one that Claude did not type. */
export type Access = { used: boolean; sites: string[]; blocked: string[]; sessions: { key: string; title: string; password: boolean; waits: boolean }[] };
/** In the small window. `who` comes from Hwee, and `site` was made from an address by this extension. */
export type Question = { id: string; kind: "use" | "site"; who: string; site?: string };
/** From the pages of the extension to its background part. */
export type Order = { do: "answer"; id: string; yes: boolean; /** Also after Stop. */ always?: boolean } | { do: "allow"; site: string; always?: boolean } | { do: "disallow"; site: string } | { do: "forget" } | { do: "anyway"; key: string };

/** The line from Settings, Security: "https://box.example.ts.net/#/chrome/" and 64 letters and numbers. */
export function parseLine(text: string): { site: string; line: string } | null {
  const at = text.trim().match(/^(https?:\/\/[^/\s#?]+)\/#\/chrome\/([0-9a-f]{64})$/);
  return at && URL.canParse(at[1]) ? { site: new URL(at[1]).origin, line: at[2] } : null;
}
export const lineOf = (site: string) => `${site.replace(/^http/, "ws")}/api/chrome/ws`;
/** One for each Playwright that works here. The number works once, for a few seconds. */
export const dataOf = (site: string, ticket: string) => `${site.replace(/^http/, "ws")}/api/chrome/line/${ticket}`;
/** After a break: half a second, then slower, up to 30 seconds. */
export const nextWait = (wait: number) => Math.min(wait * 2, 30_000);
/** Nothing updates an extension that was loaded by hand, so the popup says when Hwee has a newer one. "" when not. */
export function newerOf(newest: unknown, mine: string): string {
  if (typeof newest !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(newest)) return "";
  const a = newest.split(".").map(Number), b = mine.split(".").map(Number), i = a.findIndex((n, k) => n !== (b[k] ?? 0));
  return i >= 0 && a[i] > (b[i] ?? 0) ? newest : "";
}
/** The name of a site and its buttons, each as its text, what a screen reader says, and what it does. */
export function row(site: string, ...all: [text: string, label: string, press: (b: HTMLButtonElement) => void][]): HTMLLIElement {
  const li = document.createElement("li"), name = document.createElement("span"); name.textContent = site;
  li.append(name, ...all.map(([text, label, press]) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.ariaLabel = label; b.addEventListener("click", () => press(b)); return b; })); return li;
}
