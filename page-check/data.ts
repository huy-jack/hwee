/** Made-up data for the page tests. It covers every kind of row, message and panel. No real name, path or secret. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { PNG as Picture } from "pngjs";
import type { NamedFile, SessionFile, SessionFiles } from "../src/files.ts";
import { isFinished, namesIn } from "../src/named.ts";
import type { Gallery, Group, Piece } from "../src/gallery.ts";
import type { Link, Named, Ticket, TicketLook } from "../src/tickets.ts";
import type { Item } from "../src/transcript.ts";
import type { FolderLook } from "../src/folders.ts";
import type { Change, Folder, Pr } from "../src/work.ts";
import type { Listed as Session } from "../src/asking.ts";
import type { Agenda } from "../src/agenda.ts";
import { stateOf, type Row as AgendaRow } from "../src/agenda-rules.ts";
export { stateOf };
import type { News } from "../src/news.ts";

export const NOW = Date.parse("2026-12-23T10:00:30Z");
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const REPO = "/home/me/dev/shop", TREE = `${REPO}/.claude/worktrees/checkout-fix-ab12cd`;

const session = (n: number, title: string, more: Partial<Session>): Session => ({ id: id(n), profile: "acme", title, cwd: REPO, control: "full", status: "idle", updatedAt: NOW - n * 7 * MIN, answeredAt: 0, line: "", prs: [], ...more }) as Session;
export const ID = { bash: id(1), plan: id(2), question: id(3), terminal: id(4), halted: id(5), waits: id(6), busy: id(10), background: id(11), idle: id(20), pinned: id(21), prs: id(22), seen: id(23), stopped: id(30), old: id(31), other: id(50) };
export const rooms = { rooms: [
  { profile: "acme", name: "Acme", room: { known: true, extra: false, models: [], windows: [{ name: "5-hour", used: 100, resets: new Date(NOW + 4 * 3_600_000).toISOString() }, { name: "Weekly", used: 84.4, resets: new Date(NOW + 50 * 3_600_000).toISOString() }, { name: "Weekly Fable", used: 12, resets: null, model: "Fable" }] } },
  { profile: "private", name: "Private", room: { known: false, extra: false, models: [], windows: [] } }] };
/** Where a session can go on: one that can, and one that is not turned on. */
export const targets = (over: object = {}) => ({ title: "Copy the settings page", cwd: "/home/me/dev/shop", tokens: { whole: 152_340, brief: 1_240 }, targets: [{ profile: "private", name: "Private", block: "", why: "", warn: "", paid: false, known: true, windows: [{ name: "5-hour", used: 12, resets: null }, { name: "Weekly", used: 40, resets: null }], model: "opus", models: [{ value: "opus", displayName: "Opus" }, { value: "sonnet", displayName: "Sonnet" }], ...over }] });
export const sessions = (): Session[] => [
  session(1, "Fix the checkout total", { status: "needs-you", line: "Runs the tests", ask: { requestId: "r1", tool: "Bash", text: "npm test -- --run checkout", whole: true, more: 0 } }),
  session(2, "Plan the search page with a very long name that does not fit on one line of the list", { status: "needs-you", cwd: TREE, ask: { requestId: "r2", tool: "ExitPlanMode", text: "1. Read the page\n2. Change the query", whole: false, more: 2 } }),
  session(3, "Choose a colour", { status: "needs-you", ask: { requestId: "r3", tool: "AskUserQuestion", text: "Which colour do you want for the main button?", whole: false, more: 0 } }),
  session(4, "Open in the terminal", { status: "needs-you", control: "view", held: { pid: 4001, app: "herdr", terminal: true }, line: "Waits for permission" }),
  session(5, "Cut off by a restart", { status: "needs-you", halted: true, line: "Was moving files" } as Partial<Session>),
  session(6, "Waits without a request", { status: "needs-you", line: "Shall I go on with the second part?" }),
  session(10, "Build the report", { status: "busy", line: "Reads src/report.ts", prs: [12] }),
  session(11, "Background check", { status: "busy", control: "background", line: "Looks at the logs", cwd: "/home/me/dev/tools" }),
  session(20, "Copy the settings page", { answeredAt: NOW + 10_000, line: "Done. The page is ready.", prs: [7] }),
  session(21, "Pinned: release notes", { line: "Three notes are left." }),
  session(22, "Two pull requests", { cwd: TREE, prs: [41, 42], line: "Both are open." }),
  session(23, "In another program", { control: "view", held: { pid: 4002, app: "Claude Desktop", terminal: false }, line: "Idle there for two days" }),
  session(30, "Yesterday's cleanup", { control: "resume", status: "stopped", updatedAt: NOW - 20 * HOUR, line: "Removed 4 files." }),
  session(31, "Last week", { control: "resume", status: "stopped", updatedAt: NOW - 6 * DAY }),
];
export const others = (): Session[] => [session(50, "Work on the other profile", { profile: "private", cwd: "/home/me/dev/other", line: "Ready" })];

