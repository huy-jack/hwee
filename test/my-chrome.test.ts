import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "../src/path.ts";
import { test } from "node:test";
import { home, madeUpApi, readBy, until } from "../scripts/made-up-api.ts";

test("a real session gets the tools of your Chrome while it runs, and loses them", async () => {
  const api = await madeUpApi(), h = await home(api), uses = { id: "0123456789abcdef", key: "11111111-1111-4111-8111-111111111111", name: "Mac, private" }, TOOL = "mcp__my-chrome__browser_navigate";
  // The page service writes it. Nobody answers there: this is about the tools, and page-check/own-tools.ts is about Chrome.
  writeFileSync(join(h.state, "chrome-door-1.json"), JSON.stringify({ url: "ws://127.0.0.1:9/api/chrome/claude", word: "made-up" }));
  try {
    const id = await h.session("a", "Say hello"), of = async () => (await h.list()).find((s) => s.id === id), has = () => { const s = api.of("a").at(-1)!; return s.tools.includes(TOOL) || s.text.includes(TOOL); };
    const says = async (text: string) => { const n = api.of("a").length; assert.equal((await h.post(id, "message", { profile: "a", mode: "default", text })).status, 200); await until("Claude to read it", () => api.of("a").length > n); };
    assert.equal(has(), false); assert.match(JSON.parse(api.of("a")[0].system).map((b: any) => b.text).join(), /a server named my-chrome/);
    const browser = (await of()).browser; assert.equal((await h.ask("POST", "/chrome", { name: browser, uses })).status, 200); assert.deepEqual((await of()).chrome, uses);
    await says("Look at my order"); assert.ok(has(), "Claude has the tools in the next message, in the same session"); await h.idle(id);
    // It asks you as for every tool: the yes for a website is not a yes for each step.
    api.set("a", `call:${TOOL} {"url":"https://shop.test"}`); await says("Open the shop"); const s = await until("the question", async () => { const now = await of(); return now.status === "needs-you" && now; }); assert.equal(s.ask.tool, TOOL);
    const { pending } = (await h.ask("GET", `/api/sessions/${id}/pending`)).body; api.set("a", "ok"); await h.post(id, "answer", { requestId: pending[0].requestId, decision: "deny", reason: "no" }); await h.idle(id);
    // A window in Chrome asks the same as Claude. Your yes there answers Claude too, and only for this site.
    api.set("a", `call:AskUserQuestion ${JSON.stringify({ questions: [{ question: "Allow news.test in Chrome", header: "Website", multiSelect: false, options: ["Done", "Skip this"].map((label) => ({ label, description: "" })) }] })}`); await says("And the news"); await until("the question", async () => (await of()).status === "needs-you"); api.set("a", "ok");
    await h.ask("POST", "/chrome-sites", { id: uses.id, sites: ["shop.test"] }); assert.equal((await of()).status, "needs-you", "another site is no answer"); await h.ask("POST", "/chrome-sites", { id: uses.id, sites: ["shop.test", "news.test"] }); await h.idle(id); assert.match(api.of("a").at(-1)!.text, /Allow news\.test in Chrome[^}]*Done/);
    // A restart of Hwee keeps it: the extension says no by itself when you ended it meanwhile.
    // A password that you type: the reason at once, and not the "Timeout" of Playwright after 30 seconds.
    const tells = async (waits: string[]) => { await h.ask("POST", "/chrome-sites", { id: uses.id, sites: [], waits }); }, step = async (tool: string) => { const had = readBy(api.of("a")).length; api.set("a", `call:mcp__my-chrome__${tool} {}`); await says(tool); await until("it reads or asks", async () => readBy(api.of("a")).length > had || (await of()).status === "needs-you"); api.set("a", "ok"); if ((await of()).status === "needs-you") { const { pending } = (await h.ask("GET", `/api/sessions/${id}/pending`)).body; await h.post(id, "answer", { requestId: pending[0].requestId, decision: "deny", reason: "no" }); } await until("it reads", () => readBy(api.of("a")).length > had); await h.idle(id); return readBy(api.of("a")).at(-1)!; };
    const REASON = /A password is in this page of the user's Chrome/; await tells([uses.key]); assert.match(await step("browser_snapshot"), REASON); assert.doesNotMatch(await step("browser_tabs"), REASON); await tells(["of another session"]); assert.doesNotMatch(await step("browser_snapshot"), REASON); await tells([]);
    await h.stop(); await h.start(); await until("the session", async () => (await of())?.control === "full"); assert.deepEqual((await of()).chrome, uses); assert.equal((await of()).browser, browser); await says("Go on"); await until("the tools again", has); await h.idle(id);
    assert.equal((await h.ask("POST", "/chrome", { name: browser })).status, 200); assert.equal((await of()).chrome, undefined);
    api.set("a", `call:${TOOL} {"url":"https://shop.test"}`); await says("Once more"); assert.ok(!api.of("a").at(-2)!.tools.includes(TOOL)); await h.idle(id); assert.match(api.of("a").at(-1)!.text, /No such tool|does not use the user's Chrome|not available/i, "a step without your Chrome does nothing");
  } finally { await h.end(); api.stop(); }
});
