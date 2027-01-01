/**
 * Runs the same clicks on the page of an older commit and on the page of this folder, and compares everything.
 *   node page-check/run.ts                 the page before React against the new one
 *   node page-check/run.ts --base=<commit> another commit (only one from before the build step)
 *   node page-check/run.ts --self          old against old: shows if the test itself is steady
 *   node page-check/run.ts --self --fault  the second page gets three small faults; it must find each one
 *   node page-check/run.ts --new           only the new page, only the checks
 *   node page-check/run.ts --font=Inter    draws the page in this font of the page: a Linux box has no good system font for pictures
 *   node page-check/run.ts --only=list     only scenarios with this in their name; --size=phone the same for the screen
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { PNG } from "pngjs";
import { capture } from "./capture.ts";
import * as data from "./data.ts";
import { Fixture, type Files } from "./fixture.ts";
import { scenarios } from "./scenarios.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "yes" : "");
const BASE = arg("base") || "18d9de3", OUT = arg("out") || join(tmpdir(), "page-compare"), ROOT = join(import.meta.dirname, "..");
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const TYPES: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", webmanifest: "application/manifest+json", woff2: "font/woff2" };

/** The page as it was in a commit, read from Git, so it is there also after the file is deleted. */
function oldFiles(change = (_path: string, text: string) => text): Files {
  const cache = new Map<string, Buffer | null>();
  const read = (path: string) => {
    if (path === "/marked.js") return readFileSync(join(ROOT, "node_modules/marked/lib/marked.umd.js"));
    if (path === "/purify.js") return readFileSync(join(ROOT, "node_modules/dompurify/dist/purify.min.js"));
    try { return execFileSync("git", ["-C", ROOT, "show", `${BASE}:public${path === "/" ? "/index.html" : path}`], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 9_000_000 }); } catch { return null; }
  };
  return (path, req, res) => {
    if (req.method !== "GET" || path.startsWith("/api/")) return false;
    if (!cache.has(path)) cache.set(path, read(path));
    const raw = cache.get(path), file = raw && /\.(js|css)$/.test(path) ? change(path, raw.toString()) : raw;
    res.setHeader("content-security-policy", CSP);
    if (!file) res.writeHead(404).end(); else res.writeHead(200, { "content-type": `${TYPES[path.split(".")[1] ?? "html"]}; charset=utf-8` }).end(file);
    return true;
  };
}
async function newFiles(): Promise<Files> {
  const { readPage, rulesOf, sendFile } = await import("../src/static.ts"), page = readPage(ROOT);
  return (path, req, res) => { res.setHeader("content-security-policy", rulesOf(path)); return !path.startsWith("/api/") && (sendFile(page, req, res, path) || (res.writeHead(404).end(), true)); };
}

export type Size = { name: string; width: number; height: number; dark: boolean; phone: boolean };
const SIZES: Size[] = [
  { name: "desktop", width: 1280, height: 800, dark: false, phone: false },
  { name: "phone", width: 390, height: 844, dark: true, phone: true },
  { name: "wide", width: 1800, height: 1000, dark: true, phone: false },
  { name: "small-phone", width: 375, height: 667, dark: false, phone: true },
  { name: "tablet", width: 900, height: 700, dark: false, phone: false },
];
type Shot = { name: string; lines: string[]; png: Buffer; log: string[]; /** What the pointer is over. */ hover: Rect | null };
type Rect = [number, number, number, number];
export type Test = {
  page: Page; fx: Fixture; phone: boolean; wide: boolean; size: Size;
  /** Waits until all answers are in and drawn. */ settle(ms?: number): Promise<void>;
  /** Keeps how the page is now, to compare it. */ snap(name: string): Promise<void>;
  go(hash?: string): Promise<void>; check(ok: unknown, what: string): void;
  click(selector: string): Promise<void>; key(...keys: string[]): Promise<void>;
};