export const diff = "@@ -1,4 +1,5 @@ function total()\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n return a + b;\n@@ -20,2 +21,2 @@ function sum()\n-old\n+new\n\\ No newline at end of file";
const LONG = `# Result

The page is **ready**. Look at \`src/total.ts\` and docs/notes.md, or at /home/me/dev/shop/shots/new-page.png.

1. First
2. Second with [a link](https://example.com/page) and [a file](docs/plan.md)

- [x] Tests
- [ ] Release

| File | Lines | Note |
|---|---|---|
| \`src/pages/public/checkout/summary-of-the-order.tsx\` | 120 | long path |
| a.ts | 3 | short |

\`\`\`ts
const total = (rows: number[]) => rows.reduce((a, b) => a + b, 0);
\`\`\`

> A quote with ![a picture](shots/new-page.png) and ![outside](https://example.com/x.png).

Vietnamese text: Xin chào, tôi đã sửa xong. <img src=x onerror=alert(1)>`;
/** A real picture of 40 x 30 points. */
export const PNG = (() => { const p = new Picture({ width: 40, height: 30 }); for (let i = 0; i < p.data.length; i += 4) p.data.set([(i / 4) % 40 * 6, 120, 200, 255], i); return Picture.sync.write(p); })();
/** One second of a tone, and one second of a white square that moves, 160 x 90 points. */
export const WAV = (() => { const rate = 8_000, b = Buffer.alloc(44 + rate * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + rate * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(rate * 2, 40); for (let i = 0; i < rate; i++) b.writeInt16LE(Math.round(Math.sin(i / 3) * 8_000), 44 + i * 2); return b; })();
export const WEBM = Buffer.from("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAO6EU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgcFNu4xTq4QcU7trU6yCA6jsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBEiYREezmqTYCGQ2hyb21lV0GGQ2hyb21lFlSua6mup9eBAXPFh8Q1t6Lpq+eDgQFV7oEBhoVWX1ZQOOCKsIGguoFaU8CBAR9DtnUBAAAAAAAC2+eBAKBAq6HngQAAADAHAJ0BKqAAWgAKhwiFhYiZhIg4AgNH4oyJPsnZOjdP1UKbgjTTB1b2tRAukvuHLXnagj8I1CzkyCiWfw7Ea9UQMmD8qzvctFAmsZPb5LhKpO9ZeiyvRS9lhfDTKdpkcIHMQHWhv6a97oEBpbhQBQCdASqgAFoACocIhYWImYSIOAIABigPCHVUmu4h1VJruIdVSa7iHVUmu4h1VJruIbwA/uuuAKBAhaHigQDIAHEFACoRwAAYABveb/QAErnGnV9rJ5VvGnTGQHtaH8pL0NbWIe/g66YnuvBsjCj8qzvctFG/HI8LTV7pErMxqEnxf0uTboBsKu3OazNTnBspv3CObBbr7WnulNYOKIB1oZumme6BAaWUEQIAKhHAABgAGFgv9AAIgIEAAAD7gQCg8KHNgQGQADEFACoRwAAazAwAbrs7zQBCHjOWhhaXOlKg9ED1ycazLcT9JHdk5eDTe44Y/Ks73LRSJkTUrzo0GwWNRSwWfWlQiHNCJm/wVAB1oZumme6BAaWUEQIAKhHAABgAGFgv9AAIgIEAAAD7gcig5KHAgQJZADEFACoRwAAYABkVL/QABe9UpPkUwuM6j0SrAy0KKiT3mhMWEG7bvj/RmkxI/Ks73LRR8brXBeub8Bm8QHWhm6aZ7oEBpZQRAgAqEcAAGAAYWC/0AAiAgQAAAPuCAZCg3qG6gQMhAPEEACoRwAAYABl17/QACSP0n+O6yMM410ns5eOC8uiLB3w/YR8bz4+OIPyrO9y0UiuzQLf/AHWhm6aZ7oEBpZQRAgAqEcAAGAAYWC/0AAiAgQAAAPuCAlmg6KHEgQPsAFEFACoRwAAYABntL/QAC/4vFF4Xn+eAXqEOQlITc5rwOTP+dA14BKiFyLLCAPyrO9y0Ub8cjwtNXtwV+1CToYB1oZumme6BAaWUEQIAKhHAABgAGFgv9AAIgIEAAAD7ggMhHFO7a427i7OBALeG94EB8YHB", "base64");
export const items = (): Item[] => [
  { kind: "user", text: "Make the total right.\nThen tell me.", uuid: "u1" },
  { kind: "tool", id: "t1", name: "Read", summary: `${REPO}/src/total.ts`, detail: "src/total.ts" },
  { kind: "result", id: "t1", text: "export const total = 1;", error: false },
  { kind: "tool", id: "t2", name: "Read", summary: `${REPO}/docs/notes.md`, detail: "docs/notes.md" },
  { kind: "tool", id: "t3", name: "Edit", summary: `${REPO}/src/total.ts`, detail: "", diff: "-const b = 2;\n+const b = 3;\n same" },
  { kind: "tool", id: "t4", name: "Bash", summary: "npm test", detail: "npm test" },
  { kind: "result", id: "t4", text: "1 test failed", error: true },
  { kind: "tool", id: "t5", name: "mcp__linear__get_issue", summary: "ENG-1", detail: "{}" },
  { kind: "tool", id: "t6", name: "WebSearch", summary: "vite", detail: "vite" },
  { kind: "text", text: LONG, uuid: "a1" },
  { kind: "user", text: "Look at these\n@\"/home/me/.local/share/hwee/files/0a1b2c3d/report.pdf\"", uuid: "u2", photos: [`data:image/png;base64,${PNG.toString("base64")}`] },
  { kind: "tool", id: "t7", name: "Agent", summary: "Look for the cause", detail: "Look for the cause" },
  { kind: "result", id: "t7", text: "", error: false },
  { kind: "note", text: "The conversation was made shorter." },
  { kind: "shell", id: "", command: "ls", output: "" },
  { kind: "shell", id: "", command: "", output: "a.ts\nb.ts" },
  { kind: "shell", id: "sh1", command: "false", output: "no", failed: true },
  { kind: "text", text: "The second answer.\nIt has two lines.", uuid: "a2" },
  { kind: "text", text: "And a last word.", uuid: "a3" },
];
export const meter = { model: "claude-opus-5-6", context: 42.4, cost: 1.234, fiveHour: { used: 61, resets: "2026-12-23T12:00:00Z" }, sevenDay: { used: 96, resets: "2026-12-27T12:00:00Z" } };
export const work = [{ id: "w1", kind: "agent", title: "Looks for the cause", detail: "12 steps", background: true }, { id: "w2", kind: "command", title: "npm run dev", detail: "", background: true }];
export const todos = [{ id: "1", title: "Read the code", status: "completed" }, { id: "2", title: "Change the total", status: "in_progress" }, { id: "3", title: "Run the tests", status: "pending" }];
/** What a session made, for the right sidebar. */
export const results = {
  done: [{ id: "d1", kind: "command", title: "npm test", state: "good", note: "", at: NOW - 2 * MIN }, { id: "d2", kind: "agent", title: "Look for the cause of the wrong total in the basket", state: "good", note: "", at: NOW - 9 * MIN }, { id: "d3", kind: "command", title: "npm run lint", state: "bad", note: "exit code 1", at: NOW - 25 * MIN }, { id: "d4", kind: "command", title: "npm run dev", state: "end", note: "stopped", at: NOW - 3 * HOUR }, { id: "d5", kind: "workflow", title: "Review", state: "good", note: "", at: NOW - 4 * HOUR }, { id: "d6", kind: "command", title: "npm ci", state: "good", note: "", at: NOW - 5 * HOUR }],
  shots: [],
  links: [{ url: "https://example.com/guide/checkout", text: "The guide", at: NOW - 6 * MIN }, { url: "https://www.example.com/a-long-address/that/does-not-fit/on-one-line-of-the-list?with=words", text: "", at: NOW - HOUR }],
  files: [{ path: `${REPO}/docs/plan.md`, at: NOW - HOUR }],
  media: [],
};
/** A page as a picture, with the size that its name says: "home-1280x800.png". */
const pages = new Map<string, Buffer>();
export function pictureOf(path: string): Buffer {
  const m = path.match(/(\d+)x(\d+)[^/]*$/);
  if (!m) return PNG;
  const [w, h] = [+m[1], +m[2]], hue = [...path].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7), key = `${w} ${h} ${hue}`, was = pages.get(key);
  if (was) return was;
  const p = new Picture({ width: w, height: h }), main = [60 + hue % 150, 80 + (hue * 7) % 120, 120 + (hue * 3) % 110], bar = Math.round(Math.min(64, h / 8)), row = Math.max(24, Math.round(w / 16));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const line = Math.floor((y - bar) / row), inText = y > bar && x > w * .06 && x < w * (.4 + ((line * 37 + hue) % 50) / 100) && (y - bar) % row > row * .3 && (y - bar) % row < row * .62;
    p.data.set([...(y < bar || (line % 6 === 1 && x > w * .06 && x < w * .3 && y > bar) ? main : inText ? [196, 200, 208] : [250, 250, 252]), 255], (y * w + x) * 4);
  }
  const png = Picture.sync.write(p); pages.set(key, png); return png;
}
/** One picture, video or sound of a conversation, as the server says it. */
export const piece = (path: string, more: Partial<Piece> = {}): Piece => { const m = path.match(/(\d+)x(\d+)[^/]*$/), full = path.startsWith("/") ? path : `${REPO}/${path}`, kind = /\.(wav|mp3)$/.test(path) ? "sound" : /\.(webm|mp4)$/.test(path) ? "video" : "image";
  return { id: `p${path.replaceAll(/[^\w]/g, "-")}`, kind, name: path.split("/").pop()!, path: full, file: { size: 184_000, changed: NOW - 5 * MIN }, copy: "", show: "file", width: m ? +m[1] : 0, height: m ? +m[2] : 0, at: NOW - 5 * MIN, forYou: true, later: false, older: false, yours: false, choices: [], deleted: null, ...more }; };
