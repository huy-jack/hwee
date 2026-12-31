/**
 * The real Playwright of Claude in your own Chrome: every tool that it needs must work through the extension, and the Browser panel must show it.
 * node page-check/own-tools.ts [--loud] [--shots=<folder>]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Checks, ownChrome, pause, sites, until, type Fake } from "./own-chrome.ts";
import { HEADER, type Uses } from "../src/door.ts";

const shared = (process.env.PWTEST_SERVER_REGISTRY = mkdtempSync(join(tmpdir(), "hwee-shared-"))), work = mkdtempSync(join(tmpdir(), "hwee-work-")), c = new Checks();
const web = await sites((host, path, port) => {
  const page = (title: string, body: string) => ({ html: `<!doctype html><title>${title}</title><body style="margin:0;font:20px sans-serif;height:3000px">${body}` });
  if (host === "extra.test") return page("Extra", `<h1>The other site</h1>`);
  if (path === "/next") return page("Next page", `<h1>You are on the next page</h1><a href="/">Home</a>`);
  if (path === "/pop") return page("Small window", `<h1>Opened by the page</h1>`);
  return page("Shop", `<div style="position:fixed;right:0;bottom:0;width:60px;height:60px;background:#f00"></div><h1>Shop</h1><form onsubmit="event.preventDefault();out.textContent='sent '+q.value+' '+size.value+' '+(agree.checked?'yes':'no')"><input id=q aria-label=Search><select id=size aria-label=Size><option>small<option>large</select><label><input type=checkbox id=agree>Agree</label><button>Send</button></form><p id=out></p>
    <a href="/next">Next</a> <a href="/pop" target=_blank>New tab</a> <a href="http://mail.test:${port}/">Mail</a> <button onclick="out.textContent=confirm('Sure?')?'sure':'not sure'">Ask me</button> <button onclick="window.open('/pop','w','width=300,height=300')">Small window</button><input type=file aria-label=File onchange="out.textContent='file '+this.files[0].name+' '+this.files[0].size"><button id=over onmouseover="out.textContent='over it'">Over</button><button id=keys onkeydown="out.textContent='key '+event.key">Keys</button><iframe title=Other src="http://extra.test:${port}/"></iframe>`);
});
const at = (site: string, path = "/") => `http://${site}.test:${web.port}${path}`;

/** Playwright's own MCP server, started as a session of Hwee starts it (mineServer in src/own.ts). */
class Tools {
  #c: ChildProcess; #n = 0; #waits = new Map<number, (m: any) => void>();
  constructor(url: string, word: string, name: string) {
    this.#c = spawn(process.execPath, [join(dirname(createRequire(import.meta.url).resolve("@playwright/mcp/package.json")), "cli.js")], { cwd: work, env: { PATH: process.env.PATH, HOME: work, PWTEST_SERVER_REGISTRY: shared, PLAYWRIGHT_MCP_BIND: name, PLAYWRIGHT_MCP_IDLE_TIMEOUT: "0", PLAYWRIGHT_MCP_CDP_ENDPOINT: url, PLAYWRIGHT_MCP_CDP_HEADERS: `${HEADER}: ${word}` }, stdio: ["pipe", "pipe", process.argv.includes("--loud") ? "inherit" : "ignore"] });
    let rest = ""; this.#c.stdout!.on("data", (d) => { const lines = (rest += d).split("\n"); rest = lines.pop()!; for (const l of lines) { let m: any; try { m = JSON.parse(l); } catch { continue; } this.#waits.get(m.id)?.(m); } });
  }
  #ask(method: string, params: object): Promise<any> { const id = ++this.#n; return new Promise((done) => { this.#waits.set(id, done); this.#c.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); }); }
  async begin(): Promise<this> { await this.#ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "check", version: "1" } }); this.#c.stdin!.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); return this; }
  async call(name: string, args: object = {}, ms = 25_000): Promise<{ text: string; bad: boolean; took: number; image?: Buffer }> {
    const from = Date.now(), m = await Promise.race([this.#ask("tools/call", { name: `browser_${name}`, arguments: args }), pause(ms).then(() => ({ error: `NO ANSWER in ${ms} ms` }))]), all: any[] = m.result?.content ?? [], image = all.find((x) => x.type === "image");
    return { text: all.map((x) => x.text ?? "").join("\n") || JSON.stringify(m.error), bad: Boolean(m.error || m.result?.isError), took: Date.now() - from, ...(image && { image: Buffer.from(image.data, "base64") }) };
  }
  end(): void { this.#c.kill("SIGTERM"); }
}

const one: Fake = { id: "11111111-1111-4111-8111-111111111111", title: "Order the shoes", browser: "dashboard-0123456789abcdef01" };
const own = await ownChrome({ sessions: [one] }); let tools: Tools | undefined;
try {
  await own.connect(); await own.use(one, "shop.test"); const popup = await own.popup(); await popup.locator("#more").fill("extra.test"); await popup.locator("#add button").click(); await pause(300);
  const uses = one.chrome as Uses; tools = await new Tools(own.door(uses), own.word, `${one.browser}-mine`).begin();
  const times: number[] = [], call = async (name: string, args: object = {}) => { const r = await tools!.call(name, args); times.push(r.took); if (r.took > 1_000) console.log(`      slow: ${name} ${r.took} ms`); return r; };
  const says = async (what: string, want: RegExp, name: string, args: object = {}) => { const r = await call(name, args); c.is(!r.bad && want.test(r.text), what, r.text); return r.text; };
  const snap = async () => (await call("snapshot")).text, ref = (text: string, find: RegExp) => text.split("\n").find((l) => find.test(l))?.match(/\[ref=(\w+)\]/)?.[1] ?? "none";
  const on = async (find: RegExp) => { const r = ref(await snap(), find); return { ref: r, target: r, element: String(find) }; }, result = async () => (await call("evaluate", { function: "() => document.getElementById('out').textContent" })).text;

  c.part("What Claude does in a page");
  await says("open a page", /Shop/, "navigate", { url: at("shop") });
  const text = await snap(); c.is(/button "Send"/.test(text) && /textbox "Search"/.test(text), "read it", text); c.is(/The other site/.test(text), "with the frame of the other allowed site", text);
  if (process.argv.includes("--sharp")) await says("the screen is a sharp one", /^2$|Result\s+2\b/m, "evaluate", { function: "() => devicePixelRatio" });
  await says("type", /./, "type", { ...(await on(/textbox "Search"/)), text: "blue shoes" }); await says("choose from a list", /./, "select_option", { ...(await on(/combobox/)), values: ["large"] }); await says("check a box", /./, "click", await on(/checkbox/)); await says("click", /./, "click", await on(/button "Send"/));
  const sent = await result(); c.is(/sent blue shoes large yes/.test(sent), "the page got all of it", sent);
  await says("move over something", /./, "hover", await on(/button "Over"/)); c.is(/over it/.test(await result()), "the page saw it");
  await call("click", await on(/button "Keys"/)); await says("press a key", /./, "press_key", { key: "a" }); c.is(/key a/.test(await result()), "the page got the key");
  await says("a question of the page", /confirm|dialog/i, "click", await on(/button "Ask me"/)); await says("answer it", /./, "handle_dialog", { accept: true }); c.is(/: ?"?sure|"sure"/.test(await result()) || /\bsure\b/.test(await result()), "the page got the answer");
  writeFileSync(join(work, "list.txt"), "12345"); await call("click", await on(/button "File"/)); await says("give a file", /./, "file_upload", { paths: [join(work, "list.txt")] }); const file = await result(); c.is(/file list\.txt 5/.test(file), "the page got the file", file);
  await says("follow a link", /Next page/, "click", await on(/link "Next"/)); await says("go back", /Shop/, "navigate_back");
  const shot = await call("take_screenshot"); c.is(shot.image && shot.image.length > 3_000, "a picture", shot.text); if (shot.image) writeFileSync(join(work, "shot"), shot.image);
  await says("what the page asked from the web", /./, "network_requests", { static: true }); await says("the notes of the page", /./, "console_messages", { level: "info" });

  c.part("Tabs");
  await says("a link that opens a new tab", /./, "click", await on(/link "New tab"/)); await until("two tabs", async () => /Small window/.test((await call("tabs", { action: "list" })).text)); await says("go to it", /Small window/, "tabs", { action: "select", index: 1 }); await says("close it", /Shop/, "tabs", { action: "close", index: 1 });
  await call("tabs", { action: "select", index: 0 }); await says("a small window", /./, "click", await on(/button "Small window"/)); await until("it is there", async () => /Small window/.test((await call("tabs", { action: "list" })).text)); await says("close it too", /./, "tabs", { action: "close", index: 1 });
  await says("a tab of its own", /./, "tabs", { action: "new", url: at("shop", "/next") }); await says("read it", /next page/i, "snapshot"); await says("and back to one", /./, "tabs", { action: "close", index: 1 });
  const free = await own.browser.newPage(); await free.goto(at("shop", "/next")); const list = (await call("tabs", { action: "list" })).text; c.is((list.match(/^\s*- \d+:/gm) ?? []).length === 1, "your own tabs are not in the list", list); await free.close();

  c.part("What it may not");
  const no = await call("navigate", { url: at("mail") }); c.is(no.bad && /mail\.test/.test(no.text) && /allow/i.test(no.text), "a site without your yes, and Claude reads what to do", no.text); console.log(`      ${no.text.replaceAll("\n", " ").slice(0, 400)}`);
  await says("the next step works again", /Shop/, "navigate", { url: at("shop") }); await call("click", await on(/link "Mail"/)); await pause(500); const after = (await call("tabs", { action: "list" })).text; c.is(!/COOKIE|nothing/.test(after) && !web.seen.some((s) => s.host === "mail.test"), "a link to it leads nowhere", after); await says("and it still works", /Shop/, "navigate", { url: at("shop") });

  c.part("The Browser panel");
  const seen: any[] = [], stream = await fetch(`${own.base}/api/sessions/${one.id}/screen?profile=private`, { headers: { cookie: own.cookie } });
  void (async () => { let rest = ""; for await (const d of stream.body!) { const parts = (rest += Buffer.from(d).toString()).split("\n\n"); rest = parts.pop()!; for (const p of parts) if (p.startsWith("data: ")) seen.push(JSON.parse(p.slice(6))); } })().catch(() => {});
  await until("a picture", () => seen.some((e) => e.type === "frame")).catch(() => {}); const frame = seen.findLast((e) => e.type === "frame"), about = seen.findLast((e) => e.type === "about");
  c.is(frame?.width > 300, "shows the page live", seen.map((e) => ({ ...e, data: undefined }))); c.is(about?.mine.has?.name === "Mac, private" && about.mine.has.sites.includes("shop.test"), "says which Chrome", about); c.is(seen.findLast((e) => e.type === "tabs")?.tabs.length === 1, "and only the tab of Claude", seen.findLast((e) => e.type === "tabs"));
  const same = await call("take_screenshot"), helper = await own.browser.newPage(), corner = async (b?: Buffer) => b ? await helper.evaluate(async (data) => { const i = new Image(); i.src = `data:image/png;base64,${data}`; await i.decode(); const k = new OffscreenCanvas(i.width, i.height).getContext("2d")!; k.drawImage(i, 0, 0); return [...k.getImageData(i.width - 20, i.height - 20, 1, 1).data].join(); }, b.toString("base64")) : "none";
  const corners = [await corner(shot.image), await corner(same.image)]; await helper.close(); c.is(corners.every((x) => /^2[45]\d,[0-9],[0-9],/.test(x)), "and it is the whole page, to its last corner", corners); const size = (b?: Buffer) => { if (!b) return "none"; if (b[0] === 0x89) return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; for (let i = 2; i < b.length - 9; i += 2 + b.readUInt16BE(i + 2)) if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)}`; return "?"; };
  if (same.image) writeFileSync(join(work, "same"), same.image);
  c.is(size(same.image) === size(shot.image), "a picture for Claude is the same with the panel open", [size(shot.image), size(same.image)]);

  c.part("When something ends");
  await own.stop(); await own.start(); const from = Date.now(); let r = await call("navigate", { url: at("shop") });
  await until("it works again after a restart of Hwee", async () => !(r = await tools!.call("navigate", { url: at("shop") })).bad, 20_000).catch(() => {}); c.is(!r.bad, `works again after a restart of Hwee, ${Date.now() - from} ms`, r.text);
  c.is((await call("tabs", { action: "list" })).text.match(/Shop/) !== null, "with a tab", ""); await popup.locator("#turn").click(); await until("the session lost it", () => !one.chrome); const gone = await call("navigate", { url: at("shop") }); c.is(gone.bad, "after Stop it can do nothing", gone.text); console.log(`      ${gone.text.replaceAll("\n", " ").slice(0, 300)}`);
  const sorted = times.toSorted((a, b) => a - b); console.log(`\nOne step: ${sorted[sorted.length >> 1]} ms in the middle, ${sorted.at(-1)} ms the slowest, ${times.length} steps.`);
} catch (e) { c.is(false, `stopped: ${(e as Error).stack}`); } finally { tools?.end(); await own.end(); web.server.closeAllConnections(); web.server.close(); const keep = process.argv.find((a) => a.startsWith("--shots="))?.slice(8); if (keep) try { writeFileSync(join(keep, "claude-sees.png"), readFileSync(join(work, "shot"))); writeFileSync(join(keep, "claude-sees-panel.png"), readFileSync(join(work, "same"))); } catch { /* no picture was made */ } for (const d of [shared, work]) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(c.end());