/** What the page changes, in order. Then what it only reads: that order depends on the network anyway. */
const inOrder = (log: string[]) => [...log.filter((l) => !l.startsWith("GET ")), ...log.filter((l) => l.startsWith("GET ")).sort()];
async function play(browser: Browser, files: Files, name: string, size: Size): Promise<{ shots: Shot[]; problems: string[] }> {
  const fx = new Fixture(files), url = await fx.start(), problems: string[] = [], shots: Shot[] = [];
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: size.dark ? "dark" : "light", hasTouch: size.phone, isMobile: size.phone, locale: "en-GB", timezoneId: "UTC", permissions: ["clipboard-read", "clipboard-write"] });
  // Nothing may move by itself, or two pictures of the same page differ. A sheet made in code passes the page's security rules.
  await context.addInitScript((font) => { const still = new CSSStyleSheet(); still.replaceSync(font + "*, ::before, ::after, ::backdrop, ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; transition: none !important; caret-color: transparent !important; } #toast[hidden] { display: none !important; }"); document.adoptedStyleSheets = [still]; }, arg("font") ? `:root { --sans: "${arg("font")}", system-ui, sans-serif; } ` : "");
  // A phone starts with the button to hold. The other scenarios are about the message box behind it.
  if (name !== "hold") await context.addInitScript(() => { try { if (!localStorage.getItem("phonebox")) localStorage.setItem("phonebox", "write"); } catch { /* no page yet */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(4_000);
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("console", (m) => { if (/Content Security Policy|Warning:|React/i.test(m.text()) || (m.type() === "error" && !/Failed to load resource|ERR_/.test(m.text()))) problems.push(`console: ${m.text().slice(0, 300)}`); });
  // It runs until the pause. On a busy computer that takes some time, and a clock cannot go back: so it starts a minute before.
  await page.clock.install({ time: data.NOW - 60_000 });
  await page.clock.pauseAt(data.NOW + 1);
  let seen = 0;
  const settle = async (ms = 60) => {
    for (let round = 0; round < 3; round++) {
      for (let quiet = 0, tries = 0, at = -1; quiet < 4 && tries < 300; tries++) { await new Promise((r) => setTimeout(r, 8)); await page.evaluate(() => 0); quiet = fx.open || at !== fx.count ? 0 : quiet + 1; at = fx.count; }
      await page.clock.runFor(round ? 20 : ms);
    }
    await page.evaluate(() => document.fonts.ready.then(() => {}));
  };
  const t: Test = {
    page, fx, size, phone: size.phone, wide: size.width >= 1100, settle,
    async snap(name) {
      await settle();
      const lines = await page.evaluate(capture), png = await page.screenshot({ caret: "initial" });
      const hover = await page.evaluate(() => { const r = [...document.querySelectorAll(":hover")].at(-1)?.closest("button, a, summary, label, select, li")?.getBoundingClientRect(); return r ? ([r.x, r.y, r.width, r.height] as [number, number, number, number]) : null; });
      shots.push({ name, lines, png, hover, log: inOrder(fx.log.slice(seen).map((l) => l.replaceAll(url, ""))) }); seen = fx.log.length;
    },
    async go(hash = "#/") { await page.goto(`${url}/${hash}`); await settle(); },
    check(ok, what) { if (!ok) problems.push(`check failed: ${what}`); },
    async click(selector) { const at = page.locator(selector).first(); if (size.phone) await at.tap(); else await at.click(); await settle(250); },
    async key(...keys) { for (const k of keys) await page.keyboard.press(k); await settle(); },
  };
  try { await scenarios[name](t); } catch (e: any) { problems.push(`stopped after "${shots.at(-1)?.name ?? "start"}": ${e.message.split("\n").slice(0, 6).join(" | ")}`); }
  await context.close(); fx.stop();
  return { shots, problems };
}

type Known = { at: RegExp; why: string; /** This element may be scrolled to another place. What is in it must be the same, moved by one distance. */ scrolls?: string; /** This part of it may stay at the top while the rest scrolls under it (sticky). */ sticks?: string; /** The saved prompts above the message box may come, and then the conversation is that much shorter. The box itself stays. */ foot?: true; /** What may differ in the text of a line. */ except?: RegExp; requests?: true };
/** Moments where the new page is different on purpose, or because the browser does it better there. Nothing is known when old is compared with old, so a fault cannot hide here. */
const KNOWN: Known[] = arg("self") ? [] : [
  { at: /^reply \/ (under-cards|send-fails|sending|sent|background|background-ask|background-sent)$/, scrolls: 'id="list"', why: "the reply box stays where it is on the screen when rows come or go; in the old list it jumped" },
  { at: /^listMoves \/ (row-became-card|card-gone|hidden-asks-nothing|visible-again)$/, scrolls: 'id="list"', why: "the rows stay where they are on the screen when something above them comes or goes; the old list jumped" },
  { at: /^list \/ search-found$/, scrolls: 'id="list"', why: "the found rows stay closer to where they were on the screen than in the old list" },
  { at: /^locked \/ opened-by-a-message$/, scrolls: 'id="log"', foot: true, why: "you can go on typing: the message box keeps the focus, so the saved prompts above it stay visible" },
  { at: /^settings \/ other-look$/, scrolls: 'class="setbody"', sticks: 'class="preview"', why: "the browser keeps the control that you clicked in its place" },
  { at: /^runs \/ no-buttons-in-the-background$/, except: /"(Stop|Close)[^"]*"|<path d="m5 5 8 8M13 5l-8 8"><\/path>|<rect x="5.5"[^>]*><\/rect>/g, why: "a hidden row says Stop, which is right; the old one still said Close" },
  { at: /^settings \/ changed-on-another-device$/, requests: true, why: "the old page asked for the version once more" },
];
/** Edges of round corners, of code and of small letters: the browser draws them with small steps between two elements that are the same. Of 255, so no eye sees it. */
const STEP: Record<string, number> = { "compose / attached": 5, "compose / empty-file": 5, "changes / hidden-text": 6, "locked / opened-by-a-message": 14 };
const known = new Set<string>(), inside = ([x, y, w, h]: number[], px: number, py: number, by = 6) => px > x - by && px < x + w + by && py > y - by && py < y + h + by;
/** In it, without the round corners. */
const within = ([x, y, w, h]: number[], px: number, py: number) => inside([x, y, w, h], px, py, -2) && (Math.abs(px - x - w / 2) < w / 2 - 18 || Math.abs(py - y - h / 2) < h / 2 - 18);
/** The old page drew a button again and lost the focus. The new one keeps it: only the focus mark, and the ring around that element, may differ. */
const keptFocus = (x: Shot, y: Shot) => (x.lines.some((l) => l.includes(" FOCUS> ")) ? undefined : y.lines.find((l) => l.includes(" FOCUS> ")));
type Line = { text: string; rect: Rect | null; /** Inside the element that may be scrolled. */ moves: boolean; /** Inside the part that sticks. */ sticks: boolean; /** What may differ in its size: the height as much as the content moved, the top (it grows from below), or all because it was not there. */ size?: "shorter" | "below" | "new" };
/** The lines of a moment with the position apart, and where the content of the scrolled element starts. */
function parse(lines: string[], rule: Known | undefined, focus: boolean): { lines: Line[]; area?: Rect; start: number; stuck?: Rect } {
  let depth = -1, foot = -1, stick = -1, strip = -1, saved = -1, area: Rect | undefined, stuck: Rect | undefined, start = NaN;
  const out = lines.map((line): Line => {
    const m = line.match(/^( *)(.*) \[([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)\]$/), indent = line.search(/\S/);
    if (indent <= depth) depth = -1;
    if (indent <= foot) foot = -1;
    if (indent <= stick) stick = -1;
    const rect = m ? (m.slice(3).map(Number) as Rect) : null, moves = depth >= 0 && Boolean(rect?.some(Boolean)), scroller = Boolean(m && rule?.scrolls && line.includes(` ${rule.scrolls}`));
    let text = m ? m[1] + m[2] : line;
    if (moves && rect && isNaN(start)) start = rect[1];
    if (scroller) { depth = indent; area = rect!; text = text.replace(/ scrollTop=\d+/, ""); }
    if (indent <= strip) strip = -1;
    if (indent <= saved) saved = -1;
    if (rule?.foot && line.includes(' id="foot"')) foot = indent;
    if (rule?.foot && line.includes(' id="strip"')) strip = indent;
    if (rule?.foot && line.includes(' class="saved"')) saved = indent;
    if (rule?.sticks && line.includes(` ${rule.sticks}`)) { stick = indent; stuck = rect!; }
    if (focus) text = text.replace(" FOCUS>", ">");
    if (rule?.except) text = text.replace(rule.except, "");
    return { text, rect, moves: moves || (strip >= 0 && Boolean(rect?.some(Boolean))), sticks: stick >= 0, size: rule?.foot && scroller ? "shorter" : saved >= 0 ? "new" : foot >= 0 ? "below" : undefined };
  });
  return { lines: out, area, start, stuck };
}
/** The browser draws the same page with steps of 1 (of 255) between two runs, and now and then one round corner differs. So more than 20 points with a step of more than 2 count. */
function pixels(x: Buffer, y: Buffer, step: number, skip: (px: number, py: number) => boolean, area?: Rect, moved = 0, over: Rect[] = [], hover: Rect[] = []): { count: number; picture: PNG } {
  const p = PNG.sync.read(x), q = PNG.sync.read(y), d = new PNG({ width: p.width, height: p.height }), w = p.width;
  if (w !== q.width || p.height !== q.height) return { count: -1, picture: d };
  const off = (k: number, from = k) => [0, 1, 2].some((c) => Math.abs(p.data[from + c] - q.data[k + c]) > step);
  let count = 0;
  for (let k = 0; k < p.data.length; k += 4) {
    const px = (k / 4) % w, py = Math.floor(k / 4 / w), from = py - moved;
    let bad = !skip(px, py) && off(k);
    // Inside the scrolled element the same point is higher or lower in the old picture. What came in at an edge has nothing to compare with; its lines were compared. A window or a message (`over`) lies on top and does not scroll. Under it and its shadow there is nothing to compare either, and the pointer is over another thing (`hover`).
    if (bad && moved && area && !over.some((r) => within(r, px, py)) && px >= area[0] && px < area[0] + area[2] && py >= area[1] && py < area[1] + area[3]) bad = from >= area[1] && from < area[1] + area[3] && off(k, k - moved * w * 4) && !over.some((r) => inside(r, px, from, 50) || inside(r, px, py, 50)) && !hover.some((r) => inside(r, px, py));
    if (bad) count++;
    d.data.set(bad ? [255, 0, 80, 255] : [p.data[k], p.data[k + 1], p.data[k + 2], 60], k);
  }
  return { count, picture: d };
}
function compare(where: string, a: Shot[], b: Shot[]): string[] {
  const bad: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (!x || !y) { bad.push(`${where}: ${(x ?? y).name} is only on one page`); break; }
    const file = join(OUT, `${where}-${String(i).padStart(2, "0")}-${x.name}`.replace(/[^\w/.-]+/g, "_")), found: string[] = [], what = `${where.slice(0, where.indexOf("-"))} / ${x.name}`;
    const rule = KNOWN.find((k) => k.at.test(what)), focus = arg("self") ? undefined : keptFocus(x, y), ring = focus?.match(/\[([-\d. ]+)\]$/)![1].split(" ").map(Number);
    const same = x.lines.join("\n") === y.lines.join("\n"), old = parse(x.lines, rule, Boolean(focus)), now = parse(y.lines, rule, Boolean(focus)), moved = now.start - old.start || 0, stuck = now.stuck && old.stuck ? now.stuck[1] - old.stuck[1] : 0;
    const alike = same || (old.lines.length === now.lines.length && old.lines.every((l, n) => {
      const m = now.lines[n];
      return l.text === m.text && (!l.rect || !m.rect ? l.rect === m.rect : l.rect.every((v, c) => {
        const by = c === 1 && l.moves ? (l.sticks ? stuck : moved) : c === 3 && l.size === "shorter" ? moved : 0;
        return (l.size === "new" && !l.rect!.some(Boolean)) || (l.size === "below" && c === 1) || Math.abs((l.size === "below" && c === 3 ? l.rect![1] + v - m.rect![1] : v) + by - m.rect![c]) < .15;
      }));
    }));
    if (!same && alike) known.add(`${where} / ${x.name}: ${rule && !rule.requests ? rule.why : "the focus stays on the control that you used"}`);
    if (!same) { writeFileSync(`${file}.old.txt`, x.lines.join("\n")); writeFileSync(`${file}.new.txt`, y.lines.join("\n")); }
    if (!alike) found.push("HTML or state");
    if (x.log.join("\n") !== y.log.join("\n") && rule?.requests) known.add(`${where} / ${x.name}: ${rule.why}`);
    else if (x.log.join("\n") !== y.log.join("\n")) { writeFileSync(`${file}.old.log`, x.log.join("\n")); writeFileSync(`${file}.new.log`, y.log.join("\n")); found.push("requests"); }
    if (!x.png.equals(y.png)) {
      const top = (p: typeof old) => p.lines.find((l) => l.text.includes(' id="foot"'))!.rect![1], gap = rule?.foot ? [now.area![1] + now.area![3], top(old)] : [0, 0], box = rule?.foot && now.lines.find((l) => l.size === "below" && l.text.includes(' class="frame'))?.rect; // the saved prompts are only on the new page, and the ring that shows the focus
      const over = now.lines.flatMap((l) => (l.rect?.[2] && / id="(toast|dialog)"/.test(l.text) ? [l.rect] : [])).concat(now.stuck && stuck !== moved ? [now.stuck] : []);
      const { count, picture } = pixels(x.png, y.png, STEP[what] ?? 2, (px, py) => (py >= gap[0] && py < gap[1]) || Boolean(box && inside(box, px, py) && !within(box, px, py)) || Boolean(ring && !same && inside(ring, px, py)), now.area, Math.round(moved), over, String(x.hover) === String(y.hover) ? [] : [x.hover, y.hover].flatMap((h, n) => (h ? [n ? h : [h[0], h[1] + moved, h[2], h[3]] as Rect] : [])));
      if (count < 0 || count > 20) found.push(`${count} pixels`);
      if (count < 0 || count > 20 || !same) { writeFileSync(`${file}.old.png`, x.png); writeFileSync(`${file}.new.png`, y.png); writeFileSync(`${file}.diff.png`, PNG.sync.write(picture)); }
    }
    if (arg("keep")) { writeFileSync(`${file}.png`, y.png); writeFileSync(`${file}.txt`, y.lines.join("\n")); writeFileSync(`${file}.before.txt`, x.lines.join("\n")); }
    if (found.length) bad.push(`${where} / ${x.name}: ${found.join(", ")}`);
  }
  return bad;
}

rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const before = oldFiles(), after = arg("fault") ? oldFiles((path, text) => (path === "/app.css" ? `${text}\n.row { padding-left: 1px; }` : path === "/app.js" ? text.replace('"Queue" : "Send"', '"Queue" : "Sends"').replace("setInterval(refreshList, 5000)", "setInterval(refreshList, 4000)") : text)) : arg("self") ? before : await newFiles();
const jobs = SIZES.filter((s) => !arg("size") || s.name === arg("size")).flatMap((size) => Object.keys(scenarios).filter((n) => arg("new") || (n !== "server" && n !== "voice" && n !== "hold" && n !== "media" && n !== "icon")).filter((n) => !arg("only") || n.includes(arg("only"))).map((name) => ({ size, name })));
let shots = 0; const bad: string[] = [];
await Promise.all(Array.from({ length: Number(arg("jobs") || 5) }, async () => {
  // Its own browser: all pages of one browser share one clipboard, so a check could read what another one copied.
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-lcd-text", "--font-render-hinting=none"] });
  for (let job; (job = jobs.shift()); ) {
    const where = `${job.name}-${job.size.name}`;
    const [a, b] = await Promise.all([arg("new") ? null : play(browser, before, job.name, job.size), play(browser, after, job.name, job.size)]);
    shots += b.shots.length;
    bad.push(...(a?.problems ?? []).map((p) => `${where} OLD PAGE ${p}`), ...b.problems.map((p) => `${where} ${p}`), ...(a ? compare(where, a.shots, b.shots) : []));
    if (arg("keep") && !a) b.shots.forEach((s, i) => writeFileSync(join(OUT, `${where}-${String(i).padStart(2, "0")}-${s.name}.png`.replace(/[^\w/.-]+/g, "_")), s.png));
  }
  await browser.close();
}));
console.log(bad.length ? bad.sort().join("\n") : "No difference.");
if (known.size) console.log(`Known differences:\n${[...known].sort().map((k) => `  ${k}`).join("\n")}`);
console.log(`${shots} moments, ${bad.length} problems, ${known.size} known differences. Details in ${OUT}`);
process.exit(bad.length ? 1 : 0);