/** Groups, and which text names what: "<uuid>" to the names in it. A name finds the piece whose path ends with it. */
export function galleryOf(groups: Group[], texts: Record<string, string[]>): Gallery {
  const named: Gallery["named"] = {};
  for (const [uuid, names] of Object.entries(texts)) named[uuid] = names.map((as) => { const g = groups.find((g) => g.pieces.some((p) => p.path.endsWith(as)))!; return { as, group: g.id, id: g.pieces.find((p) => p.path.endsWith(as))!.id, set: true }; });
  return { groups: [...groups].sort((a, b) => b.id - a.id), named };
}
const PAGES = ["home", "cart", "pay", "login", "search", "help", "about", "terms", "orders", "address", "invoice", "refund", "coupon", "gift", "wish", "stock", "store", "news", "jobs", "press"];
/** A conversation with pictures of every shape and number. */
export const pictures = (() => {
  const g = (id: number, text: string, minutes: number, pieces: Piece[]): Group => ({ id, text, at: NOW - minutes * MIN, pieces: pieces.map((p) => ({ ...p, at: NOW - minutes * MIN })) }), out = (name: string) => `out/${name}`;
  const nine = PAGES.slice(0, 9).map((n) => piece(out(`${n}-1280x800.png`))), twenty = PAGES.map((n) => piece(out(`phone-${n}-390x844.png`))), check = (n: number, w: number, h: number): Piece => piece(`check-${n}-${w}x${h}.png`, { id: `c${n}`, name: "Browser screenshot", path: "", file: null, copy: `${9000 + n}-0`, show: "copy", width: w, height: h, forYou: false });
  const groups = [
    g(1, "Is the banner fine?", 200, [piece(out("banner-1600x300.png"))]),
    g(2, "Take pictures of all pages on the phone", 90, twenty),
    g(3, "Now the same on the computer, and list what is wrong", 60, [...nine, ...[1, 2, 3].map((n) => check(n, 1280, 800))]),
    g(4, "Show me the new checkout page, on a computer and on a phone, and make a short video of the whole way from the cart to the end", 5, [
      piece(out("checkout-1280x800.png"), { name: "The checkout page on a computer" }), piece(out("checkout-390x844.png"), { name: "The same page on a phone" }), piece(out("whole-page-1280x5200.png"), { name: "All of the page" }),
      piece("out/demo.webm", { name: "The way from the cart to the end" }), piece("out/voice.wav", { name: "The new sound" }), piece(out("old-800x600.png"), { file: null, copy: "77-0", show: "copy" }), piece(out("lost-800x600.png"), { file: null, show: "none" }),
      piece("logo.png", { file: null, show: "none", choices: [`${REPO}/site/images/logo.png`, `${REPO}/packages/a-long-name-of-a-package/images/logo.png`] }), ...[4, 5].map((n) => check(n, 1280, 800)), check(6, 390, 844)]),
  ];
  const p = (name: string) => `${REPO}/out/${name}`, items = [
    { kind: "user", uuid: "u1", text: "Is the banner fine?" }, { kind: "text", uuid: "x1", text: `Yes. It is one line high.\n\n![The banner](${p("banner-1600x300.png")})` },
    { kind: "user", uuid: "u2", text: "Take pictures of all pages on the phone" }, { kind: "text", uuid: "x2", text: `All 20 pages work on the phone.\n\n${twenty.map((x) => `![${x.name}](${x.path})`).join("\n\n")}\n\nNothing is cut off.` },
    { kind: "user", uuid: "u3", text: "Now the same on the computer, and list what is wrong" }, { kind: "text", uuid: "x3", text: `Two things are wrong.\n\n| Page | File | Result |\n|---|---|---|\n${nine.map((x, i) => `| ${PAGES[i]} | \`out/${x.name}\` | ${i % 4 ? "fine" : "the menu is too low"} |`).join("\n")}\n\nI can repair both.` },
    { kind: "user", uuid: "u4", text: groups[3].text }, { kind: "tool", id: "t1", name: "Read", summary: p("checkout-1280x800.png"), detail: "out/checkout-1280x800.png" },
    { kind: "text", uuid: "x4", text: `The checkout page is ready.\n\n![The checkout page on a computer](${p("checkout-1280x800.png")})\n![The same page on a phone](${p("checkout-390x844.png")})\n![All of the page](${p("whole-page-1280x5200.png")})\n\nThe video is [the whole way](out/demo.webm), and the sound is in \`out/voice.wav\`.\n\nThe page before was \`out/old-800x600.png\`. I also used \`logo.png\` and ![The first try](${p("lost-800x600.png")}).\n\nShall I merge it?` },
  ];
  return { items, gallery: galleryOf(groups, { x1: [p("banner-1600x300.png")], x2: twenty.map((x) => x.path), x3: nine.map((x) => `out/${x.name}`), x4: [p("checkout-1280x800.png"), p("checkout-390x844.png"), p("whole-page-1280x5200.png"), "out/demo.webm", "out/voice.wav", "out/old-800x600.png", "logo.png", p("lost-800x600.png")] }) };
})();
/** The files on the made-up computer, by full path. "keys": it is there and stays closed. `later`: it changed after your next message. */
type Kept = { size?: number; minutes?: number; later?: true };
type Disk = Record<string, "keys" | Kept>;
const DISK: Disk = { [`${REPO}/src/total.ts`]: {}, [`${REPO}/docs/notes.md`]: {}, [`${REPO}/docs/plan.md`]: {} };
export const fileId = (path: string) => createHash("sha1").update(path).digest("hex").slice(0, 16);
const viewOf = (path: string): SessionFile["view"] => (/\.pdf$/.test(path) ? "pdf" : /\.[ct]sv$/.test(path) ? "table" : /\.md$/.test(path) ? "markdown" : isFinished(path) ? "none" : "text");
/** What the server says about the files of a conversation. The spelling of each name comes from the real code. */
export function filesIn(items: Item[], disk: Disk = DISK): SessionFiles {
  const files = new Map<string, SessionFile>(), named: SessionFiles["named"] = {};
  const texts = items.flatMap((i, n) => (i.kind === "text" && i.uuid ? [{ uuid: i.uuid, text: i.text, ends: (items[n + 1]?.kind ?? "user") === "user", at: NOW - (items.length - n) * MIN }] : []));
  for (const { uuid, text, ends, at } of texts) {
    const cards = new Set<string>();
    const all = namesIn(text).flatMap(({ as, path, line, block }): NamedFile[] => {
      const full = resolve(REPO, path), whole = path.startsWith("/"), found = full in disk ? [full] : whole ? [] : Object.keys(disk).filter((p) => p.endsWith(`/${path}`)), one = { as, line, block, card: false, later: false };
      if (!found.length) return whole && /\.\w+$/.test(path) ? [{ ...one, path: full, state: "gone", ids: [] }] : [];
      if (found.some((p) => disk[p] === "keys")) return [{ ...one, path: found[0], state: "keys", ids: [] }];
      for (const p of found) {
        const { size = 14_000, minutes = 5 } = disk[p] as Kept;
        files.set(p, { id: fileId(p), name: p.split("/").pop()!, path: p, size, changed: NOW - minutes * MIN, at, group: isFinished(p) ? "finished" : /\.(md|txt|html)$/.test(p) ? "document" : "other", view: viewOf(p) });
      }
      if (found.length > 1) return [{ ...one, path: "", state: "choose", ids: found.map(fileId) }];
      const card = ends && isFinished(found[0]) && !cards.has(found[0]);
      if (card) cards.add(found[0]);
      return [{ ...one, path: found[0], state: "file", ids: found.map(fileId), card, later: Boolean((disk[found[0]] as Kept).later) }];
    });
    if (all.length) named[uuid] = all;
  }
  return { files: [...files.values()].sort((a, b) => b.at - a.at), named, last: texts.at(-1)?.uuid ?? "", whole: true, open: true };
}
/** Answers that name a file and draw nothing: an address for a link that nobody uses, and comments. */
export const emptyTalk = ["[x]: out/orders.csv", "<!-- see out/orders.csv -->", "<!-- a -->\n\n<!-- out/orders.csv and out/orders.xlsx -->\n"].flatMap((text, n): Item[] => [{ kind: "user", uuid: `eu${n}`, text: "Say nothing" }, { kind: "text", uuid: `e${n}`, text }]);
/** A conversation with every kind of name: files that get a card, code, one that is gone, one with keys, one name of two files, and odd links. `origin`: where Hwee itself is. */
export function fileTalk(origin = "https://hwee.test") {
  const out = (name: string) => `${REPO}/out/${name}`, months = Array.from({ length: 12 }, (_, i) => `month-${String(i + 1).padStart(2, "0")}.csv`), long = `${REPO}/packages/${"a-folder-with-a-long-name/".repeat(7)}archive.tar.gz`;
  const disk: Disk = {
    [out("checkout-report-december.pdf")]: { size: 160_000 }, [out("orders.csv")]: { size: 48_000, minutes: 90 }, [out("orders.xlsx")]: { size: 61_000, minutes: 90 }, [out("báo cáo 50%.docx")]: { size: 22_000, minutes: 1, later: true }, [out("all-pages.zip")]: { size: 128_000_000, minutes: 90 }, [out("slides.pptx")]: { size: 2_400_000, minutes: 90 },
    ...Object.fromEntries(months.map((m) => [out(m), { size: 9_000, minutes: 60 }])), [out("numbers.xlsx")]: { size: 31_000, minutes: 40 }, [`${REPO}/dist/app.zip`]: { size: 4_100_000 }, [`${REPO}/dist/site.tgz`]: { size: 900_000 }, [long]: { size: 12_000 }, [out("raw.zip")]: { size: 5_000 }, [out("new.pdf")]: { size: 80_000, minutes: 0 },
    ...Object.fromEntries(["src/a.ts", "src/data.ts", "src/server.ts", "src/__init__.py", "packages/cart/index.ts", "packages/a-long-name-of-a-package/src/index.ts", "docs/my rules.md", "docs/one/readme.md", "docs/two/readme.md"].map((p) => [`${REPO}/${p}`, {}])), [`${REPO}/.env.local`]: "keys",
  };
  const rows = months.map((m, i) => `| ${i + 1} | \`out/${m}\` |`).join("\n");
  const items: Item[] = [
    { kind: "user", uuid: "u1", text: "Make the report" },
    { kind: "text", uuid: "f1", text: `The report is ready. It has 4 pages.\n\n[checkout-report-december.pdf](<${out("checkout-report-december.pdf")}>)\n\nThe numbers in it are from this morning.` },
    { kind: "user", uuid: "u2", text: "Now everything for the meeting" },
    { kind: "text", uuid: "f2", text: `Here are all five files:\n\n- \`out/orders.csv\`\n- out/orders.xlsx\n- [The letter](<${out("báo cáo 50%.docx")}>)\n- \`out/all-pages.zip\`\n- The slides are in out/slides.pptx.\n\nRead the letter first.` },
    { kind: "user", uuid: "u3", text: "One file for each month" },
    { kind: "text", uuid: "f3", text: `Done, 12 files.\n\n| Month | File |\n|---|---|\n${rows}\n\nEach one has the same columns.` },
    { kind: "user", uuid: "u4", text: "And the new start page?" },
    { kind: "text", uuid: "f4", text: "The page and its numbers:\n\n- The page: `out/home-1280x800.png`\n- The numbers: `out/numbers.xlsx`\n\nBoth are from today." },
    { kind: "user", uuid: "u0", text: "Which links are there?" },
    { kind: "text", uuid: "f0", text: `Some odd links: [one](http:/api/sessions), [two](http:api/sessions), [three](HTTP:/api/sessions), [four](http:/api/a.png), [five](//${origin.replace(/^\w+:\/\//, "")}/api/sessions), [six](http://%zz/), [seven](/api/sessions), <a href="\\api\\sessions">eight</a>, [nine](server1.ts:12), [this session](${origin}/#/s/acme/1), [the web](https://example.com/x) and [a letter](mailto:me@example.com). See \`readme.md\`.\n\n<map><area href="/api/sessions" alt="an area"></map><math><mtext href="/api/sessions">a formula</mtext></math> <svg width="60" height="20"><a xlink:href="/api/sessions"><text y="15">drawn</text></a><a href="/api/sessions"><text x="40" y="15">too</text></a></svg>\n\n<div>Raw words</div> The pack is out/raw.zip and it is new.` },
    { kind: "user", uuid: "u5", text: "Which files did you change?" },
    { kind: "text", uuid: "f5", text: [
      "Start with src/data.ts.", "| File | What is new |\n|---|---|\n| `a.ts` | The total |\n| `data.ts` | The source of a.ts |\n| [the server](server.ts:120) | A new route, see src/server.ts:120-140 |\n| src/__init__.py | It is empty |",
      `The rules are in [my rules](<${REPO}/docs/my rules.md#L5>), and the first try is [a.ts on the web](https://example.com/a.ts).`,
      `- The old log is gone: ${REPO}/logs/old-build.log\n- The password is in \`.env.local\`.\n- \`index.ts\` is new.\n- I used [the plan](/x/gone.md) and [the notes](notes/unknown). It is on <a data-href="https://example.com" href="/api/sessions">this page</a>.`, "```bash\nnode src/a.ts\n```",
    ].join("\n\n") },
    { kind: "user", uuid: "u6", text: "Pack it" },
    { kind: "text", uuid: "f6", text: `Two packages:\n\n\`\`\`\n${REPO}/dist/app.zip\n${REPO}/dist/site.tgz\n\`\`\`\n\nThe old one is ${long}.` },
  ];
  const gallery = galleryOf([{ id: 4, text: "And the new start page?", at: NOW - 40 * MIN, pieces: [piece("out/home-1280x800.png")] }], { f4: ["out/home-1280x800.png"] });
  return { items, disk, long, gallery };
}
/** What all sessions together left on the disk. */
export const allMedia = (() => {
  const sum = (files: number, mb: number) => ({ files, bytes: mb * 1_000_000 }), titles = ["Two pull requests", "A long title of a session that made a great number of screenshots of every page", ...PAGES.map((p) => `Check the ${p} page`)];
  return { looks: null, problem: "", stamp: "s1", at: NOW, total: sum(4704, 2800), checks: [sum(2350, 1400), sum(1820, 1100), sum(1410, 900)],
    talks: titles.map((title, i) => ({ profile: "acme", id: id(700 + i), title, at: NOW - i * DAY, checks: [sum(300 - i * 9, 210 - i * 9), sum(260 - i * 9, 200 - i * 9), i < 3 ? sum(0, 0) : sum(200 - i * 9, 190 - i * 9)], forYou: sum(i % 3 * 4, i) })) };
})();
export const outputs: Record<string, object> = {
  d1: { title: "npm test", kind: "command", text: `${"ok a test\n".repeat(80)}\n12 tests, all pass\n`, cut: true, markdown: false },
  d2: { title: "Look for the cause", kind: "agent", text: "## Found it\n\nThe price of the **second** row is added twice. See `src/total.ts`.", cut: false, markdown: true },
  w2: { title: "npm run dev", kind: "command", text: "Ready on port 5195\n", cut: false, markdown: false },
};
export const bash = { requestId: "p1", tool: "Bash", input: { command: "rm -r dist\nnpm run build", description: "Build again from nothing" }, always: ["Bash(npm run build:*)"] };
export const edit = { requestId: "p2", tool: "Edit", input: { file_path: `${REPO}/src/total.ts` }, diff: "-a\n+b\n c", always: [] };
export const tool = { requestId: "p3", tool: "mcp__mail__send", input: { to: "a", text: "b" }, always: [] };
export const question = { requestId: "p4", tool: "AskUserQuestion", always: [], input: { questions: [
  { question: "Which colour?", multiSelect: false, options: [{ label: "Blue", description: "As now" }, { label: "Green", description: "New" }] },
  { question: "Which pages?", multiSelect: true, options: [{ label: "Home", description: "The first page" }, { label: "Cart", description: "The cart" }] }] } };
