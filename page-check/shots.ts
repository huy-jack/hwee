/**
 * Draws the pictures of the README: `npm run shots` writes them in docs/, or in the folder of --out. The page is the real one, the sessions are made up.
 * After a change that shows, run it again and commit the pictures.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { readPage, sendFile } from "../src/static.ts";
import type { Item } from "../src/transcript.ts";
import * as data from "./data.ts";
import { Fixture } from "./fixture.ts";

const ROOT = join(import.meta.dirname, ".."), OUT = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? join(ROOT, "docs"), files = readPage(ROOT), MIN = 60_000, REPO = "/home/me/dev/shop";
const id = (n: number) => data.id(n), row = (n: number, minutes: number, title: string, more: object) => ({ id: id(n), profile: "acme", title, cwd: REPO, control: "full", status: "idle", updatedAt: data.NOW - minutes * MIN, answeredAt: 0, line: "", prs: [], ...more });
const sessions = () => [
  row(1, 1, "Fix the rounding in the checkout total", { status: "needs-you", ask: { requestId: "r1", tool: "Bash", text: "npm test -- --run checkout", whole: true, more: 0 } }),
  row(2, 4, "Pick a colour for the main button", { status: "needs-you", cwd: "/home/me/dev/website", ask: { requestId: "r2", tool: "AskUserQuestion", text: "Which colour do you want for the main button?", whole: false, more: 0, options: [{ label: "Green", description: "The colour of the logo" }, { label: "Blue", description: "As it is now" }] } }),
  row(3, 0, "Write tests for the cart", { status: "busy", line: "Runs 48 tests in src/cart" }),
  row(4, 2, "Move the images to the new storage", { status: "busy", cwd: "/home/me/dev/photos", line: "Copies 1,204 of 3,580 files" }),
  row(5, 6, "Dark mode for the settings page", { line: "Done. The page follows the theme of your device.", answeredAt: data.NOW, prs: [41] }),
  row(6, 25, "Make the search page faster", { line: "Ready: 840 ms before, 120 ms now.", prs: [42] }),
  row(7, 48, "Explain how the login works", { cwd: "/home/me/dev/website", line: "Here is the diagram of the login." }),
  row(8, 95, "Update the packages", { cwd: "/home/me/dev/photos", line: "6 packages are new. All tests pass." }),
  row(9, 1300, "Plan the summer sale", { control: "resume", status: "stopped", line: "The plan has 4 steps." }),
] as unknown as Fixture["sessions"];

const answer = `**Dark mode works on the settings page.** It follows the theme of your device, and you can still choose one yourself.

\`\`\`mermaid
flowchart LR
  A["Your choice"] --> C["Theme"]
  B["Your device"] --> C
\`\`\`

- The colours are in one place, \`src/theme.css\`
- All **48 tests** pass, 3 of them are new

To see it yourself:

\`\`\`bash
npm run dev
\`\`\``;
const items: Item[] = [
  { kind: "user", text: "Add a dark mode to the settings page. It must follow the theme of the device.", uuid: "u1" },
  { kind: "tool", id: "t1", name: "Read", summary: `${REPO}/src/settings.tsx`, detail: "src/settings.tsx" },
  { kind: "tool", id: "t2", name: "Edit", summary: `${REPO}/src/theme.css`, detail: "", diff: "+  --page: #16181d;" },
  { kind: "tool", id: "t3", name: "Bash", summary: "npm test", detail: "npm test" },
  { kind: "result", id: "t3", text: "48 passed", error: false },
  { kind: "text", text: answer, uuid: "a1" },
];
const css = `@@ -1,6 +1,14 @@
 :root {
   --page: #ffffff;
   --text: #1c1e21;
-  --line: #dddddd;
+  --line: #e3e5e8;
 }
+
+@media (prefers-color-scheme: dark) {
+  :root {
+    --page: #16181d;
+    --text: #e8eaed;
+    --line: #2c3037;
+  }
+}`;
const tsx = `@@ -8,7 +8,10 @@ export function Settings() {
   const [theme, setTheme] = useTheme();
   return (
     <Section title="Look">
-      <Theme value="light" />
+      <Choice
+        value={theme}
+        options={["device", "light", "dark"]}
+        onChange={setTheme} />
       <TextSize />
     </Section>
   );`;
/** The whole file after the change: the page needs it for the colours of the lines. */
const whole = (before: string, diff: string, after = "") => before + diff.split("\n").slice(1).filter((l) => !l.startsWith("-")).map((l) => `${l.slice(1)}\n`).join("") + after;
const file = { css: whole("", css), tsx: whole(`import { Section } from "./section";\nimport { TextSize } from "./text-size";\nimport { Choice } from "./choice";\nimport { useTheme } from "./theme";\n\n/** The page with your own choices. */\nexport function Settings() {\n`, tsx, "}\n") };
const change = (path: string, kind: string, plus: number, minus: number) => ({ path, kind, plus, minus, binary: false, hidden: false, stamp: `s-${path.length}` });
const changed = [change("src/theme.css", "changed", 9, 1), change("src/settings.tsx", "changed", 4, 1), change("test/theme.test.ts", "added", 32, 0)];
const meter = { model: "claude-opus-5-6", context: 18, cost: 0.64, fiveHour: { used: 34, resets: "2026-12-23T12:00:00Z" }, sevenDay: { used: 21, resets: "2026-12-27T12:00:00Z" } };