export const catalog = { commands: [{ name: "compact", description: "Make the context shorter" }, { name: "clear", description: "Start with an empty context" }, { name: "review", description: "Review a &lt;branch&gt;" }, { name: "deploy", description: "Compare and ship" }],
  models: [{ value: "default", displayName: "Default (recommended)", description: "" }, { value: "opus", displayName: "Opus 5.6", description: "" }, { value: "sonnet", displayName: "Sonnet 5.6", description: "" }] };
const change = (path: string, kind: Change["kind"], plus: number, minus: number, more: Partial<Change> = {}): Change => ({ path, kind, plus, minus, binary: false, hidden: false, stamp: `s-${path.length}`, ...more });
/** The folders on the computer, for the window that chooses one. The rules are those of src/folders.ts, made short. */
const PLACES = ["~/dev", "~/dev/acme", "~/dev/new", "~/dev/new-page", "~/dev/new-page/docs", "~/dev/shop", "~/dev/tools", "~/Documents", "~/Downloads", ...Array.from({ length: 12 }, (_, i) => `~/photos ${2010 + i}`)];
export function look(profile: string, text: string): FolderLook {
  const path = text.replace(/(.)\/+$/, "$1"), opened = text.endsWith("/"), at = opened ? path : path.replace(/\/[^/]*$/, ""), part = opened ? "" : path.slice(at.length + 1), git = /^~\/dev\/[^/]+$/.test(path);
  const row = (p: string) => ({ path: p, name: p.slice(at.length + 1), git: /^~\/dev\/[^/]+$/.test(p), owner: profile !== "acme" && p === "~/dev/acme" ? "Acme" : "" });
  const folders = PLACES.filter((p) => p.startsWith(`${at}/`) && !p.slice(at.length + 1).includes("/") && p.slice(at.length + 1).toLowerCase().includes(part.toLowerCase())).map(row);
  const is = { path, git: false, up: opened && at !== "~" ? at.replace(/\/[^/]*$/, "") : "", folders, more: 0 };
  if (profile !== "acme" && path.startsWith("~/dev/acme")) return { ...is, state: "no", say: "This folder belongs to the profile Acme. Switch to it first, or change its folders in Settings, Profiles." };
  if (path === "~" || PLACES.includes(path)) return { ...is, state: "ok", git, say: git ? "This folder is a Git project." : "This folder exists. It is not the top of a Git project." };
  return folders.length ? { ...is, state: "part", say: "No folder has exactly this name. Choose one below, or write on." } : { ...is, state: "no", say: `There is no folder “${part}” in ${at}.` };
}
export const folders = (): Folder[] => [
  { path: REPO, branch: "fix-total", base: "origin/main", commits: 2, more: 3, mine: [], mineCommits: 0, mineMore: 0, openFiles: [change("src/total.ts", "changed", 2, 1), change("docs/notes.md", "untracked", 4, 0)],
    branchFiles: [change("src/total.ts", "changed", 12, 3), change("docs/notes.md", "untracked", 4, 0, { viewed: "again" }), change("src/pages/public/cart.tsx", "added", 40, 0), change("src/pages/public/old.tsx", "deleted", 0, 22), change("src/lib/money.ts", "renamed", 0, 0, { old: "src/money.ts" }), change("logo.png", "added", 0, 0, { binary: true }), change("private.txt", "added", 1, 0, { hidden: true })] },
  { path: TREE, branch: "checkout-fix", base: "", commits: 0, more: 0, mine: [], mineCommits: 0, mineMore: 0, openFiles: [change("a.ts", "changed", 1, 1)], branchFiles: [change("a.ts", "changed", 1, 1)] },
];
const pr = (number: number, title: string, more: Partial<Pr>): Pr => ({ on: "github", repo: "acme/shop", number, url: `https://github.com/acme/shop/pull/${number}`, title, state: "open", author: "dev-one", base: "main", head: "fix-total", text: "Fixes the total.\n\n- [x] tests", made: NOW - 2 * DAY, ended: 0, endedBy: "", review: "none", reviewers: [], conflict: "no",
  checks: [{ name: "test", url: "https://example.com/1", state: "good", seconds: 95 }, { name: "lint", url: "", state: "good", seconds: 0 }, { name: "docs", url: "", state: "skip", seconds: 0 }], commits: [{ id: "abc1234", url: `https://github.com/acme/shop/pull/${number}/commits/abc1234`, title: "Fix the total", who: "dev-one", at: NOW - 3 * HOUR }],
  talk: [{ who: "dev-two", at: NOW - 2 * HOUR, kind: "comment", text: "Looks `good`." }], files: 2, plus: 12, minus: 3, ...more });
export const prs = (): Pr[] => [
  pr(41, "Make the total right", { review: "approved", reviewers: [{ who: "dev-two", kind: "approved" }], files: 5, talk: [{ who: "dev-two", at: NOW - 2 * HOUR, kind: "comment", text: "Looks `good`." }, { who: "dev-two", at: NOW - HOUR, kind: "approved", text: "" }] }),
  pr(42, "Search page", { state: "draft", conflict: "yes", review: "changes", reviewers: [{ who: "dev-three", kind: "changes" }], checks: [{ name: "test", url: "https://example.com/2", state: "bad", seconds: 12 }, { name: "build", url: "", state: "wait", seconds: 0 }], talk: [{ who: "dev-three", at: NOW - 30_000, kind: "changes", text: "Please change the name." }] }),
  pr(40, "Old work", { state: "merged", ended: NOW - DAY, endedBy: "dev-two", review: "approved" }),
  pr(39, "Dropped", { state: "closed", ended: NOW - 3 * DAY, checks: [], conflict: "unknown" }),
  pr(38, "Cannot read", { error: "GitHub did not answer." }),
];
/** One row of the to-do list, as the server sends it. Without more, it is a row of your own that is not started. Its state words follow its step, as on the server. */
export const todoRow = (key: string, title: string, more: Partial<AgendaRow> = {}): AgendaRow => ({ key, kind: "own", title, ref: "", url: "", group: "new", step: "new", lead: "", why: "", first: false, level: 0, priority: "", from: more.level || more.priority ? "ticket" : "",
  state: stateOf(more.step ?? "new", undefined, undefined, more.first), status: "", say: title, folder: "", at: NOW - HOUR, ...more });