function fixture(): Fixture {
  const fx = new Fixture((path, req, res) => !path.startsWith("/api/") && (sendFile(files, req, res, path) || (res.writeHead(404).end(), true)));
  fx.sessions = sessions(); fx.pins = [];
  fx.profiles = [{ ...fx.profiles[0], name: "Work" }, { ...fx.profiles[1], name: "Personal" }];
  fx.prompts.acme = ["Run the tests and fix what fails", "Explain this in simple words"];
  fx.snapshot[id(5)] = { items, meter };
  fx.snapshot[id(1)] = { items: [{ kind: "user", text: "The total is 1 cent too low for some orders. Find out why and fix it.", uuid: "u1" }, items[1], { kind: "text", text: "Found it. The code rounds **each line** of the order, and then adds them.\n\nIt must add first and round **once**, at the end. I changed that in `src/total.ts`.\n\nNow I want to run the tests.", uuid: "a1" }], pending: [{ requestId: "r1", tool: "Bash", input: { command: "npm test -- --run checkout", description: "Run the tests of the checkout" }, always: [] }], meter };
  fx.on.set(`GET /api/sessions/${id(5)}/changes`, { folders: [{ path: REPO, branch: "dark-mode", base: "origin/main", commits: 1, more: 0, mine: [], mineCommits: 0, mineMore: 0, openFiles: changed, branchFiles: changed }] });
  fx.on.set("GET /api/diff", (_body: unknown, url: URL) => { const [text, now] = url.searchParams.get("path") === "src/theme.css" ? [css, file.css] : [tsx, file.tsx]; return { text, cut: false, files: [{ lines: text.split("\n").length, file: now }] }; });
  for (const n of [5, 6]) fx.on.set(`GET /api/sessions/${id(n)}/prs`, { prs: [{ ...data.prs()[0], number: 36 + n }], more: 0 });
  return fx;
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-lcd-text", "--font-render-hinting=none"] });
async function shot(name: string, size: { width: number; height: number; phone?: boolean; dark?: boolean }, does: (page: Page) => Promise<unknown>): Promise<void> {
  const fx = fixture(), url = await fx.start();
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, colorScheme: size.dark ? "dark" : "light", hasTouch: size.phone, isMobile: size.phone, locale: "en-GB", timezoneId: "UTC" });
  // Inter is one of the fonts in Settings, Look. A Linux box has no good one of its own.
  await context.addInitScript(() => { localStorage.setItem("look:font", "inter"); localStorage.setItem("look:code", "jetbrains"); });
  const page = await context.newPage();
  await page.clock.setFixedTime(data.NOW);
  await page.goto(`${url}/`); await does(page);
  await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate(() => document.fonts.ready.then(() => {})); await page.waitForTimeout(1_200);
  const png = (await page.screenshot()).toString("base64");
  // A thin frame with round corners: without it, a light picture has no edge on a light page.
  const edge = 12, frame = await browser.newPage({ viewport: { width: size.width + 2 * edge, height: size.height + 2 * edge }, deviceScaleFactor: 2 });
  await frame.setContent(`<style>body { margin: ${edge}px; background: none } img { display: block; width: ${size.width}px; border-radius: ${size.phone ? 28 : 12}px; box-shadow: 0 0 0 1px ${size.dark ? "#4a4a46" : "#d0d2d6"}, 0 2px 10px #0002 }</style><img src="data:image/png;base64,${png}">`);
  await frame.locator("img").evaluate((node) => (node as HTMLImageElement).decode());
  await frame.screenshot({ path: join(OUT, `${name}.png`), omitBackground: true });
  await frame.close(); await context.close(); fx.stop();
}
const open = (page: Page, n: number) => page.goto(`${page.url().split("#")[0]}#/s/acme/${id(n)}`);
const wide = { width: 1360, height: 850 }, phone = { width: 390, height: 800, phone: true };
const all: Promise<void>[] = [];
for (const dark of [false, true]) {
  all.push(shot(dark ? "home-dark" : "home-light", { ...wide, dark }, (page) => open(page, 5)));
  all.push(shot(dark ? "changes-dark" : "changes-light", { ...wide, dark }, async (page) => { await open(page, 5); await page.click("#views [data-kind=diff]"); await page.click('#review button:has-text("settings.tsx")'); await page.mouse.move(0, 849); }));
}
all.push(shot("phone-list", phone, (page) => page.waitForSelector(".row, .card")), shot("phone-ask", phone, (page) => open(page, 1)), shot("phone-answer", { ...phone, dark: true }, (page) => open(page, 5)));
await Promise.all(all);
await browser.close();