const pull = (n: number) => ({ kind: "pr" as const, ref: `#${n}`, url: `https://github.com/acme/shop/pull/${n}`, folder: REPO });
/** What the list shows with GitHub and no ticket service: rows of your own, your pull requests, one that waits for your review, and an issue. */
export const agenda = (): Agenda => ({ on: true, undo: false, sources: [{ name: "GitHub", at: NOW - 2 * 60_000, problem: "" }], rows: [
  todoRow("own:first", "Write the release notes for version 2", { group: "move", first: true }),
  todoRow("own:asks", "Make the search faster", { group: "move", step: "asks", lead: "Claude asks you", why: "Shall I add an index on the name, or cache the result?", session: { id: ID.question, profile: "acme", closed: false, more: 0 } }),
  todoRow("pr:github:acme/shop#41", "Make the total right", { ...pull(41), group: "move", step: "ready", lead: "Ready to merge", why: "#41 is approved, all checks passed", session: { id: ID.prs, profile: "acme", closed: false, more: 1 } }),
  todoRow("pr:github:acme/shop#42", "Search page", { ...pull(42), group: "move", step: "failed", lead: "Checks failed", why: "#42 cannot merge before they pass" }),
  todoRow("pr:github:acme/shop#45", "Show the tax of each line", { ...pull(45), group: "move", step: "review", lead: "Review asked", why: "dev-two asks your review of #45" }),
  todoRow("own:works", "Move the basket to the new design", { group: "wait", step: "works", lead: "Claude works on it", why: "", session: { id: ID.busy, profile: "acme", closed: false, more: 0 } }),
  todoRow("pr:github:acme/shop#44", "A longer name for a pull request, so that it does not fit in one line of the list on a small screen", { ...pull(44), group: "wait", step: "waits", lead: "Waits for a review", why: "#44 is open, all checks passed" }),
  todoRow("own:paused", "Look at the slow test", { step: "paused", lead: "Paused", why: "Its session is under Earlier", session: { id: ID.stopped, profile: "acme", closed: true, more: 0 } }),
  todoRow("issue:acme/shop#12", "The invoice has the wrong date", { kind: "issue", ref: "#12", url: "https://github.com/acme/shop/issues/12", why: "Assigned to you", folder: REPO }),
  todoRow("own:new", "Ask the bank about the new fee"),
] });
/** What is new after an update: the to-do list, and with `more` a second item that this page has no place for. */
export const news = (more = false): News => ({ version: "1.40.0", more: "https://github.com/huy-jack/hwee/releases", items: [...(more ? [{ id: "later", title: "Something that a newer server knows", text: "This page has no place to show it, so it only says it.", target: "a-place-of-later" }] : []), { id: "to-do", title: "A to-do list on your start page", text: "What you type, your pull requests and issues on GitHub, and your tickets in Linear and Jira. Hwee sorts them by who has to act.", target: "todo" }] });
const ticketRow = (id: string, title: string, priority: string, level: number, more: Partial<AgendaRow> = {}) => todoRow(`ticket:${id}`, title, { kind: "ticket", ref: id, url: `https://linear.app/shop/issue/${id}`, why: "Todo", status: "Todo", priority, level, say: `${id}: ${title}`, ...more });
/** The list with Linear and Jira too, in the order of the rules: the priority of a ticket goes before the rest. An urgent ticket that nobody started, one that is in progress without a session, one without a priority, and two with low priority. */
export const agendaTickets = (): Agenda => { const { rows, sources, ...rest } = agenda(); return { ...rest, sources: [...sources, { name: "Linear", at: NOW - 4 * 60_000, problem: "" }, { name: "Jira", at: NOW - 4 * 60_000, problem: "" }], rows: [
  ...rows.filter((r) => r.first), ticketRow("OPS-7", "Pay the invoice", "Urgent", 4, { group: "move", step: "urgent", lead: "Urgent priority, not started", why: "Todo" }), ...rows.filter((r) => r.group === "move" && !r.first), ...rows.filter((r) => r.group === "wait"),
  ticketRow("ENG-1", "Make the total right", "High", 3, { why: "In Progress, no session yet", status: "In Progress", state: "Started" }), ticketRow("SHOP-5", "Show the date of the order", "Hoch", 0, { url: "https://acme.atlassian.net/browse/SHOP-5", why: "Ready for dev", status: "Ready for dev" }), ...rows.filter((r) => r.group === "new"), ticketRow("OPS-4", "Renew the certificate", "", 0), ticketRow("ENG-2", "Tidy the notes", "Low", 1), ticketRow("ENG-6", "A new colour for the button", "Low", 1)] }; };
/** The same shape from Bitbucket: other words, open tasks, and no answer of GitHub. */
export const bitbucketPrs = (): Pr[] => { const one = (n: number, title: string, more: Partial<Pr>): Pr => pr(n, title, { on: "bitbucket", url: `https://bitbucket.org/acme/shop-web/pull-requests/${n}`, repo: "acme/shop-web", tasks: 0, checks: [{ name: "Pipeline for the pull request", url: "https://bitbucket.org/acme/shop-web/pipelines/results/5", state: "good", seconds: 1042 }], commits: [{ id: "def5678", url: "https://bitbucket.org/acme/shop-web/commits/def5678", title: "Change the basket", who: "Dev One", at: NOW - 3 * HOUR }], ...more }); return [
  one(12, "Change the basket", { tasks: 2, talk: [{ who: "Dev Two", at: NOW - HOUR, kind: "comment", text: "`src/total.ts:12`\n\nIs this right, @Dev One?" }] }),
  one(11, "Merged with one commit", { state: "merged", ended: NOW - DAY, endedBy: "Dev Two", review: "approved", checks: [], unread: true }),
  one(10, "Another way", { state: "closed", ended: NOW - 2 * DAY, files: null, plus: 0, minus: 0 }),
  one(9, "Pull request #9", { error: "Claude is not connected to Bitbucket in this profile.", connect: true }),
]; };
/** The ticket of a session. By default there is none, and no connection. */
export const ticketLook = (more: Partial<TicketLook> = {}): TicketLook => ({ set: false, off: false, wait: false, main: null, none: false, others: 0, ticket: null, at: 0, problem: "", trouble: "", ...more });
export const ticket: Ticket = { service: "Linear", ref: "r1", desk: false, id: "ENG-123", statusId: "s3", statuses: [{ id: "s1", name: "Backlog", group: "todo" }, { id: "s2", name: "In Progress", group: "doing" }, { id: "s3", name: "In Review", group: "doing" }, { id: "s4", name: "Done", group: "done" }, { id: "s5", name: "Canceled", group: "dropped" }], url: "https://linear.app/shop/issue/ENG-123", title: "The total of an order is wrong when it has more than one discount", status: { name: "In Review", group: "doing" }, priority: "High", person: "dev-one", changed: NOW - 2 * HOUR, older: true,
  text: "## What happens\n\nTwo discounts count **once**.\n\n- Put two discounts on an order\n- Look at the `total`\n\n![the wrong page](https://uploads.linear.app/a/b.png)", pulls: [{ title: "Search page", url: "https://github.com/acme/shop/pull/42" }],
  talk: [{ id: "c1", who: "dev-two", at: NOW - DAY, text: "I see it too, with the order in `docs/notes.md`." }, { id: "c2", who: "GitHub", at: NOW - 3 * HOUR, text: "A pull request is open." }] };
export const mine = (more: Partial<TicketLook> = {}) => ticketLook({ set: true, main: { id: "ENG-123", url: ticket.url, why: "branch", service: "Linear" }, others: 2, ticket, at: NOW - 20_000, ...more });
/** One of a service desk in Jira. */
export const desk: Ticket = { ...ticket, service: "Jira", ref: "", desk: true, id: "HELP-12", url: "https://acme.atlassian.net/browse/HELP-12", title: "The basket is empty after the login", older: false, pulls: [], statusId: "now", statuses: [{ id: "11", name: "To Do", group: "todo" }, { id: "now", name: "In Review", group: "doing" }, { id: "31", name: "Done", group: "done" }] };
export const deskLook = (more: Partial<TicketLook> = {}) => mine({ main: { id: desk.id, url: desk.url, why: "message", service: "Jira" }, others: 0, ticket: desk, ...more });
/** All of them, after "Connect". */
export const linked: Record<Link["service"], Link> = { Linear: { service: "Linear", state: "on", where: ["shop"], how: "claude" }, Jira: { service: "Jira", state: "on", where: ["acme.atlassian.net"], how: "claude" }, Bitbucket: { service: "Bitbucket", state: "on", where: ["acme"], how: "claude" } };
export const links: Link[] = [{ service: "Linear", state: "on", where: ["shop"], how: "claude" }, { service: "Jira", state: "none", where: [], how: "claude mcp add --scope user --transport http atlassian https://mcp.atlassian.com/v2/mcp" }, { service: "Bitbucket", state: "none", where: [], how: "claude mcp add --scope user --transport http atlassian https://mcp.atlassian.com/v2/mcp" }];
export const named: { list: Named[]; more: number; problem: string } = { list: [{ id: "ENG-123", count: 14, title: ticket.title, status: ticket.status }, { id: "ENG-98", count: 3, title: "Discounts in the list of orders", status: { name: "Done", group: "done" } }, { id: "OPS-7", count: 1, title: "", status: null }], more: 0, problem: "" };
export const prFiles = [{ ...change("src/total.ts", "changed", 2, 1), text: diff }, { ...change("logo.png", "changed", 0, 0), text: null }, { ...change("b.ts", "renamed", 0, 0, { old: "a.ts" }), text: null }];
export const doc = { path: `${REPO}/docs/notes.md`, changed: NOW - 3 * HOUR, text: `---\ntitle: Notes\n---\n# Notes\n\n[Go to the end](#the-end) and see other/file.md.\n\n${"A line of text.\n\n".repeat(40)}## The end\n\nDone.` };
export const mcp = [{ name: "claude.ai Calendar", status: "needs-auth", error: "", from: "claudeai", tools: 0 }, { name: "linear", status: "connected", error: "", from: "user", tools: 1 }, { name: "browser", status: "failed", error: "Could not start", from: "project", tools: 0 }, { name: "mail", status: "connected", error: "", from: "plugin", tools: 12 }];
export const context = { percentage: 42.4, totalTokens: 84_800, maxTokens: 200_000, parts: [{ name: "Messages", tokens: 60_000 }, { name: "System", tokens: 900 }, { name: "Tools", tokens: 23_900 }] };
export const matches = [{ who: "you", text: "Make the total right, and then check the total again.", at: "2026-12-22T09:00:00Z" }, { who: "claude", text: "The **total** is right. See docs/notes.md.", at: "2026-12-22T09:05:00Z" }, { who: "tool", text: "Bash npm test total", at: "" }];
export const found = [{ id: id(20), title: "Copy the settings page", cwd: REPO, changed: NOW - 5 * HOUR, matches: matches.slice(0, 2) }, { id: id(31), title: "Last week", cwd: TREE, changed: NOW - 6 * DAY, matches: matches.slice(2) }];
/** An answer with commands: one to run, one that can do harm, one to fill in, one for another place, and some that are no command. */
const block = (language: string, text: string) => `\`\`\`${language}\n${text}\n\`\`\``;
export const commands = ["Run this:", block("bash", "npm test"), "Then clean up:", block("sh", "rm -rf dist"), "Or fill in the name:", block("bash", "git switch <branch name>"), block("bash", "sudo reboot"), block("bash", "ssh box"), block("shell", "$ ls\n$ pwd"), block("bash", "# only a comment"), block("ts", "const a = 1;"), block("bash", `echo ${"a-long-word-".repeat(16)}`)].join("\n\n");

/* The server: memory and disk, in MB. This one is Ubuntu in WSL, so it has every number. */
export const health = (memory = "ok", more: object = {}) => ({ memory, disk: "ok", stale: null, waits: 0, why: memory === "ok" ? [] : ["Ubuntu has 5.1 GB of 23 GB memory free."], system: { wsl: true, name: "Ubuntu" }, ram: { free: memory === "ok" ? 14_800 : 5_200, total: 24_035, limits: { warn: 6_009, critical: 3_605 } }, swap: { used: 4_600, total: 8_192 }, stall: 0, windows: { free: 1_700, total: 32_500, commit: 31_000, limit: 34_374 }, drive: { name: "Windows drive C:", free: 462_000, total: 952_000, warn: 95_200, critical: 38_080, file: 316_000 }, ...more });
/** A small Linux server: no Windows and no swap. */
export const plain = () => health("ok", { system: { wsl: false, name: "Debian GNU/Linux" }, ram: { free: 2_600, total: 3_900, limits: { warn: 975, critical: 585 } }, swap: null, windows: null, drive: { name: "Disk", free: 21_000, total: 39_000, warn: 3_900, critical: 1_560, file: null } });
/** A Mac: macOS judges the memory, so little free memory has no limit of its own. */
export const mac = (memory = "ok") => health(memory, { why: memory === "ok" ? [] : [`macOS says that memory is ${memory === "warn" ? "low" : "almost used up"}.`], system: { wsl: false, name: "macOS" }, ram: { free: 3_100, total: 16_384, limits: null }, swap: { used: 1_023, total: 2_048 }, windows: null, drive: { name: "Disk", free: 120_000, total: 471_000, warn: 47_100, critical: 18_840, file: null } });
export const plainPoints = () => points("day").map((p) => ({ ...p, ram: Math.round(p.ram / 6), swap: 0, windows: null, disk: 21_000 }));
const using = (pid: number, mb: number, title: string | null, control = "full", status = "idle", idle: number | null = 60, limitGb = 0) => ({ pid, mb, limitGb, where: "~/dev/shop", age: 9_000, idle, session: title === null ? null : { id: id(pid), profile: "acme", title, control, status, ...(control === "view" ? { held: { pid, app: pid % 2 ? "herdr" : "Claude Desktop", terminal: pid % 2 === 1 } } : {}) } });
export const users = {
  users: [using(20, 2_800, "Copy the settings page", "full", "busy", 0, 6), using(21, 1_300, "A session in a terminal", "view"), using(22, 520, "Night work", "background", "idle", 40_000), using(23, 480, "Old question", "full", "idle", 20_000, 6), using(24, 300, null), using(25, 200, "Waits for you", "full", "needs-you", 0, 6), using(26, 90, "The last one", "view"), { ...using(27, 60, null), where: "~/.config/hwee", own: true }],
  stacks: [{ where: "~/dev/shop", cls: "server", owner: "session", mb: 300, count: 4, ports: ["5195"] }, { where: "?", cls: "browser", owner: "human", mb: 95, count: 1, ports: [] }],
  leftovers: [{ pid: 900, cls: "browser", where: "/tmp/old", mb: 620, age: 18_000, args: "chrome --type=renderer --a-very-long-line-of-arguments-that-does-not-fit-on-the-screen-of-a-phone", near: false }, { pid: 901, cls: "mcp", where: "~/dev/shop", mb: 11, age: 90_000, args: "npm exec mcp", near: false }, { pid: 902, cls: "server", where: "~/dev/shop", mb: 80, age: 7_200, args: "node server.js", near: true }],
  errors: [],
};
export const points = (range: string) => Array.from({ length: 60 }, (_, i) => ({ t: NOW - (60 - i) * (range === "day" ? 600_000 : 7_200_000), ram: Math.round(9_000 + 6_000 * Math.sin(i / 7)), swap: 4_600, windows: i > 20 && i < 28 ? null : 2_000 + 60 * i, disk: 462_000 - i * 100 }));
export const places = [{ id: "temp", name: "Temporary files", note: "/tmp", mb: 29_655, clean: false }, { id: "npm", name: "npm downloads", note: "npm downloads again what it needs", mb: 7_174, clean: true }, { id: "uv", name: "uv packages", note: "Removes only what no project uses", mb: null, clean: true }];

/** What `GET /api/usage` answers. */
const used = (id: string, title: string, cwd: string, last: number, fresh: number, output: number, cached: number) => ({ id, title, cwd, last: NOW - last * 60_000, fresh, output, cached });
export const uses = { total: { fresh: 130_330_000, output: 16_990_000, cached: 11_683_310_000 }, helpers: { fresh: 80_000_000, output: 7_000_000, cached: 90_000_000 }, more: 11, rest: { fresh: 412_000, output: 38_400, cached: 1_200_000 }, sessions: [
  used(ID.idle, "Copy the settings page", REPO, 12, 27_600_000, 3_290_000, 207_760_000), used(ID.busy, "A long name for a session that does not fit on one line of a phone or a small window", `${REPO}/.claude/worktrees/checkout-fix-a-very-long-name`, 300, 12_380_000, 1_510_000, 103_980_000),
  used("", "", "", 2000, 8_730_000, 2_040_000, 0), used("gone", "", "", 4000, 999_600, 950, 12_000)] };

/** Diagrams as Claude writes them: down, sideways and wide, with Vietnamese letters, and one with a mistake. */
const drawn = (text: string) => `\`\`\`mermaid\n${text}\n\`\`\``;
export const flow = drawn(`flowchart TB
  B["Your browser<br/>(dashboard page)"]
  P["Page service"]
  V["Viewer process"]
  S["Session service"]
  U(["Unix socket<br/>(your user only)"])
  B -->|"clicks, keys, take control (POST)"| P
  P -->|"pictures, tabs (SSE)"| B
  P -->|"fork, 1 per open panel, max 4"| V
  P -->|"hold on / off, every 30 s"| S
  V -->|"joins as 2nd client"| U
  S --> U`);
export const wideFlow = drawn(`flowchart LR
  B[Browser] -->|1 request| LB[Load balancer]
  LB -->|2 picks one| W1[Web server 1]
  LB -.->|or| W2[Web server 2]
  W1 & W2 -->|3 read first| C[(Shared cache)]
  W1 & W2 -->|4 only on a miss, then fill cache| D[(Shared database)]`);
export const plan = { requestId: "p1", tool: "ExitPlanMode", input: { plan: `# Search page\n\nTwo steps, about 1 hour.\n\n${flow}\n\n## Steps\n\n1. Read the page\n2. Change the query in \`search.ts\`\n\n\`\`\`sql\nSELECT id FROM pages\n\`\`\`` }, always: [] };
export const kinds: Record<string, string> = {
  sequence: drawn(`sequenceDiagram
  autonumber
  participant B as Browser
  participant S as Page service
  participant H as Session service
  B->>S: POST /message
  activate S
  S->>H: forward (unix socket)
  alt session is open
    H-->>S: 200 ok
  else held by a terminal
    H-->>S: 409 "taken over"
  end
  S-->>B: answer
  deactivate S
  Note over B,H: The stream stays open`),
  state: drawn(`stateDiagram-v2
  [*] --> Idle
  Idle --> Busy: message
  Busy --> NeedsYou: asks a question
  NeedsYou --> Busy: answer
  Busy --> Idle: done
  Idle --> [*]: close`),
  tables: drawn(`erDiagram
  USERS ||--o{ GENERATIONS : makes
  GENERATIONS ||--|{ CREDITS : costs
  USERS {
    int id PK
    string email UK
  }
  GENERATIONS {
    int id PK
    int user_id FK
    string status
  }`),
  classes: drawn(`classDiagram
  class Store {
    +get(key) string
    +set(key, value)
  }
  Store <|-- Redis
  Store <|-- Memory`),
  gantt: drawn(`gantt
  title Release
  dateFormat YYYY-MM-DD
  section Build
  Draw :done, a1, 2026-12-01, 5d
  Test :active, a2, after a1, 3d
  section Ship
  Go live :crit, after a2, 1d`),
  pie: drawn(`pie title Memory
  "Sessions" : 60
  "Page" : 10
  "Free" : 30`),
  mindmap: drawn(`mindmap
  root((Dashboard))
    Sessions
      Take over
      Fold
    Diagrams
      Picture`),
  git: drawn(`gitGraph
  commit
  branch diagrams
  commit
  checkout main
  merge diagrams`),
  own: drawn(`%%{init: {"theme": "forest"}}%%
flowchart TB
  A["Phản hồi lời chửi"] -->|"Tiếng Việt: ưu, ệ, ữ, đ"| B{"Đúng không?"}
  B -->|Có| C[Xong]:::good
  subgraph G [Máy chủ]
    C --> D[(Dữ liệu)]
  end
  classDef good fill:#d5f5e3,stroke:#1c7a45
  style A fill:#1d3557`),
};
export const brokenFlow = drawn("flowchart TB\n  A[never closed --> B\n  ->->");
