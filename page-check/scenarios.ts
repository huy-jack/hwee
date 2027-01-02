/** What a person does on the page. Each `snap` is one moment that must be the same on the old and the new page. */
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import decodeQR from "qr/decode.js";
import type { Locator } from "playwright-core";
import { KEYS_SAY } from "../src/secrets.ts";
import * as data from "./data.ts";
import { BYTES, REPORT } from "./fixture.ts";
import type { SessionFile, SessionFiles } from "../src/files.ts";
import type { FileText } from "../src/filetext.ts";
import type { Item } from "../src/transcript.ts";
import type { Test } from "./run.ts";

const { ID } = data;
const row = (id: string) => `#s-${id}`;
const session = (id: string, profile = "acme") => `#/s/${profile}/${id}`;
const box = "#foot textarea[name=text]", home = "#compose textarea";
/** The state of the server: a line, or on a phone a sign in the header while all is fine. */
const METER = "#server, #meter";
/** A session in the Server panel. */
const ID_OF = (pid: number) => data.users.users.find((u) => u.pid === 23)!.session!.id.replace(/23$/, String(pid));
/** A notice can lie over the buttons at the top, for 5 seconds. */
const quiet = async (t: Test) => { if (await t.page.locator("#toast").isVisible()) await t.settle(5100); };
/** Earlier is folded at first. */
const unfold = async (t: Test) => { await t.click('#list h2 button[aria-expanded=false]:has-text("Earlier")'); await t.settle(); };
/** Opens the menu of a session, and one line of it. */
async function menu(t: Test, line?: string) { await quiet(t); await t.click("#topaction button"); if (line) await t.click(`.choices button:has(b:text-is("${line}"))`); }
/** Closes the window, or what is open beside the conversation: a window can lie over the right sidebar. */
const shut = async (t: Test) => t.click(`${await t.page.locator("#dialog[open]").count() ? "#dialog" : "#review"} .panelhead button:not(.toside)`);
/** Changes, pull requests or Markdown files: a button on a wide screen, a tile on a phone. Markdown files are a line of the menu on a wide screen. */
async function open(t: Test, kind: "diff" | "pull" | "page") { await quiet(t); if (t.phone) { await menu(t); await t.click(`.tiles [data-kind=${kind}]`); } else if (kind === "page") await menu(t, "Markdown files"); else await t.click(`#views [data-kind=${kind}]`); }
const shutAny = async (t: Test) => { await t.key("Escape"); await t.settle(100); };
/** The smaller of two times: another program can make one of them slow. */
const faster = async (run: () => Promise<number>) => Math.min(await run(), await run());
const type = async (t: Test, where: string, text: string) => { await t.page.locator(where).first().focus(); await t.page.keyboard.type(text); await t.settle(200); };

/** A microphone without a device: a tone. `blocked` and `track` are read by the test. */
async function tone(t: Test) {
  await t.page.addInitScript(() => {
    const w = window as any;
    navigator.mediaDevices.getUserMedia = async () => {
      if (w.blocked) throw new DOMException("no", "NotAllowedError");
      const c = new AudioContext(), to = c.createMediaStreamDestination(), tone = c.createOscillator(); tone.connect(to); tone.start();
      await c.resume(); w.track = to.stream.getTracks()[0];
      return to.stream;
    };
  });
}

export const scenarios: Record<string, (t: Test) => Promise<void>> = {
  async voice(t) {
    const mic = "#foot .talk", text = () => t.page.locator(box).inputValue();
    await tone(t);
    const step = async (name: string) => { await t.page.locator(`#foot .voice[data-step="${name}"]`).waitFor({ state: "attached" }); await t.settle(); };
    const speak = async () => { await t.click(mic); await step("hears"); await new Promise((r) => setTimeout(r, 400)); };
    const posts = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST ${what}`)).length, off = () => t.page.evaluate(() => (window as any).track.readyState === "ended");
    t.fx.on.set("POST /api/voice", { text: "Fix the sign-up page." });
    await t.go(session(ID.idle)); await t.snap("closed");
    // On a phone the microphone in an empty box brings the button to hold back. With text in it, it records.
    const first = t.phone ? "Hi. " : ""; if (t.phone) await t.page.locator(box).fill("Hi.");
    await speak(); await t.settle(65_000); if (t.phone) t.check(await t.page.locator("#foot.open").count(), "the box opens with the microphone"); await t.snap("hears");
    t.fx.hold = /POST \/api\/voice$/; await t.click(mic); await step("writes"); await t.snap("writes"); t.fx.release(); await step("off");
    t.check(await text() === `${first}Fix the sign-up page.`, "the words are in the box"); t.check(await off(), "the microphone is off"); t.check(posts("/api/voice/wake") === 1 && posts("/api/voice ") === 1, "one wake and one recording"); await t.snap("written");
    await speak(); await t.click('#foot button[aria-label="Discard the recording"]'); await step("off"); t.check(await off() && posts("/api/voice ") === 1, "discarded: nothing goes out");
    t.fx.fail("POST /api/voice", "The speech model stopped. Send the recording again.", 502); await speak(); await t.click(mic); await step("again"); await t.snap("failed");
    t.fx.on.set("POST /api/voice", { text: "And test it." }); await t.click(mic); await step("off"); t.check(await text() === `${first}Fix the sign-up page. And test it.`, `the same recording goes again, and the words come after the others: "${await text()}"`);
    t.fx.on.set("POST /api/voice", { text: "" }); await speak(); await t.click(mic); await step("off"); await t.snap("no-words"); await quiet(t);
    t.fx.fail("POST /api/voice/wake", "This speech model is not on the server yet."); await t.click(mic); await step("off"); await t.snap("no-model"); t.fx.on.delete("POST /api/voice/wake"); await quiet(t);
    await t.page.evaluate(() => { (window as any).blocked = true; }); await t.click(mic); await step("off"); await t.snap("blocked"); await t.page.evaluate(() => { (window as any).blocked = false; }); await quiet(t);
    const wakes = posts("/api/voice/wake"), devices = (on: boolean) => t.page.evaluate((on) => { const w = window as any; if (on) delete w.navigator.mediaDevices; else Object.defineProperty(w.navigator, "mediaDevices", { value: undefined, configurable: true }); }, on);
    await devices(false); await t.click(mic); await t.snap("http-address"); t.check(posts("/api/voice/wake") === wakes && await t.page.locator("#toast").innerText().then((x) => x.includes("https://")), "an http address: it says why, and loads no model"); await devices(true); await quiet(t);
    if (t.phone) t.check(await t.page.locator("#foot .picks .quiet:has([name=mode]) span").evaluate((x) => x.scrollWidth <= x.clientWidth), "the mode is not cut off");
    t.fx.on.set("POST /api/voice", { text: "" }); await t.click(".speak button"); await t.page.locator('.speak small:text-is("AI voice")').waitFor(); await speak(); t.check(await t.page.locator(".speak small").count() === 0, "the microphone ends the spoken summary"); await t.click(mic); await step("off"); await quiet(t); t.fx.on.set("POST /api/voice", { text: "And test it." });
    if (!t.phone) {
      // The key you hold. The time of the page stands still, so `settle` is how long you hold it.
      const kb = t.page.keyboard, sent = () => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${ID.idle}/message`)), state = () => t.page.locator("#foot .voice").getAttribute("data-step"), words = (text: string) => t.fx.on.set("POST /api/voice", { text });
      const down = async (...keys: string[]) => { for (const k of keys) await kb.down(k); await t.settle(300); }, up = async (...keys: string[]) => { for (const k of keys) await kb.up(k); await t.settle(); };
      const talk = async (...keys: string[]) => { await down(...keys); await step("hears"); await new Promise((r) => setTimeout(r, 400)); await t.settle(1_200); }, empty = async () => { await t.page.locator(box).fill(""); };
      await empty(); words("Sent by key."); await talk("Alt", "v"); await t.snap("held"); await up("v", "Alt"); await step("off"); await t.settle();
      t.check(sent().length === 1 && sent()[0].includes("Sent by key.") && await text() === "" && await off(), `release sends it once: ${sent().length}, box "${await text()}"`); await t.snap("sent-by-key");
      await t.page.locator(box).fill("About the footer:"); words("Make it blue."); await talk("Alt", "v"); await up("Alt", "v"); await step("off"); await t.settle(); t.check(sent().length === 2 && sent()[1].includes("About the footer: Make it blue."), "it goes with what you wrote before");
      const kept = async (what: string, expected: string, n = 2) => { await t.settle(); t.check(await text() === expected && sent().length === n, `${what}: box "${await text()}", ${sent().length} sent`); await empty(); };
      await t.key("Alt+v"); await step("off"); await t.snap("too-short"); await kept("a short press", ""); await quiet(t);
      words("Stays here."); await talk("Alt", "v"); await t.page.evaluate(() => dispatchEvent(new Event("blur"))); await step("off"); await up("v", "Alt"); await kept("another window", "Stays here.");
      await talk("Alt", "v"); await t.key("Escape"); await step("off"); await up("v", "Alt"); t.check(t.page.url().includes(ID.idle), "Esc stays in the session"); await kept("Esc", "");
      await talk("Alt", "v"); await kb.press("b"); t.check(await state() === "hears", "a key by accident does not end it"); await up("v", "Alt"); await step("off"); await t.settle(); t.check(sent().length === 3 && !sent()[2].includes("b\""), "and it writes nothing");
      await t.page.locator(box).fill("! ls"); words("minus a"); await talk("Alt", "v"); await up("v", "Alt"); await step("off"); await kept("a command", "! ls minus a", 3);
      words("Slow."); t.fx.hold = /POST \/api\/voice$/; await talk("Alt", "v"); await up("v", "Alt"); await step("writes"); await t.page.locator(box).fill("I write on"); t.fx.release(); await step("off"); await kept("you wrote on", "I write on Slow.", 3);
      t.fx.fail("POST /api/voice", "The speech model stopped. Send the recording again.", 502); await talk("Alt", "v"); await up("v", "Alt"); await step("again"); words("Second try."); await down("Alt", "v"); await up("v", "Alt"); t.check(await state() === "again", "the key does not throw away a recording that is still here");
      await t.click(mic); await step("off"); await kept("sent again by the button", "Second try.", 3); await quiet(t);
      // Another key, chosen in the settings.
      const at = '[data-set="Key to speak"]', keyNow = () => t.page.locator(`${at} kbd`).textContent();
      await t.go("#/settings/messages"); await t.click(at); await t.snap("asks-for-a-key"); await t.key("g"); await t.snap("not-this-key"); await t.key("Escape"); t.check(await keyNow() === "Alt V" && t.page.url().includes("settings"), "Esc keeps the old key and the page");
      await t.click(at); await t.key("AltRight"); t.check(await keyNow() === "Right Alt", `the new key, not ${await keyNow()}`); await t.snap("new-key");
      await t.page.locator('label:has([data-set="When you release the key:no"])').click(); await t.go(session(ID.idle)); words("Only written.");
      await talk("AltRight"); await up("AltRight"); await step("off"); await kept("only write it down", "Only written.", 3);
      await kb.down("AltRight"); await t.settle(50); t.check(await state() === "off", "alone it waits a moment"); await kb.press("Digit1"); await up("AltRight"); await t.settle(600); t.check(await t.page.locator('.voice:not([data-step="off"])').count() === 0, "a shortcut is no recording");
      await t.go(session(ID.idle)); await down("Alt", "v"); await up("v", "Alt"); t.check(await state() === "off", "the old key does nothing now");
      await t.page.evaluate(() => { localStorage.removeItem("talkkey"); localStorage.removeItem("talksends"); });
      await t.go("#/"); words("A new session."); await down("Alt", "v"); await t.page.locator('#compose .voice[data-step="hears"]').waitFor({ state: "attached" }); await new Promise((r) => setTimeout(r, 400)); await t.settle(1_200); await up("v", "Alt"); await t.page.locator('#compose .voice[data-step="off"]').waitFor({ state: "attached" }); await t.settle();
      t.check(t.fx.log.some((l) => /^POST \/api\/sessions /.test(l) && l.includes("A new session.")), "on the page with all sessions it starts one"); await t.go(session(ID.idle)); await t.click(mic); await step("hears"); await t.key("Enter"); await step("off"); t.check(sent().length === 3, "Enter still ends the recording of the button and does not send");
    }
    await speak(); await t.go("#/"); t.check(await t.page.evaluate(() => !(window as any).track || (window as any).track.readyState === "ended"), "no microphone after you leave");
  },
  /** On a phone: a button to hold in the place of an empty message box. With real touches. */
  async hold(t) {
    await tone(t); t.fx.on.set("POST /api/voice", { text: "Fix the sign-up page." }); await t.go(session(ID.idle));
    if (!t.phone) return t.check(await t.page.locator(".holdit").count() === 0 && await t.page.locator(box).isVisible(), "only a phone has the button");
    const cdp = await t.page.context().newCDPSession(t.page), b = ".holdit", text = () => t.page.locator(box).inputValue(), words = (text: string) => t.fx.on.set("POST /api/voice", { text });
    const sent = (id: string = ID.idle) => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${id}/message`)), sounds = () => t.fx.log.filter((l) => l.startsWith("POST /api/voice ")).length;
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", up = 0) => { const r = type === "touchEnd" || type === "touchCancel" ? null : (await t.page.locator(`${b}:visible`).boundingBox())!; await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: r ? [{ x: r.x + r.width / 2, y: r.y + r.height / 2 - up }] : [] }); await t.settle(); };
    const step = async (name: string) => { await t.page.locator(`${b}[data-step="${name}"]:visible`).waitFor(); await t.settle(); }, down = async () => { await touch("touchStart"); await step("hears"); await new Promise((r) => setTimeout(r, 400)); await t.settle(1_200); };
    const ended = async () => { await t.page.waitForFunction(() => (window as any).track.readyState === "ended", null, { polling: 50 }); await t.settle(300); }, off = async () => { await ended(); await step("off"); };
    t.check(!await t.page.locator(box).isVisible() && !await t.page.locator("#foot .saved").count(), "no text box and no saved prompts"); await t.snap("closed");
    await down(); await t.snap("held"); t.fx.hold = /POST \/api\/voice$/; await touch("touchEnd"); await step("writes"); await t.snap("writes"); t.fx.release(); await off();
    t.check(sent().length === 1 && sent()[0].includes("Fix the sign-up page."), `release sends it once, not ${sent().length} times`); t.check(!await t.page.locator(box).isVisible() && await text() === "", "and the button is back"); await t.snap("sent");
    await down(); await touch("touchMove", 160); await step("away"); await t.snap("away"); await touch("touchEnd"); await off(); t.check(sent().length === 1 && sounds() === 1, "slide away: nothing goes out");
    await down(); await touch("touchMove", 160); await step("away"); await touch("touchMove", 10); await step("hears"); words("Back again."); await touch("touchEnd"); await off(); t.check(sent().length === 2, "back on the button it is sent");
    await touch("touchStart"); await touch("touchEnd"); await step("off"); t.check(sent().length === 2 && sounds() === 2, "a short tap sends nothing"); await t.snap("too-short"); await quiet(t);
    // Not sent: then you see the text, and the button is back when the box is empty.
    words("A call came."); await down(); await touch("touchCancel"); await ended(); t.check(await text() === "A call came." && await t.page.locator(box).isVisible() && await t.page.locator(b).count() === 0 && sent().length === 2, `cut off: it stays in the box, "${await text()}"`); await t.snap("cut-off");
    await t.click("#foot .send[type=submit]"); await step("off"); t.check(sent().length === 3, "Send sends it, and the button is back");
    t.fx.fail(`POST /api/sessions/${ID.idle}/message`, "Claude did not start.", 500); words("Not sent."); await down(); await touch("touchEnd"); await ended(); t.check(await text() === "Not sent." && await t.page.locator(box).isVisible(), "not sent: the text is in the box"); await t.snap("not-sent"); t.fx.on.delete(`POST /api/sessions/${ID.idle}/message`); await t.page.locator(box).fill(""); await quiet(t);
    const n = sent().length; t.fx.fail("POST /api/voice", "The speech model stopped. Send the recording again.", 502); await down(); await touch("touchEnd"); await step("again"); await t.snap("failed"); await quiet(t); words("Second try."); await t.click(b); await ended(); t.check(await text() === "Second try." && sent().length === n, "a second try is not sent by itself"); await t.page.locator(box).fill("");
    // The message box, and back.
    await t.click('#foot [aria-label="Write a message"]'); t.check(await t.page.locator(box).evaluate((x) => x === document.activeElement), "the text box has the focus, so the keyboard comes"); await t.snap("message-box");
    await t.go(session(ID.busy)); t.check(await t.page.locator(b).count() === 0, "it stays the message box in other sessions"); await t.click('#foot [aria-label="Hold to talk"]'); await step("off"); t.check(await t.page.locator("#act .stop").isVisible(), "Stop is there while Claude works"); await t.snap("busy");
    // Without a finger, as a screen reader does it.
    words("Queued."); await t.page.locator(b).evaluate((x: HTMLElement) => x.click()); await step("hears"); await new Promise((r) => setTimeout(r, 400)); await t.page.locator(b).evaluate((x: HTMLElement) => x.click()); await off(); t.check(sent(ID.busy).length === 1, "a click without a finger starts it, and one more sends it");
    t.fx.send(ID.busy, { type: "pending", pending: [data.bash] }); await t.settle(); await t.snap("with-a-request");
    await t.go("#/settings/messages"); await t.snap("settings"); await t.page.locator('label:has([data-set="When you release the button:no"])').tap(); await t.go(session(ID.idle)); words("Only written."); await down(); t.check(await t.page.locator(b).evaluate((x) => x.getBoundingClientRect().right <= innerWidth - 12 && x.lastElementChild!.scrollWidth <= x.lastElementChild!.clientWidth), "the button fits the screen, with its words"); await t.snap("held-to-write"); await touch("touchEnd"); await ended(); t.check(await text() === "Only written." && sent().length === n, "only write it down"); await t.page.locator(box).fill(""); await t.page.evaluate(() => localStorage.removeItem("talksends"));
    await t.go("#/"); await t.snap("all-sessions"); words("A new session."); await down(); await touch("touchEnd"); await off(); t.check(t.fx.log.some((l) => /^POST \/api\/sessions /.test(l) && l.includes("A new session.")), "on the page with all sessions it starts one");
    await t.page.evaluate((s) => (document.querySelector(`${s} button[aria-label^=Reply]`) as HTMLElement).click(), row(ID.idle)); await t.settle(); await t.page.locator(".reply .holdit").waitFor(); t.check(await t.page.locator('.reply button:text-is("Cancel")').isVisible(), "a reply can be cancelled"); t.check(await t.page.locator(`${b}:visible`).count() === 1, "one button, not two"); await t.snap("reply"); await t.click('.reply button:text-is("Cancel")');
    await t.page.evaluate(() => { (window as any).blocked = true; }); await touch("touchStart"); await t.settle(500); await touch("touchEnd"); await step("off"); await t.snap("blocked"); t.check(await t.page.locator("#toast").innerText().then((x) => x.includes("blocked")), "a blocked microphone says why");
  },
  async speak(t) {
    const at = (n: number) => `.speak >> nth=${n}`, bar = (n: number) => t.page.locator(".speak").nth(n), press = (n: number) => t.click(`${at(n)} >> button`), says = async (n: number, text: string) => { await bar(n).locator(`small:text-is("${text}")`).waitFor(); await t.settle(); };
    const posts = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/speak/${what}`)), quietNow = async (what: string) => t.check(await t.page.locator(".speak small").count() === 0, what);
    const answer = (uuid: string, text: string) => t.fx.send(ID.idle, { type: "status", status: "busy" }, { type: "item", item: { kind: "user", text: "Go on", uuid: `${uuid}-q` } }, { type: "item", item: { kind: "text", text, uuid } });
    await t.go(session(ID.idle)); await t.snap("closed"); t.check(await t.page.locator(".speak").count() === 2, `one button for each turn: ${await t.page.locator(".speak").count()}`);
    t.fx.hold = /speak\/words/; await press(1); await says(1, "Writing a summary…"); await t.snap("writes");
    t.fx.hold = /speak\/sound/; { const go = t.fx.hold; t.fx.release(); t.fx.hold = go; } await says(1, "Making the sound…"); t.fx.release(); await says(1, "AI voice"); await t.snap("speaks"); const seen = async (what: string) => t.check(await t.page.evaluate(() => document.querySelector(".speak p")!.getBoundingClientRect().bottom <= document.querySelector("#foot")!.getBoundingClientRect().top), `${what}: the words are above the message box`); await seen("a press");
    t.check(posts("words").length === 1 && posts("words")[0].includes('"lang":"en"') && posts("words")[0].includes("And a last word."), `it sends the answer: ${posts("words")}`); await t.settle(); t.check(posts("sound").length === 2, "one sound for each sentence");
    await press(1); await quietNow("Stop ends it"); await press(1); await says(1, "AI voice"); t.check(posts("words").length === 1, "the second time costs nothing");
    await press(0); await says(0, "AI voice"); t.check(await t.page.locator(".speak small").count() === 1, "only one speaks");
    if (!t.phone) { await t.key("Escape"); await quietNow("Esc ends it"); t.check(t.page.url().includes(ID.idle), "and stays in the session"); await press(0); await says(0, "AI voice"); }
    await t.go(); await t.go(session(ID.idle)); await quietNow("another page ends it");
    await press(1); await says(1, "AI voice"); t.fx.on.set("POST /api/speak/sound", new Int16Array(4_410)); await press(0); await t.page.locator(".speak small").waitFor({ state: "detached" }); // only a sound that really plays comes to its end
    await t.settle(); await quietNow("it ends by itself"); t.fx.on.delete("POST /api/speak/sound");
    t.fx.fail("POST /api/speak/sound", "The voice is not on this computer yet. Run: hwee voice speak"); await press(0); await t.page.locator("#toast").waitFor(); await quietNow("a failure leaves nothing open"); await t.snap("no-voice"); await quiet(t); t.fx.on.delete("POST /api/speak/sound");
    // By itself: off at first, and only for an answer.
    answer("b1", "Not spoken."); t.fx.send(ID.idle, { type: "status", status: "idle" }); await t.settle(300); await quietNow("off at first");
    await t.go("#/settings/messages"); await t.page.locator('fieldset:has(legend:text-is("Spoken summary")) label:has-text("Tiếng Việt")').click(); await t.settle(); const flip = t.page.locator('.setbody :is(button, label):has-text("Speak by itself")').first();
    t.fx.fail("POST /api/speak/wake", "The voice is not on this computer yet. Run: hwee voice speak"); await flip.click(); await t.settle(300); t.check(await t.page.evaluate(() => localStorage.getItem("speakalone")) !== "yes", "no voice: it stays off"); await quiet(t); t.fx.on.delete("POST /api/speak/wake");
    await flip.click(); await t.settle(300); await flip.scrollIntoViewIfNeeded(); await t.snap("settings"); t.check(await t.page.evaluate(() => localStorage.getItem("speakalone")) === "yes", "it is on");
    await t.go(session(ID.idle)); const before = posts("words").length, last = async () => (await t.page.locator(".speak").count()) - 1;
    answer("b2", "I looked at it. One test still fails."); await t.settle(300); t.check(posts("words").length === before && !(await t.page.locator(".speak").last().innerText()).includes("Stop"), "not while Claude works"); const shown = await t.page.locator(".speak").count();
    t.fx.send(ID.idle, { type: "status", status: "idle" }); await t.settle(300); t.check(await t.page.locator(".speak").count() === shown + 1, "the button comes when Claude finished"); await says(await last(), "AI voice"); await t.snap("by-itself"); await seen("by itself"); t.check(posts("words").length === before + 1 && posts("words").at(-1)!.includes('"lang":"vi"'), "one request, in Vietnamese");
    t.fx.send(ID.idle, { type: "status", status: "busy" }, { type: "status", status: "idle" }); await t.settle(300); t.check(posts("words").length === before + 1, "the same answer speaks once");
    if (await t.page.locator(".speak small").count()) await press(await last());
    t.fx.send(ID.idle, { type: "status", status: "busy" }, { type: "item", item: { kind: "text", text: "I will run it.", uuid: "b3" } }, { type: "item", item: { kind: "tool", id: "tb", name: "Bash", summary: "ls", detail: "ls" } }, { type: "status", status: "idle" }); await t.settle(300); t.check(posts("words").length === before + 1, "a turn that ends with a step is no answer");
    // You stopped it: that is no answer. While the connection is away it finishes: that is one.
    const had = posts("words").length; t.fx.send(ID.idle, { type: "status", status: "busy" }, { type: "item", item: { kind: "text", text: "I start with", uuid: "b6" } }, { type: "item", item: { kind: "note", text: "Stopped." } }, { type: "status", status: "idle" }); await t.settle(300); t.check(posts("words").length === had, "a turn that you stopped does not speak");
    t.fx.send(ID.idle, { type: "status", status: "busy" }); await t.settle(); t.fx.snapshot[ID.idle] = { items: [...data.items(), { kind: "user", text: "Go on", uuid: "b7-q" }, { kind: "text", text: "It finished while you were away.", uuid: "b7" }] }; t.fx.drop(); await t.settle(5000); await says(await last(), "AI voice"); t.check(posts("words").length === had + 1, "it finished while the connection was away: it speaks once"); await press(await last()); delete t.fx.snapshot[ID.idle];
    // After a reload nobody touched the page, and a browser then plays nothing. The page says so and Claude writes nothing.
    await t.page.addInitScript(() => { const c = AudioContext.prototype, go = c.resume, own = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "state")!, open = new WeakSet(), after = new MessageChannel(); let tap = false; after.port1.onmessage = () => { tap = false; }; for (const e of ["pointerup", "click", "keydown"]) addEventListener(e, () => { tap = true; after.port2.postMessage(0); }, true); Object.defineProperty(c, "state", { get() { return open.has(this) ? own.get!.call(this) : "suspended"; } }); c.resume = function () { if (tap) open.add(this); return open.has(this) ? go.call(this) : new Promise(() => {}); }; }); // this browser has no such rule
    const asked = posts("words").length; await t.page.reload(); await t.settle(); answer("b4", "The next answer."); t.fx.send(ID.idle, { type: "status", status: "idle" }); await t.settle(700); await t.snap("no-tap-yet"); t.check(posts("words").length === asked && (await t.page.locator("#toast").innerText()).includes("only after a tap"), "no tap yet: it says so, and Claude writes nothing"); await quietNow("and nothing stays open");
    await quiet(t); await t.click("#log"); answer("b5", "One more answer."); t.fx.send(ID.idle, { type: "status", status: "idle" }); await t.settle(700); await says(await last(), "AI voice"); await press(await last()); // a tap anywhere opens the sound
  },
  async browser(t) {
    const id = ID.idle, at = `screen ${id}`, posts = (part: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${id}/touch`) && l.includes(part)).length;
    const picture = await t.page.evaluate(() => {
      const c = document.createElement("canvas"), d = c.getContext("2d")!; c.width = 780; c.height = 493;
      const box = (x: number, y: number, w: number, h: number, fill: string) => { d.fillStyle = fill; d.fillRect(x, y, w, h); d.strokeRect(x, y, w, h); }, text = (what: string, x: number, y: number, size: number, fill = "#111") => { d.fillStyle = fill; d.font = `${size}px sans-serif`; d.fillText(what, x, y); };
      d.strokeStyle = "#999"; box(0, 0, 780, 493, "#f4f5f7"); box(200, 70, 380, 245, "#fff"); text("Log in to Shop", 230, 120, 24);
      box(230, 140, 320, 38, "#fff"); text("me@shop.test", 240, 165, 15); box(230, 190, 320, 38, "#fff"); text("••••••••", 240, 215, 15); box(230, 240, 320, 40, "#1a56db"); text("Log in", 368, 265, 15, "#fff");
      return c.toDataURL("image/jpeg", 0.65).split(",")[1];
    });
    const tabs = [{ id: 1, url: "https://shop.test/account/login?next=%2Forders%2F2026%2Fdecember%2Fall", title: "Log in to Shop" }], frame = { type: "frame", data: picture, width: 780, height: 493 };
    const ready = async () => { t.fx.send(at, { type: "open", view: "v1" }, { type: "tabs", tabs, shown: 1 }, frame); await t.settle(300); };
    const control = async (c: string, text?: string) => { t.fx.send(at, { type: "control", control: c, text }); await t.settle(300); };
    const lead = (name: string) => t.click(`.lead button:text-is("${name}")`), more = async (line?: string) => { await t.click('[aria-label="More for this page"]'); if (line) await t.click(`.webmenu button:has-text("${line}")`); };
    const says = () => t.page.locator(".lead p").innerText();

    const state = () => t.page.locator(`${t.phone ? "#strip" : "#views"} [data-kind=web]`).getAttribute("data-state");
    await t.go(session(id)); t.check((await state()) === "off", "the button is there without a browser");
    t.fx.get(id).browsing = true; await t.settle(5100); await t.snap("button"); t.check((await state()) === "on", "a page is open");
    if (t.phone) { await menu(t); await t.snap("menu"); await t.click(".tiles [data-kind=web]"); } else await t.click("#views [data-kind=web]");
    await t.snap("connecting");
    t.fx.send(at, { type: "open", view: "v1" }, { type: "about", logins: true, remote: false, others: [], hidden: false, mine: { chromes: [] } }, { type: "tabs", tabs: [], shown: 0 }); await t.snap("no-browser");
    await ready(); await t.snap("watching"); t.check(posts('"t":"seen"') === 1, "the page says that the picture arrived");
    await t.page.locator("#screen img").click({ position: { x: 20, y: 20 } }); t.check(!posts('"t":"down"'), "without control a click does nothing");
    t.check((await t.page.locator(".address").innerText()).startsWith("shop.test/account") && !(await t.page.locator("button.address").count()), "the site is there to read"); t.check(!(await t.page.locator(".webtabs").count()), "one tab needs no list");
    await lead("Take control"); t.check(posts('"control":true') === 1, "control is asked for");
    await control("wait"); await t.snap("waiting");
    await control("claude", "Claude still works in the browser. Try again, or press Stop first."); await t.snap("not-now");
    await control("you"); await t.snap("control");
    const fits = t.fx.log.filter((l) => l.includes('"t":"fit"')); t.check(fits.length === (t.phone ? 1 : 0) && (!t.phone || fits[0].includes(`"width":${t.size.width}`)), "only a phone gives the page its own size");
    await more(); await t.snap("more"); await t.key("ArrowDown", "Escape"); await t.settle(); t.check(!(await t.page.locator(".webmenu").count()) && (await t.page.locator("#screen").isVisible()), "Escape closes the menu, and not the panel");
    await t.click("button.address"); await t.settle(); await t.snap("address"); await t.key("Escape"); await t.settle(); t.check((await t.page.locator("button.address").count()) && (await t.page.locator("#screen").isVisible()), "Escape keeps the address");
    await t.click("button.address"); await t.page.keyboard.type("shop.test/orders"); await t.key("Enter"); await t.settle(); t.check(posts('"url":"https://shop.test/orders"') === 1, "another address goes to the browser");

    // The middle of the picture is the middle of the page, at each size.
    const box = (await t.page.locator("#screen img").boundingBox())!, middle: [number, number] = [box.x + box.width / 2, box.y + box.height / 2];
    if (t.phone) await t.page.touchscreen.tap(...middle); else await t.page.mouse.click(...middle);
    await t.settle();
    const down = JSON.parse(t.fx.log.find((l) => l.includes('"t":"down"'))!.replace(/^POST \S+ /, "")).events.find((e: any) => e.t === "down");
    t.check(Math.abs(down.x - 390) <= 2 && Math.abs(down.y - 246) <= 2, `a click in the middle lands at ${down.x},${down.y}`);
    if (t.phone) {
      // The keys of a phone go to a hidden text field, and from there to the browser.
      const pad = "#screen textarea", isOpen = () => t.page.evaluate(() => document.activeElement?.matches("#screen textarea")), tap = async () => { await t.page.touchscreen.tap(...middle); await t.settle(); };
      const sent = () => { const all = t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${id}/touch`)).flatMap((l) => JSON.parse(l.replace(/^POST \S+ /, "")).events ?? []).filter((e: any) => e.t === "type" || e.t === "key").map((e: any) => e.text ?? `<${e.key}>`).join(""); return all; };
      const after = async (what: () => Promise<unknown>) => { const had = sent().length; await what(); await t.settle(); return sent().slice(had); };
      t.check(await isOpen(), "a tap opens the keyboard"); t.check(posts('"t":"field"') === 1, "and asks if it is a text field");
      const spot = await t.page.locator(pad).evaluate((n) => { const r = n.getBoundingClientRect(); return [r.x, r.y + r.height / 2]; }); t.check(Math.abs(spot[0] - middle[0]) <= 3 && Math.abs(spot[1] - middle[1]) <= 3, `the hidden field is under the finger: ${spot} and ${middle}`);
      t.fx.send(at, { type: "field", on: true }); await t.settle(300); t.check(await isOpen(), "it stays for a text field");
      let got = await after(() => t.page.keyboard.type("n /1")); t.check(got === "n /1", `letters go once to the browser, and are no shortcuts here: ${got}`);
      got = await after(() => t.key("Backspace")); t.check(got === "<Backspace>", `Backspace goes once: ${got}`);
      got = await after(() => t.key("Enter", "Backspace")); t.check(got === "<Enter><Backspace>", `Backspace also works where nothing was typed: ${got}`);
      got = await after(() => t.page.evaluate(() => { for (const c of "huy") document.execCommand("insertText", false, c); const p = document.activeElement as HTMLTextAreaElement; p.setSelectionRange(p.value.length - 2, p.value.length); document.execCommand("insertText", false, "úy"); }));
      t.check(got === "huy<Backspace><Backspace>úy", `an accent that comes later: ${got}`);
      got = await after(() => t.page.evaluate(() => { (document.activeElement as HTMLTextAreaElement).setSelectionRange(40, 40); for (const c of "xy") document.execCommand("insertText", false, c); })); t.check(got === "xy", `the cursor moved up in the hidden field: ${got}`);
      got = await after(async () => { for (let n = 0; n < 120; n++) await t.page.keyboard.press("Backspace"); }); t.check(got === "<Backspace>".repeat(120), "holding Backspace never runs out");
      await t.click('.screen button:text-is("Tab")'); t.check(await isOpen(), "the keyboard stays open for the next field");
      await tap(); t.fx.send(at, { type: "field", on: false }); await t.settle(300); t.check(!(await isOpen()), "it closes when you tap a button of the page");
      await tap(); await tap(); t.fx.send(at, { type: "field", on: false }); await t.settle(300); t.check(await isOpen(), "the answer to an older tap does not close it"); t.fx.send(at, { type: "field", on: false }); await t.settle(300);
      await t.click('.screen button[aria-label="Keyboard"]'); t.check(await isOpen(), "you can open it yourself");
    }
    if (!t.phone) {
      t.check(await t.page.evaluate(() => document.activeElement?.id === "screen"), "a mouse needs no hidden field");
      await t.page.keyboard.type("n /1"); await t.key("Tab", "Control+a", "Escape", "Enter");
      const sent = t.fx.log.filter((l) => l.includes("/touch")).join("\n");
      t.check(["Tab", "Control+a", "Escape", "Enter"].every((k) => sent.includes(`"key":"${k}"`)), "keys go to the browser");
      t.check([...sent.matchAll(/"t":"type","text":"([^"]*)"/g)].map((m) => m[1]).join("") === "n /1", "letters go to the browser, and are no shortcuts here");
      t.check(await t.page.locator("#screen").isVisible(), "Escape does not close the panel");
      await t.key("Shift+Escape"); t.check(await t.page.evaluate(() => document.activeElement?.textContent === "Give back"), "Shift+Escape leaves the page");
    }
    if (t.phone) {
      const text = t.page.locator("input[name=typed]"); await more("Write the text first"); await text.fill("S3cret word"); await t.click('.screen button:text-is("Type it")');
      t.check(posts('"text":"S3cret word"') === 1 && (await text.inputValue()) === "", "the text is sent, and the field is empty again");
      await t.click('.screen button[aria-label="Down"]'); t.check(posts('"key":"ArrowDown"') === 1, "a phone has the keys for a list too");
      await t.click('.screen button[aria-label="Hide text"]'); await text.fill("hidden"); await t.snap("hidden-text"); await text.fill(""); await more("Hide the text field"); t.check(!(await text.count()), "the field is away again");
      await more("as on a computer"); t.check(posts('"t":"own"') === 1, "the page has its own size again"); await more("as on a phone");
    } else t.check(!(await t.page.locator(".screen .keys").count()), "a computer has its own keys");
    await more("Larger"); await t.snap("larger"); t.check(await t.page.locator("#screen").evaluate((n) => Math.abs(n.scrollLeft - (n.scrollWidth - n.clientWidth) / 2) <= 1 && n.scrollLeft > 50), "larger starts in the middle"); await more("Fit");
    t.fx.send(at, { type: "tabs", tabs: [...tabs, { id: 2, url: "https://accounts.test/choose", title: "Choose an account" }], shown: 2 }); await t.snap("two-tabs");

    t.fx.on.set(`POST /api/sessions/${id}/touch`, (b: any) => (b.control === false && !b.anyway ? { secret: true } : {}));
    await lead("Give back"); await t.snap("password-left"); t.check((await says()).startsWith("A password may still be"), "it says why you still have control");
    await lead("Back to the page"); t.check((await says()).startsWith("You have control"), "you go on");
    // The connection breaks, and you have control again after it.
    const had = posts('"control":true');
    t.fx.drop(); await t.settle(300); await t.snap("lost"); await t.settle(2_100); await ready(); t.check(posts('"control":true') === had + 1, "control is asked for again"); await control("you");
    await lead("Give back"); await lead("Give back anyway"); t.check(posts('"anyway":true') === 1, "given back anyway"); await control("claude"); await t.snap("given-back");
    // What Claude does there, in words.
    t.fx.send(id, { type: "status", status: "busy" }, ...[["navigate", { url: "https://shop.test/orders" }], ["type", { element: "Search", text: "S3cret" }]].map(([tool, input], n) => ({ type: "item", item: { kind: "tool", id: `w${n}`, name: `mcp__playwright__browser_${tool}`, summary: "", detail: JSON.stringify(input) } })));
    await t.settle(300); await t.snap("works"); t.check((await says()).replace(/\s+/g, " ") === "Claude types in “Search” Before that: opened shop.test", `the step of Claude: ${await says()}`);
    t.fx.send(id, { type: "status", status: "idle" }); await t.settle(300); t.check((await says()).startsWith("You are watching"), "and that it is done");
    const close = async () => { await t.click('.webbar [aria-label="Close"]'); await t.settle(300); };
    await close(); t.check(!(await t.page.locator("#screen").count()), "the panel is closed");

    // Claude asks for a login. Two presses: Take control, and Done.
    const asks = (n: number, labels: string[]) => { t.fx.send(id, { type: "pending", pending: [{ ...data.question, requestId: `h${n}`, input: { questions: [{ question: "shop.test needs your login.", header: "Login", multiSelect: false, options: labels.map((label) => ({ label, description: "" })) }] } }] }); return t.settle(300); };
    const answers = () => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${id}/answer`)), card = (name: string) => t.click(`#foot .handoff button:text-is("${name}")`), took = posts('"control":true');
    t.fx.on.set(`POST /api/sessions/${id}/answer`, {}); await asks(1, ["Done", "Skip this"]); await t.snap("question"); if (!t.phone) t.check((await state()) === "need", "the button says that Claude waits");
    await card("Take control"); await ready(); t.check(posts('"control":true') === took + 1, "the panel opens, and control is asked for"); await control("you"); await t.snap("your-turn");
    await lead("Done, continue"); await t.settle(300); t.check(!answers().length, "with a password in the page Claude gets no answer"); await t.snap("your-turn-password"); await lead("Back to the page");
    t.fx.on.set(`POST /api/sessions/${id}/touch`, {}); await lead("Done, continue"); await t.settle(300);
    const last = t.fx.log.filter((l) => l.startsWith("POST") && !l.includes('"seen"')).slice(-2); t.check(last[0].includes('"control":false') && last[1].includes('"answers":{"shop.test needs your login.":"Done"}'), `first the browser, then the answer: ${last.join(" ")}`);
    t.fx.send(id, { type: "pending", pending: [] }); await control("claude");
    await asks(2, ["Done", "Skip this"]); await t.snap("asks-in-panel"); t.check((await says()).startsWith("shop.test needs your login."), "an open panel says it too"); await lead("Skip this"); await t.settle(300); t.check(answers().length === 2 && answers()[1].includes('"Skip this"'), "skipped from the panel");
    t.fx.send(id, { type: "pending", pending: [] }); await t.settle(300); await close();
    await asks(3, ["Done", "Skip this"]); await card("Write an answer"); await t.settle(); t.check(await t.page.locator("#foot form.ask fieldset").isVisible(), "you can answer in your own words");
    // Another question while a browser is open: the normal card, with the way to the browser.
    await asks(4, ["Red", "Blue"]); t.check(!(await t.page.locator("#foot .handoff").count()), "a normal question stays a normal question"); await t.click("#foot .ask .tobrowser"); await ready(); await t.snap("from-question");
  },
  /** No page is open yet: each kind of session says what to do. Then the two ways to end a browser. */
  async browserStart(t) {
    const id = ID.idle, at = `screen ${id}`, none = { type: "tabs", tabs: [], shown: 0 }, about = (more = {}) => ({ type: "about", logins: false, remote: false, others: [], hidden: false, mine: { chromes: [] }, ...more });
    const web = async () => { await quiet(t); if (t.phone) { await menu(t); await t.click(".tiles [data-kind=web]"); } else await t.click("#views [data-kind=web]"); };
    const ask = async (what: string) => { await t.page.locator(".guide [name=what]").fill(what); await t.click('.guide button:text-is("Ask Claude")'); await t.settle(300); }, sent = () => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${id}/message`));
    await t.go(session(id)); await t.page.locator(box).fill("My own words"); await web(); t.fx.send(at, { type: "open", view: "v1" }, about(), none); await t.snap("guide");
    t.check(!(await t.page.locator(".ends").count()), "nothing to close or to clear");
    t.fx.on.set(`POST /api/sessions/${id}/message`, {}); await ask("shop.test/orders, check my last order"); await t.snap("asked");
    t.check(sent().length === 1 && sent()[0].includes("Use your browser for this: shop.test/orders, check my last order. If the page needs something that only I can do, such as a login, ask me and I do it in the Browser panel."), `Claude gets it: ${sent()}`);
    t.check((await t.page.locator(box).inputValue()) === "My own words", "what you wrote in the message box stays");
    t.fx.send(at, about({ hidden: true }), none); await t.snap("cannot-find"); t.fx.send(at, { type: "control", control: "you" }); await t.settle(300); await t.click('.guide button:text-is("Ask Claude to open it again")'); await t.settle(300); t.check(sent().length === 2 && sent()[1].includes("browser_close"), "Claude opens it again"); t.check(t.fx.log.filter((l) => l.startsWith("POST")).slice(-2)[0].includes('"control":false'), "your control of a browser that is gone ends first"); t.fx.send(at, { type: "control", control: "claude" });

    // After a restart, with logins. Then Chrome on the Mac, which another session uses too.
    t.fx.get(id).lost = data.NOW - 3 * 60 * 60_000; await t.settle(5100); t.fx.send(at, about({ logins: true }), none); await t.snap("after-restart");
    const shop = { type: "tabs", tabs: [{ id: 1, url: "https://shop.test/", title: "Shop" }], shown: 1 };
    t.fx.send(at, about({ remote: true, others: ["Fix the checkout of the shop", "Open in the terminal"] }), shop); await t.snap("shared-mac");
    const more = async (line?: string) => { await quiet(t); await t.click('[aria-label="More for this page"]'); if (line) await t.click(`.webmenu button:has-text("${line}")`); };
    await more(); t.check(!(await t.page.locator(".webmenu [data-end]").count()), "Chrome on the Mac is not closed from here"); await t.key("Escape");

    const ends = (what: string) => t.fx.log.filter((l) => l === `POST /api/sessions/${id}/browser {"do":"${what}"}`).length;
    t.fx.on.set(`POST /api/sessions/${id}/browser`, {}); t.fx.send(at, about({ logins: true }), shop); await t.settle(300);
    await more("Close Claude's browser"); t.check(ends("close") === 1, "closed at once"); await t.snap("closed");
    await more("Clear logins"); await t.snap("clear-asks"); t.check(!ends("clear"), "clearing asks first");
    await t.click('#dialog button:text-is("Clear logins"), dialog button:text-is("Clear logins")'); t.check(ends("clear") === 1, "cleared after your yes"); await t.snap("cleared");
    if (t.wide && (await t.page.locator(".webbar").count())) await t.click('.webbar [aria-label="Close"]');

    for (const [name, other] of [["terminal", ID.terminal], ["background", ID.background], ["stopped", ID.stopped]] as const) { await t.go(session(other)); await web(); await t.snap(name); if (t.wide) await shut(t); else await shutAny(t); }
  },
  /** Claude in your own Chrome: the button, your yes, the sites, a password, and the end. */
  async myChrome(t) {
    const id = ID.idle, at = `screen ${id}`, none = { type: "tabs", tabs: [], shown: 0 }, one = { id: "c1", name: "Mac, private", on: true }, two = { id: "c2", name: "Work computer", on: false };
    const about = (mine: object = {}, more = {}) => ({ type: "about", logins: false, remote: false, others: [], hidden: false, mine: { chromes: [one], ...mine }, ...more });
    const text = () => t.page.locator(".screen").innerText(), press = async (name: string) => { await t.click(`.screen button:text-is("${name}")`); await t.settle(300); }, asked = (what: object) => t.fx.log.filter((l) => l === `POST /api/sessions/${id}/chrome ${JSON.stringify(what)}`).length;
    const shows = async (...all: object[]) => { t.fx.send(at, ...all); await t.settle(300); };
    t.fx.on.set(`POST /api/sessions/${id}/chrome`, {}); await t.go(session(id)); if (t.phone) { await menu(t); await t.click(".tiles [data-kind=web]"); } else await t.click("#views [data-kind=web]");
    await shows({ type: "open", view: "v1" }, about({ chromes: [] }), none); await t.snap("none-connected"); t.check(await t.page.locator('.screen a[href="#/settings/security"]:text-is("Connect a Chrome")').count() === 1, "the way to connect one");
    await shows(about({ chromes: [two] })); await t.snap("asleep"); t.check((await text()).includes("Work computer: not connected now.") && !await t.page.locator('.guide.own button').count(), "one that is not there cannot be used");
    await shows(about({ chromes: [one, two] })); await t.snap("two"); t.check(await t.page.locator('button:text-is("Use my Chrome: Mac, private")').count() === 1, "with two, the name is on the button");
    await shows(about()); await t.snap("offer"); await press("Use my Chrome"); t.check(asked({ do: "use", chrome: "c1" }) === 1, "Hwee asks that Chrome");
    await shows(about({ asks: "Mac, private" })); await t.snap("say-yes"); t.check((await text()).includes("Say yes in Chrome: Mac, private") && !(await text()).includes("Send Claude to a website"), "it says where the yes is"); await press("Cancel"); t.check(asked({ do: "stop" }) === 1, "you can stop asking");
    await shows(about({ text: "You said no in Mac, private, or nobody answered." })); await t.snap("no"); t.check((await text()).includes("You said no in Mac, private"), "and why it ended");
    const has = { name: "Mac, private", on: true, password: false, sites: [] as string[] }; await shows(about({ has })); await t.snap("in-use"); t.check((await text()).includes("Claude uses Mac, private"), "no page is open yet");
    t.fx.on.set(`POST /api/sessions/${id}/message`, {}); await t.page.locator(".guide [name=what]").fill("shop.test, my last order"); await press("Ask Claude"); t.check(t.fx.log.some((l) => l.includes("/message") && l.includes("Use my own Chrome for this: shop.test, my last order.")), "Claude hears that it is your own Chrome");
    await shows(about({ has: { ...has, on: false } })); await t.snap("lost"); t.check((await text()).includes("Mac, private is not connected"), "the computer sleeps");

    const picture = await t.page.evaluate(() => { const c = document.createElement("canvas"); c.width = 1000; c.height = 640; const d = c.getContext("2d")!; d.fillStyle = "#f4f5f7"; d.fillRect(0, 0, 1000, 640); d.fillStyle = "#fff"; d.fillRect(60, 60, 880, 200); d.fillStyle = "#111"; d.font = "28px Inter, sans-serif"; d.fillText("Your last order: blue shoes", 100, 130); return c.toDataURL("image/jpeg", 0.7).split(",")[1]; });
    const page = { type: "tabs", tabs: [{ id: 1, url: "https://shop.test/orders", title: "Orders" }], shown: 1 }, frame = { type: "frame", data: picture, width: 1000, height: 640 }, more = async () => { await t.click('[aria-label="More for this page"]'); await t.settle(); };
    t.fx.get(id).browsing = true; await t.settle(5100); await shows(about({ has: { ...has, sites: ["shop.test", "mail.test"] } }, { logins: true }), page, frame); await t.snap("watching"); t.check((await text()).includes("Your own Chrome: Mac, private") && (await text()).includes("Claude can use shop.test and mail.test"), "whose browser it is, and what it may");
    await more(); const rows = await t.page.locator(".webmenu").innerText(); await t.snap("menu"); t.check(!/Close Claude|Clear logins|on a phone/.test(rows), `nothing here closes or changes your Chrome: ${rows}`); await t.key("Escape");
    await shows({ type: "control", control: "you" }); t.check(!t.fx.log.some((l) => l.includes('"t":"fit"')), "your page keeps its size"); await shows({ type: "control", control: "claude" });
    await shows(about({ has: { ...has, password: true, sites: ["shop.test"] } })); await t.snap("password"); t.check((await text()).includes("A password is in the page"), "Claude waits"); await shows(about({ has: { ...has, sites: ["shop.test", "a.test", "b.test", "c.test"] } })); t.check((await text()).includes("Claude can use 4 sites"), "many sites");
    // A new site. The window in Chrome asks the same.
    const ask = (n: number) => { t.fx.send(id, { type: "pending", pending: [{ ...data.question, requestId: `m${n}`, input: { questions: [{ question: "Allow news.test in Chrome", header: "Website", multiSelect: false, options: ["Done", "Skip this"].map((label) => ({ label, description: "" })) }] } }] }); return t.settle(300); }, answers = () => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${id}/answer`));
    t.fx.on.set(`POST /api/sessions/${id}/answer`, {}); t.fx.on.set(`POST /api/sessions/${id}/touch`, {}); await ask(1); await t.snap("new-site"); t.check((await text()).includes("Allow news.test?") && !await t.page.locator('.lead button:text-is("Take control")').count(), "there is nothing to take control of"); await t.click('.lead button:text-is("Skip this")'); await t.settle(300); t.check(answers()[0]?.includes('{"Allow news.test in Chrome":"Skip this"}'), "skipped");
    t.fx.send(id, { type: "pending", pending: [] }); await t.settle(300); await press("Stop"); t.check(asked({ do: "stop" }) === 2, "Stop is always there");
    await shows(about(), page, frame); await more(); await t.click('.webmenu button:has-text("Use my Chrome")'); await t.settle(300); t.check(asked({ do: "use", chrome: "c1" }) === 2, "also from the menu"); await shows(about({ asks: "Mac, private" })); await t.snap("say-yes-over-a-page");
    await t.click('.webbar [aria-label="Close"]'); await t.settle(300); await ask(2); await t.snap("new-site-card"); t.check(await t.page.locator("#foot .handoff h4").innerText() === "Allow news.test?" && !await t.page.locator('#foot button:text-is("Take control")').count(), "the card says it too"); await t.click('#foot .handoff button:text-is("Done")'); await t.settle(300); t.check(answers().length === 2 && answers()[1].includes('"Done"'), "answered");
  },
  async list(t) {
    t.fx.hold = /GET \/api\/sessions\?/;
    await t.go(); await t.snap("loading");
    t.fx.release(); await t.snap("list");
    await t.page.evaluate(() => { document.querySelector("#list")!.scrollTop = 9999; }); await t.snap("list-end");
    await t.click("#find"); await t.snap("search-open");
    await type(t, "#search", "the"); await t.snap("search-found");
    await type(t, "#search", " zzz"); await t.snap("search-nothing");
    await t.click(".all"); await t.snap("search-all");
    await t.page.locator("#dialog .found details summary").nth(1).click(); await t.snap("search-all-hit");
    await t.page.locator("#dialog input").fill("to"); await t.settle(500); await t.snap("search-all-short");
    t.fx.fail("GET /api/search", "Search broke", 500); await t.page.locator("#dialog input").fill("total"); await t.settle(500); await t.snap("search-all-error");
    await t.key("Escape"); await t.page.locator("#search").focus(); await t.key("Escape"); await t.snap("search-closed");
    t.fx.errors = ["Could not read one list"]; await t.settle(5100); await t.snap("list-error");
    t.fx.errors = []; t.fx.sessions = []; await t.settle(5100); await t.snap("list-empty");
    t.fx.fail("GET /api/sessions", "Down", 500); await t.settle(5100); await t.snap("no-connection");
  },
  async listMoves(t) {
    await t.go();
    const s = t.fx.get(ID.busy); s.status = "idle"; s.answeredAt = data.NOW + 60_000; s.line = "The report is ready.";
    await t.settle(5100); await t.snap("new-answer");
    if (!t.phone) { await t.page.locator(`${row(ID.idle)} a`).focus(); await t.snap("row-focused"); }
    t.fx.get(ID.idle).status = "needs-you"; await t.settle(5100); await t.snap("row-became-card");
    t.fx.sessions = t.fx.sessions.filter((x) => x.id !== ID.idle); await t.settle(5100); await t.snap("card-gone");
    await t.page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await t.settle(10_000); await t.snap("hidden-asks-nothing");
    await t.page.evaluate(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await t.snap("visible-again");
  },
  async cards(t) {
    await t.go(); await t.settle(800);
    t.fx.hold = /answer/; await t.page.locator(`${row(ID.bash)} button:text-is("Allow")`).click(); await t.snap("allow-waits");
    t.fx.get(ID.bash).status = "busy"; delete t.fx.get(ID.bash).ask; t.fx.release(); await t.snap("allowed");
    await t.page.locator(`${row(ID.plan)} button:text-is("Review")`).click(); await t.snap("moved-under-finger");
    await t.settle(800);
    await t.page.locator(`${row(ID.plan)} button:text-is("Review")`).click(); await t.snap("review");
    await t.page.locator("#dialog .ask > input").fill("Not now"); await t.page.locator('#dialog button:text-is("Deny")').click(); await t.snap("denied-next");
    t.fx.on.set(`GET /api/sessions/${ID.plan}/pending`, { pending: [] });
    await t.page.locator('#dialog button:has-text("Always allow")').click(); await t.snap("always");
    t.fx.on.set(`GET /api/sessions/${ID.question}/pending`, { pending: [data.question] });
    await t.page.locator(`${row(ID.question)} button:text-is("Answer")`).click(); await t.snap("question");
    await t.page.locator('#dialog button:text-is("Send answers")').click(); await t.snap("question-empty");
    await t.page.locator('#dialog label:has-text("Green")').click(); await t.page.locator('#dialog label:has-text("Home")').click(); await t.page.locator('#dialog label:has-text("Cart")').click(); await t.snap("question-filled");
    t.fx.on.set(`GET /api/sessions/${ID.question}/pending`, { pending: [] });
    await t.page.locator('#dialog button:text-is("Send answers")').click(); await t.snap("question-sent");
    t.fx.fail(`POST /api/sessions/${ID.halted}/continue`, "This session already goes on.");
    await t.page.locator(`${row(ID.halted)} button:text-is("Continue")`).click(); await t.snap("continue-fails");
    await t.page.locator(`${row(ID.halted)} button:text-is("Not now")`).click(); await t.snap("not-now");
    await t.settle(6000); await t.snap("toast-gone");
    t.fx.fail(`GET /api/sessions/${ID.plan}/pending`, "This session is not open in the dashboard."); // the session service still says this, and the page says Hwee
    await t.page.locator(`${row(ID.plan)} button:text-is("Review")`).click(); await t.snap("review-fails");
    if (t.phone) { await t.page.locator(row(ID.waits)).tap({ position: { x: 20, y: 12 } }); await t.snap("card-opens"); }
  },
  async rows(t) {
    await t.go();
    const act = async (id: string, what: string) => {
      if (t.phone) { await t.click(`${row(id)} .more`); await t.snap(`panel-${what}`); await t.click(`.choices button:has(b:has-text("${what}"))`); }
      else { await t.page.locator(row(id)).hover(); await t.click(`${row(id)} button[title="${what}"]`); }
    };
    await act(ID.busy, "Close"); await t.snap("close-ask");
    await t.click('#dialog button:text-is("Cancel")'); await t.snap("close-cancelled");
    await act(ID.background, "Stop"); await t.click('#dialog button:text-is("Stop session")'); await t.snap("stopped");
    t.fx.fail(`POST /api/sessions/${ID.busy}/close`, "It did not close."); await act(ID.busy, "Close"); await t.click('#dialog button:text-is("Close session")'); await t.snap("close-fails");
    // The panel of a row is for the phone, and it works on every screen.
    const panel = (id: string) => t.page.evaluate((s) => (document.querySelector(`${s} .more`) as HTMLElement).click(), row(id)).then(() => t.settle());
    await panel(ID.idle); await t.snap("row-panel");
    await t.click('.choices button:has(b:text-is("Pin to the top"))'); await t.snap("pinned");
    await t.settle(6000);
    t.fx.fail(`POST /api/sessions/${ID.pinned}/pin`, "Could not save."); await panel(ID.pinned); await t.click('.choices button:has(b:text-is("Unpin"))'); await t.snap("unpin-fails");
    await panel(ID.idle); await t.click('.choices button[role=switch]'); await t.snap("tell-on");
    await t.key("Escape"); await t.snap("tell-closed");
    await panel(ID.seen); await t.snap("row-panel-terminal"); await t.key("Escape");
    await unfold(t); await panel(ID.stopped); await t.snap("row-panel-stopped");
    await t.click('.choices button:has(b:text-is("Open"))'); await t.snap("opened");
  },
  async reply(t) {
    await t.go();
    const start = (id: string) => t.page.evaluate((s) => (document.querySelector(`${s} button[aria-label^=Reply]`) as HTMLElement).click(), row(id)).then(() => t.settle());
    await start(ID.idle); await t.snap("open");
    await t.page.keyboard.type("Thank you, "); await t.snap("typed");
    const node = await t.page.evaluateHandle(() => document.querySelector(".reply textarea"));
    t.fx.sessions.reverse(); t.fx.get(ID.busy).status = "idle"; t.fx.get(ID.idle).updatedAt = data.NOW - 9 * 3_600_000; await t.settle(5100);
    t.check(await t.page.evaluate((n) => n === document.querySelector(".reply textarea") && n === document.activeElement, node), "the reply box stays the same and keeps the focus while the list moves");
    await t.page.keyboard.type("go on"); await t.snap("typed-while-list-moved");
    t.fx.get(ID.idle).status = "needs-you"; await t.settle(5100);
    t.check(await t.page.evaluate((n) => n === document.activeElement, node), "the reply box keeps the focus when its row becomes a card"); await t.snap("under-cards");
    t.fx.fail(`POST /api/sessions/${ID.idle}/message`, "Claude Code did not start.");
    await t.click(".reply .send"); await t.snap("send-fails");
    t.fx.on.clear(); t.fx.hold = /message/; await t.click(".reply .send"); await t.snap("sending"); t.fx.release(); await t.snap("sent");
    await start(ID.background); await t.snap("background");
    await t.page.keyboard.type("Stop that"); await t.click(".reply .send"); await t.snap("background-ask");
    await t.click('#dialog button:text-is("Stop and reply")'); await t.snap("background-sent");
    await quiet(t); await unfold(t); await start(ID.stopped); await t.page.keyboard.type("A draft"); await t.click(".reply .mini:text-is('Cancel')"); await t.snap("cancelled");
    await start(ID.stopped); await t.snap("draft-kept"); await t.key("Escape"); await t.snap("escape");
    await start(ID.waits); await t.page.locator(".reply .saved button").first().click(); await t.snap("saved-prompt");
  },
  async keys(t) {
    if (t.phone) return;
    await t.go();
    await t.key("ArrowDown", "ArrowDown", "ArrowDown"); await t.snap("down");
    await t.key("ArrowUp"); await t.snap("up");
    for (let i = 0; i < 9; i++) await t.page.keyboard.press("ArrowDown"); await t.snap("far-down");
    await t.key("Control+x"); await t.snap("ctrl-x"); await t.key("Escape"); await t.snap("ctrl-x-closed");
    await t.key(" "); await t.snap("space"); await t.key("Escape");
    await t.key("ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", " "); await t.snap("space-on-card"); await t.key("Escape");
    await t.key("ArrowDown", "Enter"); await t.snap("enter-opens"); t.check(t.page.url().includes(ID.plan) || t.page.url().includes("/s/"), "Enter opens the chosen session");
    await t.page.locator(`${row(ID.idle)} a`).focus(); await t.key("ArrowDown"); await t.snap("arrows-beside-a-session");
    await t.key("Escape"); await t.snap("escape-home"); await t.key("Escape");
    await t.page.keyboard.type("text"); await t.key("ArrowUp", "ArrowDown"); await t.snap("typed-text-owns-the-keys");
  },
  async leftKey(t) {
    if (t.phone) return;
    const inside = () => t.page.url().includes("/s/"), left = async (goes: boolean, what: string) => { await t.key("ArrowLeft"); t.check(inside() !== goes, `Left ${goes ? "goes home" : "stays"}: ${what}`); };
    const at = (selector: string) => t.page.locator(selector).first().focus();
    await t.go(); await t.key("ArrowDown", "ArrowDown", "ArrowDown", "Enter"); t.check(inside(), "Enter opens a session"); const id = t.page.url().split("/").pop()!;
    await left(true, "just opened with Enter"); t.check(await t.page.locator(`${row(id)}.picked`).count(), "the session you left is the chosen one"); await t.snap("home");
    await t.key("ArrowLeft"); t.check(!inside(), "Left does nothing at home"); await t.key("Enter"); t.check(t.page.url().endsWith(id), "Enter opens it again");
    await t.go(session(ID.idle)); await at(box); await left(true, "empty message box");
    await t.go(session(ID.idle)); await at(box); await t.page.keyboard.type("Hi"); await left(false, "text in the box"); await t.key("ArrowLeft", "ArrowLeft"); await left(false, "text, cursor at its start");
    await t.page.locator(box).fill(""); await t.key("Control+ArrowLeft"); t.check(inside(), "Ctrl+Left stays"); await t.key("Shift+ArrowLeft"); t.check(inside(), "Shift+Left stays");
    await t.page.locator("#foot input[type=file]").setInputFiles([{ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") }]); await t.settle(); await at(box); await left(false, "a file in the box"); await t.click("#foot .photos button"); await at(box); await left(true, "you took the file out");
    await t.go(session(ID.idle)); await at('#foot select[aria-label="Permission mode"]'); await left(false, "a choice under the box"); await at("#side > .sep"); await left(false, "the line between two panels");
    await at("#topaction button"); await t.key("Enter"); await left(false, "a window is open"); await shut(t); await left(true, "after the window closed");
    await t.go(session(ID.bash)); t.fx.send(ID.bash, { type: "pending", pending: [data.question] }); await t.settle(); await at("#foot .ask input[type=radio]"); await left(false, "the options of a question"); await at("#foot .ask input:not([type=radio], [type=checkbox])"); await left(false, "your own answer");
    if (t.wide) { await t.go(session(ID.idle)); await t.click("#views [data-kind=diff]"); await at("#review > .sep"); await left(false, "the line of the side panel"); await at(box); await left(true, "a panel beside the conversation"); t.check(await t.page.locator("#review").isHidden(), "the panel is closed"); }
  },
  /** The nine keys for working without a mouse. */
  async shortcuts(t) {
    const at = (selector: string) => t.page.evaluate((s) => Boolean(document.activeElement?.matches(s)), selector), value = (s: string) => t.page.locator(s).inputValue(), sent = (what: string) => t.fx.log.filter((l) => l.includes(what)).length;
    if (t.phone) { await t.go(session(ID.idle)); return t.check(!(await at(box)), "a phone does not open its keyboard"); }
    const status = (s: string) => ({ type: "status", status: s, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null });
    // 1 and 2: Right opens, and you can type at once
    await t.go(); await t.key("End"); while (!(await t.page.locator(`${row(ID.idle)}.picked`).count())) await t.page.keyboard.press("ArrowDown");
    await t.key("ArrowRight"); t.check(t.page.url().endsWith(ID.idle), "Right opens the chosen session"); t.check(await at(box), "the cursor is in the message box"); await t.snap("opened");
    await t.page.keyboard.type("Hi"); t.check((await value(box)) === "Hi", "you type at once"); await t.page.locator(box).fill("");
    // 3: by place in the list
    const ids = await t.page.locator("#list [data-id]").evaluateAll((n) => n.map((x) => (x as HTMLElement).dataset.id!));
    for (const n of [1, 7]) { await t.key(`Alt+Digit${n}`); t.check(t.page.url().endsWith(ids[n - 1]), `Alt+${n} opens session ${n}`); }
    await t.go(); await t.key("Alt+Digit2"); t.check(t.page.url().endsWith(ids[1]), "Alt+2 from home");
    // 4: a request in a session
    t.fx.snapshot[ID.bash] = { pending: [data.bash, data.edit] };
    const answers = () => sent("/answer"); await t.go(session(ID.bash)); await t.page.locator(box).waitFor(); t.check(await at(box), "the cursor is in the box while a request waits");
    let was = answers(); await t.go(session(ID.idle)); await t.page.goto(t.page.url().replace(ID.idle, ID.bash)); await t.page.locator("#foot .ask").first().waitFor(); await t.page.keyboard.press("Control+Enter"); await t.settle(); t.check(answers() === was, "nothing in the first 0.7 seconds");
    await t.settle(800); await t.page.locator(box).fill("Wait"); await t.key("Control+Backspace"); t.check(answers() === was, "with text the keys stay with the box"); await t.page.locator(box).fill("");
    await t.key("Control+Enter"); t.check(answers() === was + 1 && sent('"requestId":"p1","decision":"allow"') === 1, "Ctrl+Enter allows the first request once");
    t.fx.send(ID.bash, { type: "pending", pending: [data.edit] }); await t.page.keyboard.press("Control+Enter"); await t.settle(); t.check(sent(`"requestId":"p2"`) === 0, "a second press does not allow the next request"); t.check(answers() === was + 1, "a second press sends no second answer");
    await t.settle(800); await t.key("Control+Backspace"); t.check(sent('"requestId":"p2","decision":"deny"') === 1, "Ctrl+Backspace denies");
    const long = { ...data.bash, requestId: "p9", input: { command: Array.from({ length: 60 }, (_, i) => `echo ${i}`).join("\n") } };
    t.fx.send(ID.bash, { type: "pending", pending: [long] }); await t.settle(800); was = answers(); await t.key("Control+Enter"); t.check(answers() === was, "a long request first shows its next part"); await t.snap("long-request");
    let presses = 1; while (answers() === was && presses < 30) { await t.key("Control+Enter"); presses++; } t.check(answers() === was + 1 && presses > 3, "and is allowed at its end");
    t.fx.send(ID.bash, { type: "pending", pending: [data.question] }); await t.settle(800); await t.key("Control+Enter"); t.check(await at("#foot .ask input[type=radio]"), "a question without an answer: the cursor goes to it");
    await t.key("ArrowDown", "Control+Enter"); t.check(await at("#foot .ask input[type=checkbox]"), "then to the next question"); await t.key("Space", "Control+Enter"); t.check(sent('"answers":{"Which colour?":"Green","Which pages?":"Home"}') === 1, "the answers are sent");
    t.fx.send(ID.bash, { type: "pending", pending: [data.bash] }); await t.settle(); await t.page.locator(box).focus(); await t.key("Shift+Tab"); t.check(!(await at(box)) && !sent("/mode"), "Shift+Tab goes to a request that waits");
    // The mouse still works while the cursor is in the box: nothing moves between press and release.
    t.fx.send(ID.bash, { type: "pending", pending: [data.edit] }); await t.settle(); await t.page.locator(box).focus(); await t.settle(); was = answers(); await t.click('#foot .ask button:text-is("Allow once")'); t.check(answers() === was + 1, "a click on Allow with the cursor in the box");
    t.fx.send(ID.bash, { type: "pending", pending: [data.question] }); await t.settle(); await t.page.locator(box).focus(); await t.settle(); await t.click('#foot .ask label:has-text("Green")'); t.check(await t.page.locator("#foot .ask input[value=Green]").isChecked(), "a click on an option with the cursor in the box");
    // 4: on the start screen
    const pick = async (id: string) => { await t.go(); await t.settle(800); for (let n = 0; n < 30 && !(await t.page.locator(`${row(id)}.picked`).count()); n++) await t.page.keyboard.press(n < 15 ? "ArrowUp" : "ArrowDown"); };
    await pick(ID.bash); was = answers(); await t.key("Control+Enter"); if (answers() === was) await t.key("Control+Enter"); t.check(answers() === was + 1, "Ctrl+Enter allows from the list");
    // The keys that send a message, pressed twice, must not answer the chosen request.
    await pick(ID.bash); await t.key("ArrowDown", "ArrowUp"); was = answers(); await t.page.keyboard.type("A new task"); let tasks = sent("POST /api/sessions "); await t.key("Control+Enter"); t.check(sent("POST /api/sessions ") === tasks + 1 && (await value(home)) === "", "the task is sent"); await t.key("Control+Enter"); t.check(answers() === was, "a second press after a new task allows nothing");
    await t.page.locator(`${row(ID.idle)} button[aria-label^="Reply"]`).click(); await t.settle(); await t.page.keyboard.type("Go on"); await t.page.evaluate(() => 0); await t.key("Control+Enter"); t.check(!(await t.page.locator(".reply").count()), "the reply is sent"); await t.key("Control+Enter"); t.check(answers() === was, "nor after a reply");
    t.fx.on.set(`GET /api/sessions/${ID.question}/pending`, { pending: [data.question] }); await pick(ID.question); was = answers(); await t.key("Control+Enter"); if (!(await t.page.locator("#dialog[open]").count())) await t.key("Control+Enter");
    t.check(answers() === was && (await t.page.locator("#dialog[open] .ask").count()), "a request that is not shown whole opens first"); await t.settle(800); await t.key("Control+Backspace"); t.check(answers() === was + 1, "and the key answers it there"); await t.key("Escape");
    // 5: stop
    await t.go(session(ID.idle)); t.fx.send(ID.idle, status("busy")); await t.settle(); await t.page.locator(box).fill("copy me"); await t.page.locator(box).selectText(); await t.key("Control+c"); t.check(!sent("/interrupt"), "with text chosen, Ctrl+C copies");
    await t.page.locator(box).fill(""); await t.key("Control+c"); t.check(sent("/interrupt") === 1, "Ctrl+C stops Claude"); t.fx.send(ID.idle, status("idle")); await t.settle(); await t.key("Control+c"); t.check(sent("/interrupt") === 1, "nothing to stop, nothing sent");
    // 6: permission mode
    await t.key("Shift+Tab"); t.check(sent('/mode {"mode":"acceptEdits"}') === 1 && (await at(box)), "Shift+Tab takes the next mode and the cursor stays"); await t.snap("next-mode");
    // 7: earlier prompts
    await t.key("ArrowUp"); t.check((await value(box)) === "Make the total right.", "Up gives the newest prompt"); await t.key("ArrowUp"); t.check((await value(box)) === "Look at these files", "Up again gives an older one"); await t.key("ArrowDown", "ArrowDown"); t.check((await value(box)) === "", "Down goes back to empty");
    await t.key("ArrowUp"); await t.page.keyboard.type("!"); await t.key("ArrowUp"); t.check((await value(box)) === "Make the total right.!", "changed text stays"); await t.page.locator(box).fill("");
    // 8: scroll
    const top = () => t.page.locator("#log").evaluate((n) => n.scrollTop); await t.page.setViewportSize({ width: t.size.width, height: 420 }); await t.settle(); await t.page.locator("#log").evaluate((n) => { n.scrollTop = n.scrollHeight; });
    const end = await top(); await t.key("PageUp"); const up = await top(); t.check(end > 0 && up < end && (await at(box)), "Page Up scrolls and the cursor stays"); await t.key("PageDown"); t.check((await top()) > up, "Page Down scrolls back"); await t.page.setViewportSize({ width: t.size.width, height: t.size.height });
    // 9: all keys
    await t.page.keyboard.type("a?"); t.check((await value(box)) === "a?" && !(await t.page.locator("#dialog[open]").count()), "? after text is a letter"); await t.page.locator(box).fill("");
    await t.key("?"); t.check(await t.page.locator("#dialog[open] h3:text-is('Keys')").count(), "? shows all keys"); t.check((await value(box)) === "", "and writes nothing"); await t.snap("all-keys"); await t.key("Escape"); t.check(await at(box), "back in the box");
    // Cmd+K has what was missing
    await t.key("Control+k"); await t.page.keyboard.type("change perm"); await t.key("Enter"); t.check(await at('#foot select[aria-label="Permission mode"]'), "Cmd+K goes to the mode"); await t.page.locator('#foot select[aria-label="Permission mode"]').selectOption("plan"); await t.settle(); t.check(await at(box), "then back in the box");
    t.fx.send(ID.idle, status("busy")); await t.settle(); await t.key("Control+k"); await t.page.keyboard.type("stop what"); await t.key("Enter"); t.check(sent("/interrupt") === 2, "Cmd+K stops Claude");
  },
  async shortcutsMac(t) {
    if (t.phone) return;
    await t.page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
    const sent = (what: string) => t.fx.log.filter((l) => l.includes(what)).length; t.fx.snapshot[ID.bash] = { pending: [data.bash] };
    await t.go(session(ID.bash)); await t.settle(800); await t.key("Control+Enter"); t.check(!sent("/answer"), "Ctrl+Enter is not the key on a Mac");
    await t.key("Meta+Enter"); t.check(sent('"decision":"allow"') === 1, "Cmd+Enter allows"); t.fx.send(ID.bash, { type: "pending", pending: [data.edit] }); await t.settle(800); await t.key("Meta+Backspace"); t.check(sent('"requestId":"p2","decision":"deny"') === 1, "Cmd+Backspace denies");
    await t.page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "\u00a1", code: "Digit1", altKey: true, bubbles: true, cancelable: true }))); await t.settle();
    t.check(t.page.url().endsWith((await t.page.locator("#list [data-id]").first().getAttribute("data-id"))!), "Option+1 opens the first session, also when the Mac types another sign");
    await t.key("?"); t.check((await t.page.locator("#dialog kbd").allTextContents()).includes("⌘Enter"), "the list shows the names of a Mac"); await t.snap("keys");
  },
  async compose(t) {
    await t.go(); await t.page.locator(home).focus(); await t.snap("focus");
    t.fx.hold = /catalog/; await t.page.keyboard.type("/"); await t.snap("commands-loading"); t.fx.release(); await t.snap("commands");
    await t.page.keyboard.type("co"); await t.snap("commands-filtered"); await t.key("ArrowDown"); await t.snap("commands-second"); await t.key("Enter"); await t.snap("command-chosen");
    await t.page.locator(home).fill("/zzz"); await t.snap("commands-none"); await t.key("Escape");
    await t.page.locator(home).fill(""); await t.page.keyboard.type("Look at @"); await t.settle(200); await t.snap("files");
    await t.key("Tab"); await t.settle(200); await t.snap("folder-chosen"); await t.key("ArrowDown", "Enter"); await t.settle(200); await t.snap("file-chosen");
    await t.page.keyboard.type("@a f"); await t.settle(200); await t.page.locator(home).fill(""); await t.page.keyboard.type("@a"); await t.settle(200); await t.key("ArrowDown", "Enter"); await t.settle(200); await t.snap("file-with-space");
    t.fx.fail("GET /api/files", "No such folder", 400); await t.page.keyboard.type(" @q"); await t.settle(200); await t.snap("files-error"); await t.key("Escape"); await t.snap("menu-closed");
    await t.page.locator(home).fill("! ls -la"); await t.snap("shell");
    await t.page.locator(home).fill("One\nTwo\nThree\nFour"); await t.snap("four-lines");
    const input = t.page.locator("#compose input[type=file]");
    t.fx.hold = /POST \/api\/files/; await input.setInputFiles([{ name: "photo.png", mimeType: "image/png", buffer: data.PNG }, { name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("pdf") }]); await t.settle(200); await t.snap("attaching");
    await t.click('#compose [type=submit]'); await t.snap("still-loading"); t.fx.release(); await t.snap("attached");
    await input.setInputFiles([{ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) }]); await t.snap("empty-file");
    await t.click('#compose .photos button >> nth=0'); await t.snap("photo-removed");
    await input.setInputFiles(Array.from({ length: 6 }, (_, i) => ({ name: `p${i}.png`, mimeType: "image/png", buffer: data.PNG }))); await t.settle(300);
    t.check(await t.page.locator("#compose .photos img").count() === 5, "five photos at most");
    await t.page.locator('#compose select[aria-label="Model"]').selectOption("opus"); await t.page.locator('#compose select[aria-label="Permission mode"]').selectOption("plan"); await t.page.locator('#compose select[aria-label="Effort level"]').selectOption("high"); await t.settle(6000); await t.snap("choices");
    if (!t.phone) { await t.click(".alone"); await t.snap("own-worktree"); } else { await t.page.locator('#compose select[aria-label="Folder"]').selectOption("wt"); await t.snap("own-worktree"); }
    t.fx.fail("POST /api/sessions", "At most 20 sessions.", 409); await t.click('#compose [type=submit]'); await t.snap("start-fails");
    t.fx.on.clear(); t.fx.hold = /POST \/api\/sessions/; await t.click('#compose [type=submit]'); await t.snap("starting"); t.fx.release(); await t.snap("started");
    const start = t.fx.log.findLast((l) => l.startsWith("POST /api/sessions "))!;
    t.check(start.includes('"worktree":true') && start.includes('"model":"opus"') && start.includes('"effort":"high"') && start.includes('"mode":"plan"'), "the choices are sent");
  },
  async folder(t) {
    await t.go(); await t.page.locator(home).focus();
    const pick = (v: string) => t.page.locator('#compose select[aria-label="Folder"]').selectOption(v).then(() => t.settle());
    const input = t.page.locator("#dialog input"), use = t.page.locator('#dialog button:text-is("Use this folder")'), type = (v: string) => input.fill(v).then(() => t.settle(200));
    const says = async () => (await t.page.locator("#folder-is").textContent())!, chosen = () => t.page.locator('#compose select[aria-label="Folder"]').inputValue();
    await pick("~/dev/tools"); await t.snap("other-folder"); await pick("+"); await t.snap("another-folder");
    // A part of a name, a name that is not there, and a folder of another place.
    await type("~/dev/ne"); await t.snap("part-of-a-name"); t.check(await use.isDisabled(), "a part of a name is not a folder");
    await type("~/dev/nothing"); await t.snap("no-such-folder"); t.check(await use.isDisabled() && (await says()).includes("no folder"), "says that it is not there"); await t.key("Enter"); t.check(await input.isVisible(), "Enter does not take it");
    // The keys: down and Enter open a folder, Tab completes a name, and with nothing to complete it goes on.
    await type("~/dev/ne"); await t.key("Enter"); t.check(await input.inputValue() === "~/dev/new/", "Enter opens the first one"); await t.key("ArrowDown"); await t.snap("way-up"); await t.key("Enter"); t.check(await input.inputValue() === "~/dev/", "goes up");
    await input.fill("~/dev/new-"); await t.key("Tab"); await t.settle(200); t.check(await input.inputValue() === "~/dev/new-page/", "Tab completes at once"); await t.key("Tab"); t.check(!(await input.evaluate((n) => n === document.activeElement)), "Tab goes to the buttons");
    await t.click('#folders button:has-text("docs")'); await t.snap("walked-in"); t.check(await input.inputValue() === "~/dev/new-page/docs/", "a click opens a folder");
    t.fx.fail("GET /api/folders", "The server is away.", 500); await type("~/dev/s"); await t.snap("list-fails"); await t.key("Enter"); t.check(await input.isVisible(), "not chosen without an answer"); t.fx.on.clear();
    await input.fill("~/dev/new/"); await t.click('#dialog button:text-is("Use this folder")'); await t.snap("new-folder"); t.check(await chosen() === "~/dev/new", "chosen before the list came");
    await pick("+"); await t.click('#dialog button:text-is("Cancel")'); await t.snap("folder-cancelled"); t.check(await chosen() === "~/dev/new", "cancel keeps the folder");
    await t.go(session(ID.idle)); await t.page.locator(box).focus(); await t.settle(300); await t.click("#foot .saved .edit"); await t.snap("prompts-panel");
    await t.page.locator("#dialog textarea").fill("Check the page on a phone"); await t.click('#dialog button:text-is("Save")'); await t.snap("prompt-saved");
    await t.click('#dialog li button >> nth=1'); await t.snap("prompt-removed");
    t.fx.fail("POST /api/prompts/add", "You have 30 saved prompts. Remove one first."); await t.page.locator("#dialog textarea").fill("One more"); await t.click('#dialog button:text-is("Save")'); await t.snap("prompt-fails");
    await shut(t); await t.page.locator(box).focus(); await t.settle(300); await t.click("#foot .saved button >> nth=1"); await t.snap("prompt-used");
    await t.go();
    if (t.phone) { await t.page.locator(home).fill(""); await t.page.locator("#list").tap({ position: { x: 4, y: 4 } }); await t.page.evaluate(() => (document.activeElement as HTMLElement).blur()); await t.settle(300); await t.snap("box-closed"); await t.page.locator(home).tap(); await t.settle(300); await t.snap("box-open"); }
  },
  async profile(t) {
    await t.go(); await type(t, home, "A draft for the first profile");
    await t.page.locator("#profile").selectOption("private"); await t.snap("other-profile");
    await t.page.locator(home).focus(); await t.snap("no-saved-prompts");
    await t.page.locator("#profile").selectOption("acme"); await t.snap("back");
    await t.go(session(ID.other, "private")); t.fx.send(ID.other, { type: "status", status: "idle", mode: "default", model: "default", effort: "", title: "Work on the other profile", cwd: "/home/me/dev/other", halted: null }); await t.snap("a-link-changes-the-profile");
    await t.page.locator("#profile").selectOption("acme", { force: true }).catch(() => {}); await t.snap("switch-in-a-session");
    await t.page.evaluate(() => { location.hash = "#/"; }); await t.snap("home");
  },
  async session(t) {
    t.fx.hold = /never/; await t.go(session(ID.idle)); await t.snap("open");
    await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); await t.snap("top");
    for (const s of await t.page.locator("#log details.steps > summary").all()) await s.click(); await t.settle(); await t.snap("steps-open");
    for (const s of await t.page.locator("#log details.tool > summary").all()) if (await s.isVisible()) await s.click(); await t.settle(); await t.snap("tools-open");
    const send = async (...e: object[]) => { t.fx.send(ID.idle, ...e); await t.settle(); };
    const status = (s: string, more = {}) => ({ type: "status", status: s, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null, ...more });
    await send({ type: "item", item: { kind: "text", text: "Not at the end, so the page stays." } }); await t.snap("no-jump");
    await t.page.evaluate(() => { const l = document.querySelector("#log")!; l.scrollTop = l.scrollHeight; });
    await send(status("busy"), { type: "item", item: { kind: "user", text: "Next one", uuid: "u9", queued: true } }); await t.snap("queued");
    await send({ type: "delivered", uuid: "u9" }, { type: "delta", text: "Here is **the" }); await t.snap("partial");
    await send({ type: "delta", text: "** answer\n\n```js\nlet a" }, { type: "delta", text: " = 1;\n```\n\n- one\n- two" }); await t.snap("partial-more");
    await send({ type: "item", item: { kind: "text", text: "Here is **the** answer.", uuid: "a9" } }); await t.snap("answer");
    await send({ type: "item", item: { kind: "tool", id: "n1", name: "Bash", summary: "sleep 5", detail: "sleep 5" } }); await t.snap("tool-runs");
    await send({ type: "item", item: { kind: "tool", id: "n2", name: "Write", summary: "/home/me/dev/shop/docs/new.md", detail: "text" } }, { type: "item", item: { kind: "result", id: "n1", text: "ok", error: true } }); await t.snap("tool-joins");
    await send({ type: "item", item: { kind: "shell", id: "sh9", command: "make", output: "", running: true } }); await t.snap("shell-runs");
    await send({ type: "shell", id: "sh9", output: "done", failed: false }, { type: "work", work: data.work }, { type: "todos", todos: data.todos }, { type: "meter", meter: data.meter }); await t.snap("strip-and-meter");
    await send({ type: "item", item: { kind: "tool", id: "n3", name: "TaskCreate", summary: "#1", detail: "" } }, status("idle", { title: "A new name", model: "opus", mode: "plan", effort: "high" })); await t.snap("idle-again");
    t.check((await t.page.locator(".top b").textContent()) === "A new name", "the title follows");
    await send({ type: "meter", meter: { ...data.meter, fiveHour: { used: 88.2, resets: "2026-12-23T12:00:00Z" } } }); await t.snap("usage-warning");
    await send({ type: "meter", meter: { ...data.meter, context: null, cost: null, fiveHour: null, sevenDay: null } }); await t.snap("no-numbers");
    t.fx.drop(); await t.settle(); await t.snap("connection-lost"); await t.settle(2100); await t.snap("connected-again");
    await send({ type: "moved", id: ID.prs }); await t.snap("moved");
  },
  async message(t) {
    await t.go(session(ID.idle)); await t.page.locator(box).focus(); await t.settle(300); await t.snap("focus");
    await t.page.keyboard.type("Hello"); await t.snap("typed");
    t.fx.hold = /message/; await t.click("#act [type=submit]"); await t.snap("sending"); t.fx.release(); await t.snap("sent");
    await t.page.locator(box).fill("! ls"); await t.snap("shell"); await t.page.locator(box).fill("Again\nwith\nlines"); await t.snap("lines");
    t.fx.fail(`POST /api/sessions/${ID.idle}/message`, "Message too long.", 413); await t.click("#act [type=submit]"); await t.snap("send-fails");
    const status = (s: string) => ({ type: "status", status: s, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null });
    t.fx.send(ID.idle, status("busy")); await t.snap("busy-queue-and-stop");
    await t.click("#act .stop"); t.check(t.fx.log.some((l) => l.includes("/interrupt")), "Stop is sent"); await t.snap("stop-sent");
    t.fx.on.clear();
    await t.page.locator("#foot input[type=file]").setInputFiles([{ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") }]); await t.snap("file");
    await t.page.locator(box).fill(""); await t.click("#act [type=submit]"); await t.snap("file-sent");
    if (t.phone) await t.page.locator(box).focus(); await t.settle(300);
    const select = (label: string, v: string) => t.page.locator(`#foot select[aria-label="${label}"]`).selectOption(v).then(() => t.settle());
    t.fx.hold = /(model|mode|effort)$|\/(model|mode|effort) /; await select("Model", "opus"); await t.snap("model-waits"); t.fx.release(); await t.snap("model-set");
    await select("Permission mode", "auto"); await select("Effort level", "max"); await t.snap("mode-and-effort");
    t.fx.fail(`POST /api/sessions/${ID.idle}/model`, "Claude Code refused this model."); await select("Model", "sonnet"); await t.snap("model-fails");
    await t.page.locator(box).focus(); await t.click("#foot .saved button >> nth=0"); await t.snap("saved-prompt");
    await t.page.locator(box).fill("/re"); await t.settle(); await t.snap("command-menu"); if (!t.phone) { await t.key("Enter"); await t.snap("command-chosen"); }
    await t.go(session(ID.idle)); await t.snap("draft-kept");
  },
  /** One tap on a card answers a question. */
  async options(t) {
    const card = row(ID.question), at = (name: string) => t.page.locator(`${card} .options button:has(b:text-is("${name}"))`), press = async (name: string) => { if (t.phone) await at(name).tap(); else await at(name).click(); };
    const answers = () => t.fx.log.filter((l) => l.includes(`/${ID.question}/answer`)), list = async () => { await t.settle(5100); }, s = t.fx.get(ID.question);
    const options = [{ label: "Blue", description: "As the button is now, so nobody has to learn a new colour" }, { label: "Green", description: "" }];
    s.ask = { ...s.ask!, options };
    await t.go(); await press("Green"); await t.settle(); t.check(!answers().length, "nothing in the first 0.7 seconds");
    await t.settle(800); await t.snap("options"); t.check((await at("Blue").boundingBox())!.height >= (t.phone ? 44 : 32), "a finger hits it");
    if (!t.phone) {
      for (let n = 0; n < 30 && !(await t.page.locator(`${card}.picked`).count()); n++) await t.page.keyboard.press(n < 15 ? "ArrowUp" : "ArrowDown");
      t.fx.on.set(`GET /api/sessions/${ID.question}/pending`, { pending: [data.question] });
      for (const key of ["Control+Enter", "Control+Backspace"]) { await t.settle(800); await t.key(key); if (!(await t.page.locator("#dialog[open]").count())) await t.key(key); t.check(!answers().length && (await t.page.locator("#dialog[open] .ask").count()) === 1, `${key} opens the question and chooses nothing`); await t.key("Escape"); }
    }
    await t.click(`${card} button:text-is("Other answer")`); t.check(await t.page.locator("#dialog[open] .ask").count(), "your own answer is behind the button"); await t.page.keyboard.press("Escape"); await t.settle(800);
    // The next question of this session comes with the answer: the second tap of a quick finger is not for it.
    t.fx.hold = /answer/; await press("Green"); await t.snap("waits"); t.check(await at("Blue").isDisabled(), "no second answer while it waits");
    s.ask = { ...s.ask!, requestId: "r4", text: "And which one for the links?" }; t.fx.release(); await t.settle();
    t.check(answers().length === 1 && answers()[0].includes(`{"requestId":"r3","decision":"allow","answers":{"Which colour do you want for the main button?":"Green"}}`), `one tap answers: ${answers()}`);
    t.check(t.page.url().endsWith("#/"), "and you stay on the list");
    await press("Green"); await t.settle(); t.check(answers().length === 1, "a quick second tap does not answer the next question"); await t.snap("next-question");
    await t.settle(800); t.fx.fail(`POST /api/sessions/${ID.question}/answer`, "This request was already answered."); await press("Blue"); await t.settle(); await t.snap("too-late"); t.check(answers().length === 2 && answers()[1].includes('"requestId":"r4"') && !(await at("Blue").isDisabled()), "an answer that comes too late says so");
    s.browsing = true; await list(); t.check(!(await at("Blue").count()) && (await t.page.locator(`${card} button:text-is("Answer")`).count()) === 1, "with a browser open you look first");
    delete s.browsing; await list(); await t.go(session(ID.idle)); if (!t.phone) { t.check(!(await at("Blue").isVisible()), "beside a session the card stays small"); await t.snap("beside-a-session"); }
  },
  async asks(t) {
    t.fx.snapshot[ID.bash] = { pending: [data.bash], partial: "I need", work: data.work.slice(0, 1) };
    await t.go(session(ID.bash)); await t.snap("bash");
    t.fx.send(ID.bash, { type: "pending", pending: [data.bash, data.edit, data.tool] }); await t.snap("three");
    t.fx.hold = /answer/; await t.page.locator('.ask button:text-is("Allow once")').first().click(); await t.snap("allowing"); t.fx.release(); await t.settle();
    t.fx.send(ID.bash, { type: "pending", pending: [data.question] }); await t.snap("question");
    await t.page.locator('.ask label:has-text("Blue")').click(); await t.page.locator('.ask input[name=other1]').fill("All of them"); await t.page.locator('.ask button:text-is("Send answers")').click(); await t.settle();
    t.check(t.fx.log.some((l) => l.includes('"answers":{"Which colour?":"Blue","Which pages?":"All of them"}')), "answers are sent"); await t.snap("answered");
    await t.page.locator('.ask button:text-is("Skip")').click(); await t.settle();
    t.fx.send(ID.bash, { type: "pending", pending: [] }); await t.snap("none");
    t.fx.snapshot[ID.halted] = { halted: { unsent: ["First message", "Second message"] } };
    await t.go(session(ID.halted)); await t.snap("halted"); await t.click('#foot .ask button:text-is("Continue")');
    t.fx.send(ID.halted, { type: "status", status: "busy", mode: "default", model: "default", effort: "", title: "Cut off by a restart", cwd: "/home/me/dev/shop", halted: null }); await t.snap("goes-on");
  },
  /** Why a session cannot go on: the card, the row in the list, and what you can do. */
  async stopped(t) {
    const HOUR = 3_600_000, card = "#foot .stopped", says = () => t.page.locator(card).innerText(), five = { why: "fiveHour", resets: data.NOW + 4 * HOUR, text: "You are out." }, put = (stop: object | null, status = "idle") => t.fx.send(ID.idle, { type: "status", status, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null, stop });
    Object.assign(t.fx.get(ID.idle), { stop: five }); Object.assign(t.fx.get(ID.stopped), { stop: { why: "week", resets: data.NOW + 50 * HOUR, text: "" } }); await t.go("#/"); await unfold(t); await t.snap("list");
    t.check((t.phone ? /Limit until/ : /Stopped: 5-hour limit, resets/).test(await t.page.locator(row(ID.idle)).innerText()) && (t.phone ? /Limit until/ : /Stopped: weekly limit, resets/).test(await t.page.locator(row(ID.stopped)).innerText()), "the list says why");
    await t.go(session(ID.idle)); await t.snap("five-hour"); t.check(/The 5-hour limit is used up[\s\S]*It resets at/.test(await says()), `the card: ${await says()}`);
    put({ ...five, waits: true }, "busy"); await t.snap("waits"); t.check((await says()).includes("tries again by itself"), "it waits by itself");
    put({ why: "model", model: "Fable", resets: data.NOW + 4 * HOUR, text: "" }); await t.snap("model"); t.check(await t.page.locator(`${card} button:text-is("Choose another model")`).isVisible(), "another model comes first");
    put({ why: "plan", resets: null, text: "Your organization has turned off Claude Code for your seat." }); await t.snap("plan"); await t.click(`${card} button:text-is("Try again")`); await t.settle(); t.check(t.fx.log.some((l) => l.includes(`/${ID.idle}/message`) && l.includes("Go on from where you stopped.")), "Try again sends a message");
    put({ why: "login", resets: null, text: "Please log in again." }); await t.settle(200); await t.snap("login"); t.check((await says()).includes("claude auth login"), "the way to log in");
    put({ why: "limit", resets: null, text: "" }); await t.settle(); t.check((await says()).includes("The reset time is not known."), "no made-up time");
    put({ ...five, resets: data.NOW - 1 }); await t.snap("reset"); t.check(/The limit has reset[\s\S]*Go on/.test(await says()), "after the reset");
    put(five, "busy"); await t.settle(); t.check(!(await t.page.locator(card).count()), "it goes while Claude works"); put(null); await t.settle(); t.check(!(await t.page.locator(card).count()), "and after a good answer");
    await t.go(session(ID.stopped)); await t.snap("saved"); t.check((await says()).includes("The weekly limit is used up"), "also for a session that is closed");
  },
  /** A session goes on in another profile: the window, the cards of both sessions, and the way back. */
  async carry(t) {
    let cut = true; // one answer gets lost on the way
    const five = { why: "fiveHour", resets: data.NOW + 4 * 3_600_000, text: "" }, api = `GET /api/sessions/${ID.idle}/targets`, offer = '#foot .stopped button:text-is("Continue in another profile")', go = "#dialog form.carry button[type=submit]", there = data.others()[0].id, at = data.NOW + 20_000;
    const text = () => t.page.locator("#dialog").innerText(), foot = () => t.page.locator("#foot").innerText(), ways = { from: { profile: "acme", id: ID.idle }, to: { profile: "private", id: there } }, note = (state: string, more: object = {}) => ({ ...ways, kind: "whole", state, at, why: "", photos: 0, text: "", ...more });
    const move = (id: string, m: object) => { t.fx.moves[id] = m as never; t.fx.send(id, { type: "move", move: m }); };
    Object.assign(t.fx.get(ID.idle), { stop: five }); t.fx.on.set(api, data.targets()); t.fx.on.set(`GET /api/sessions/${ID.idle}/brief`, { text: "You take over work that another Claude Code session began.\n\n## The work\n- Title: Copy the settings page" });
    await t.go(session(ID.idle)); await t.snap("offer"); t.check((await t.page.locator(offer).getAttribute("class"))!.includes("primary"), "it is the first choice at a limit");
    await t.page.locator(box).fill("Now the last page"); t.fx.hold = /targets/; await t.click(offer); await t.snap("loading"); t.fx.release(); await t.settle(); await t.snap("one-target");
    t.check(await t.page.locator("#dialog input[name=to]").isChecked() && /5-hour 12%, Weekly 40%[\s\S]*152,000 tokens again[\s\S]*plugins of Private come on top[\s\S]*cannot be undone/.test(await text()), `the only one is chosen: ${await text()}`); t.check(await t.page.locator('#dialog textarea[aria-label="First message"]').inputValue() === "Now the last page", "what you were writing goes along");
    await t.click('#dialog label:has-text("A short brief")'); await t.settle(); await t.click("#dialog summary"); await t.snap("brief"); await t.page.locator('#dialog textarea[aria-label="Brief"]').fill("My own brief"); await t.click('#dialog label:has-text("The whole conversation")');
    t.fx.fail(`POST /api/sessions/${ID.idle}/move`, "Private is not logged in yet."); await t.click(go); await t.snap("refused"); t.check(await t.page.locator(go).isVisible(), "the window stays with your text"); t.fx.on.delete(`POST /api/sessions/${ID.idle}/move`); await quiet(t);
    // Its answer is the new session, and the page goes there.
    t.fx.moves[there] = { came: note("starting") } as never; await t.click(go); await t.settle(300); const sent = t.fx.log.findLast((l) => l.startsWith(`POST /api/sessions/${ID.idle}/move`))!; t.check(sent.includes('"to":"private","kind":"whole","text":"Now the last page"') && !sent.includes('"brief"'), `sends your choice: ${sent}`);
    t.check(t.page.url().endsWith(`#/s/private/${there}`), "opens the new one"); await t.snap("arrives"); t.check((await foot()).includes("Starts here, from Acme") && !(await t.page.locator(box).count()), `no message before the first answer: ${await foot()}`);
    move(there, { came: note("done") }); await t.settle(200); t.check(await t.page.locator(box).isVisible() && await t.page.locator(box).inputValue() === "", "then you can write"); await menu(t); await t.snap("menu-new"); t.check((await text()).includes("Continued from Acme"), "the way to the first one"); await t.key("Escape");
    // The first session, while the new one starts, and after its answer.
    t.fx.moves[ID.idle] = { went: note("starting") } as never; await t.go(session(ID.idle)); await t.snap("leaves"); t.check((await foot()).includes("closes when Claude answers there") && !(await t.page.locator(offer).count()) && await t.page.locator(box).count() === 0, `locked: ${await foot()}`);
    await t.click('#foot .moving button:text-is("Cancel")'); await t.settle(); t.check(t.fx.log.some((l) => l.startsWith(`POST /api/sessions/${ID.idle}/cancelmove`)), "cancel is sent");
    move(ID.idle, { went: note("failed", { why: "refused", stop: { why: "plan", resets: null, text: "Your organization has turned off Claude Code for your seat." }, text: "Now the last page" }) }); await t.settle(200); await t.snap("failed"); t.check(/did not continue in Private[\s\S]*turned off Claude Code[\s\S]*Now the last page/.test(await foot()), `it says why: ${await foot()}`);
    t.fx.on.set(`POST /api/sessions/${ID.idle}/dropmove`, (body: any) => { if (body.id !== there) return { id: there, text: "Now the last page", photos: [] }; if (cut) { cut = false; throw Object.assign(new Error("Gone on the way"), { status: 502 }); } move(ID.idle, {}); return {}; }); for (let n = 0; n < 2; n++) { await t.click('#foot button:text-is("Put my message back")'); await t.settle(200); } t.check(await t.page.locator(box).inputValue() === "Now the last page", "your message is in the box again"); await t.page.locator(box).fill("");
    move(ID.idle, { went: note("failed", { cancelled: true, text: "Go on from where you stopped." }) }); await t.settle(200); t.check(/was cancelled[\s\S]*OK/.test(await foot()), "nothing to put back"); 
    Object.assign(t.fx.get(ID.idle), { stop: undefined, control: "resume", status: "stopped" }); move(ID.idle, { went: note("done") }); await t.page.reload(); await t.settle(500); await t.snap("continued"); t.check((await foot()).includes("Continued in Private"), "the first one says where it goes on");
    await t.page.locator(box).fill("One more thing"); await t.click("#foot [type=submit]"); await t.snap("asks-first"); t.check((await text()).includes("Both sessions could change the same files"), "a message in the old one asks first"); await t.click('#dialog button:text-is("Continue here")'); await t.settle(); t.check(t.fx.log.some((l) => l.startsWith(`POST /api/sessions/${ID.idle}/message`)), "and then goes out");
    t.fx.moves[ID.pinned] = { went: { ...note("failed"), from: { profile: "acme", id: ID.pinned } } } as never; t.fx.moves[ID.prs] = { went: note("starting") } as never; await t.go("#/"); await t.page.reload(); await t.settle(500); await unfold(t); await t.snap("list");
    t.check((t.phone ? /In Private/ : /Continued in Private/).test(await t.page.locator(row(ID.idle)).innerText()) && (t.phone ? /To Private/ : /Starts in Private now/).test(await t.page.locator(row(ID.prs)).innerText()) && (t.phone ? /Did not move/ : /Did not continue in Private/).test(await t.page.locator(row(ID.pinned)).innerText()), "the rows say it");
  },
  /** One limit stopped more than one session: some of them go on in another profile, one after the other. */
  async several(t) {
    const five = { why: "fiveHour", resets: data.NOW + 4 * 3_600_000, text: "" }, text = () => t.page.locator("#dialog").innerText(), go = t.page.locator("#dialog form.carry button[type=submit]"), at = (id: string, over: object = {}, whole = 60_000) => { const one = data.targets(over); return { id, ...one, tokens: { whole, brief: 1_100 } }; };
    for (const id of [ID.idle, ID.pinned, ID.stopped]) Object.assign(t.fx.get(id), { stop: five }); Object.assign(t.fx.get(ID.prs), { stop: { why: "week", resets: null, text: "" } });
    t.fx.on.set("GET /api/moves", { group: null }); t.fx.on.set("GET /api/moves/look", { sessions: [at(ID.idle), at(ID.pinned, {}, 90_000), at(ID.stopped, { block: "folder", why: "The folder ~/dev/acme belongs to Acme." })] });
    await t.go(session(ID.idle)); await t.snap("card"); t.check((await t.page.locator("#foot").innerText()).includes("3 sessions stopped by this limit"), "the card counts them"); await t.click('#foot button:text-is("Continue several…")'); await t.settle(200); await t.snap("choose");
    t.check(t.fx.log.some((l) => l.includes(`/api/moves/look?profile=acme&ids=`) && !l.includes(ID.prs)), "asks only about this limit"); t.check(await t.page.locator("#dialog input[type=checkbox]:checked").count() === 0 && await go.isDisabled(), "nothing is chosen at first"); t.check(await t.page.locator("#dialog input[type=checkbox]:disabled").count() === 1 && (await text()).includes("belongs to Acme"), "one that cannot go says why");
    await t.click('#dialog label:has-text("Copy the settings page")'); await t.click('#dialog label:has-text("Pinned: release notes")'); await t.snap("chosen"); t.check((await text()).includes("About 150,000 tokens together") && (await text()).includes("come on top of these numbers") && (await go.innerText()) === "Continue 2 sessions", `the sum: ${await text()}`);
    const row = (id: string, title: string, state: string, more: object = {}) => ({ id, title, state, why: "", ...more }), group = (on: boolean, ...rows: object[]) => ({ to: "private", kind: "whole", on, stop: false, rows }), A = "Copy the settings page", B = "Pinned: release notes";
    const first = { group: group(true, row(ID.idle, A, "starts"), row(ID.pinned, B, "waits")) }; t.fx.on.set("POST /api/moves", first); t.fx.on.set("GET /api/moves", first); await go.click(); await t.settle(200); await t.snap("going"); t.check(t.fx.log.some((l) => l.startsWith("POST /api/moves ") && l.includes(`"ids":["${ID.idle}","${ID.pinned}"]`) && l.includes('"to":"private"')), "sends your choice"); t.check((await text()).includes("Waits for its turn"), "each one says how it is");
    await t.click('#dialog button:text-is("Stop after this one")'); t.check(t.fx.log.some((l) => l.startsWith("POST /api/moves/stop")), "it can stop");
    t.fx.on.set("GET /api/moves", { group: group(false, row(ID.idle, A, "failed", { why: "Your organization has turned off Claude Code for your seat." }), row(ID.pinned, B, "skipped", { why: "Not tried, because Private refused the one before." })) }); await t.settle(1300); await t.snap("refused"); t.check((await text()).includes("0 of 2 continued") && (await text()).includes("Not tried"), "why the rest did not go");
    await t.click('#dialog .actions button:text-is("Close")'); t.fx.on.set("GET /api/moves", { group: group(true, row(ID.idle, A, "done", { to: data.others()[0].id }), row(ID.pinned, B, "starts")) }); await t.click('#foot button:text-is("Continue several…")'); await t.settle(200); await t.snap("again"); t.check((await text()).includes("1 of 2 continued"), "the window finds the group that is on its way");
  },
  /** What keeps a session out of another profile, and what is only a warning. */
  async carryblocks(t) {
    // From a row of the list: the session is not on the screen, so what stops and what goes along come from the server.
    t.fx.on.set(`GET /api/sessions/${ID.idle}/targets`, { ...data.targets(), open: { work: ["npm run dev"], unread: 2, model: "opus" } }); await t.go("#/"); await unfold(t); await t.page.evaluate((s) => (document.querySelector(`${s} .more`) as HTMLElement).click(), row(ID.idle)); await t.settle(); await t.click('.choices button:has(b:text-is("Continue in another profile"))'); await t.settle(300); await t.snap("from-list");
    { const says = await t.page.locator("#dialog").innerText(); t.check(says.includes('"npm run dev" still runs, and it stops.') && says.includes("2 messages that Claude has not read yet go along"), `a row knows what stops: ${says}`); } await t.key("Escape"); await t.settle(300);
    const api = `GET /api/sessions/${ID.idle}/targets`, blocked = (block: string, why: string, more: object = {}) => data.targets({ block, why, known: false, windows: [], model: "", models: [], ...more }), text = () => t.page.locator("#dialog").innerText(), ask = async (answer: object) => { t.fx.on.set(api, answer); await menu(t, "Continue in another profile"); await t.settle(200); }, shut = async () => { await t.key("Escape"); await t.settle(300); }, go = t.page.locator("#dialog form.carry button[type=submit]");
    await t.go(session(ID.idle));
    await ask(blocked("off", "Not turned on")); await t.snap("off"); t.check(!(await go.count()) && await t.page.locator('#dialog a[href="#/settings/profiles"]').isVisible(), "a direction that is off shows the way to turn it on"); await shut();
    await ask(blocked("limit", "The weekly limit is used up, until Mon 08:00.", { known: true, windows: [{ name: "Weekly", used: 100, resets: null }] })); await t.snap("limit"); t.check(!(await go.count()), "an account without room cannot be chosen"); await shut();
    await ask(data.targets({ paid: true, warn: "The weekly limit is used up. This uses paid extra usage." })); await t.snap("paid"); t.check(!(await t.page.locator("#dialog input[name=to]").isChecked()) && await go.isDisabled(), "what costs money is never chosen by itself"); await t.click("#dialog .target label"); t.check(await go.isEnabled(), "but you can"); await shut();
    const other = data.targets({ model: "" }); other.tokens.whole = 240_000; await ask(other); await t.snap("other-model"); t.check((await text()).includes("Another model can refuse it"), "a long conversation and another model"); await t.click('#dialog button[type=submit]'); await t.settle(); t.check(!t.fx.log.some((l) => l.includes("/move ")), "a model is needed"); await t.page.locator('#dialog select[aria-label="Model"]').selectOption("sonnet"); await t.click("#dialog button[type=submit]"); await t.settle(300); t.check(t.fx.log.some((l) => l.includes("/move ") && l.includes('"model":"sonnet"')), "your model is sent");
    await t.go(session(ID.idle)); await ask(blocked("link", "It saves the sessions of this project in another profile, by a link.", { link: "/home/me/.claude-acme/projects/-home-me-dev-shop" })); await t.snap("link"); await t.click('#dialog button:text-is("Separate the folders…")'); await t.snap("separate");
    t.fx.on.set("POST /api/profiles/separate", { from: "/home/me/.claude-acme/projects/-home-me-dev-shop", back: "rm '/home/me/.claude/projects/-home-me-dev-shop/memory' && rmdir '/home/me/.claude/projects/-home-me-dev-shop' && ln -s '/home/me/.claude-acme/projects/-home-me-dev-shop' '/home/me/.claude/projects/-home-me-dev-shop'" }); t.fx.on.set(api, data.targets()); await t.click('#dialog button:text-is("Separate")'); await t.settle(300); await t.snap("separated");
    t.check(await go.isEnabled() && (await text()).includes("To go back"), `now it can go there, and the way back is shown: ${await text()}`); await shut();
    t.fx.fail(api, "This session has saved nothing yet. Try again in a few seconds."); await menu(t, "Continue in another profile"); await t.settle(200); await t.snap("fails"); await shut();
    t.fx.carries = false; await t.page.reload(); await t.settle(300); await menu(t); t.check(!(await text()).includes("Continue in another profile"), "not there with an older session service"); await shut();
    t.fx.carries = true; t.fx.profiles = t.fx.profiles.slice(0, 1); await t.page.reload(); await t.settle(300); await menu(t); t.check(!(await text()).includes("Continue in another profile"), "nor with one profile");
  },
  async locked(t) {
    await t.go(session(ID.background)); await t.snap("background");
    await t.click('#foot button:text-is("Take over")'); await t.snap("take-over-ask");
    t.fx.fail(`POST /api/sessions/${ID.background}/takeover`, "The session did not stop within 10 seconds.", 504); await t.click('#dialog button:text-is("Take over")'); await t.snap("take-over-fails");
    await menu(t); await t.snap("menu"); await t.click('.choices button:has(b:text-is("Stop session"))'); await t.snap("stop-ask"); await t.click('#dialog button:text-is("Cancel")');
    await t.go(session(ID.seen)); await t.snap("terminal"); await menu(t); await t.snap("terminal-menu"); await t.key("Escape");
    await t.go(session(ID.stopped)); await t.snap("stopped"); await t.page.locator(box).focus(); await t.settle(300); await t.page.locator('#foot select[aria-label="Permission mode"]').selectOption("acceptEdits"); await t.snap("stopped-mode");
    t.fx.get(ID.stopped).control = "full"; t.fx.get(ID.stopped).status = "busy"; t.fx.send(ID.stopped, { type: "closed" }); await t.settle(); await t.snap("opened-by-a-message");
    t.check(await t.page.locator('#foot select[aria-label="Model"]').count() === 1, "an open session has the model choice");
  },
  async holder(t) {
    const button = async (id: string, what: string) => { if (t.phone) { await t.click(`${row(id)} .more`); await t.click(`.choices button:has(b:text-is("${what === "Close" ? "Close it there" : what}"))`); } else { await t.page.locator(row(id)).hover(); await t.click(`${row(id)} button[title="${what}"]`); } };
    const sent = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${what}`)), stays = "The program did not close within 10 seconds. Nothing was opened here.";
    await t.go(); if (!t.phone) await t.page.locator(row(ID.seen)).hover(); await t.snap("list");
    await t.click(`${row(ID.terminal)} button:text-is("Take over")`); await t.snap("from-a-card"); await t.click('#dialog button:text-is("Cancel")');
    await button(ID.seen, "Close"); await t.snap("close-ask"); await t.click('#dialog button:text-is("Cancel")');
    t.check(!sent(ID.seen).length && !sent(ID.terminal).length, "nothing is closed before you say yes");
    t.fx.fail(`POST /api/sessions/${ID.seen}/takeover`, stays, 504); await button(ID.seen, "Take over"); await t.snap("take-over-ask");
    await t.click('#dialog button:text-is("Take over")'); await t.snap("take-over-fails"); t.check(!t.page.url().includes(ID.seen), "a program that stays open opens nothing here");
    t.fx.on.set(`POST /api/sessions/${ID.seen}/takeover`, () => { const s = t.fx.get(ID.seen); s.control = "full"; delete s.held; return s; });
    await button(ID.seen, "Take over"); await t.click('#dialog button:text-is("Take over")'); await t.settle(400); await t.snap("taken-over");
    t.check(t.page.url().includes(ID.seen) && sent(ID.seen).at(-1)!.includes('"pid":4002'), "it opens here, and the program from the dialog was closed");
    t.fx.on.set(`POST /api/sessions/${ID.terminal}/end`, () => { const s = t.fx.get(ID.terminal); s.control = "resume"; s.status = "stopped"; delete s.held; setTimeout(() => t.fx.send(ID.terminal, { type: "closed" }), 50); return {}; });
    await t.go(session(ID.terminal)); await t.snap("locked"); await t.click('#foot button:text-is("Close it there")'); await t.snap("end-ask");
    await t.click('#dialog button:text-is("Close it there")'); await t.settle(400); await t.snap("ended"); t.check(sent(ID.terminal).length === 1 && sent(ID.terminal)[0].includes('/end') && sent(ID.terminal)[0].includes('"pid":4001'), "only the terminal from the dialog was closed");
    const both = t.fx.get(ID.idle); both.also = { pid: 4003, app: "Claude Desktop", terminal: false }; t.fx.on.set(`POST /api/sessions/${ID.idle}/end`, () => { delete both.also; return {}; });
    await t.go(session(ID.idle)); await t.settle(5100); await t.snap("open-twice"); await t.click('#foot .also button'); await t.snap("open-twice-ask");
    await t.click('#dialog button:text-is("Close it there")'); await t.settle(400); await t.snap("open-once"); t.check(await t.page.locator("#foot .also").count() === 0 && await t.page.locator(box).count() === 1, "the warning goes, and the session stays open here");
  },
  async menus(t) {
    t.fx.snapshot[ID.prs] = { work: data.work, todos: data.todos, meter: data.meter, model: "opus" };
    await t.go(session(ID.prs)); await menu(t); await t.snap("menu");
    await t.click('.choices button:has(b:text-is("Tasks"))'); await t.snap("tasks");
    t.fx.send(ID.prs, { type: "work", work: data.work.slice(1) }, { type: "todos", todos: data.todos.map((x) => ({ ...x, status: "completed" })) }); await t.snap("tasks-live");
    t.fx.fail(`POST /api/sessions/${ID.prs}/stopwork`, "It already ended."); await t.click('#dialog .work button'); await t.snap("stopwork-fails");
    t.fx.send(ID.prs, { type: "work", work: [] }, { type: "todos", todos: [] }); await t.snap("no-tasks"); await shut(t);
    t.fx.hold = /context/; await menu(t, "Context"); await t.snap("context-loading"); t.fx.release(); await t.snap("context");
    await t.click('#dialog button:text-is("Clear")'); await t.snap("clear-ask"); await t.click('#dialog button:text-is("Clear")'); await t.snap("cleared");
    await menu(t, "Context"); await t.click('#dialog button:text-is("Compact")'); await t.snap("compacted");
    await menu(t, "MCP servers"); await t.snap("mcp"); t.fx.on.set(`GET /api/sessions/${ID.prs}/mcp`, { servers: [] }); await t.click('#dialog button:text-is("Check again")'); await t.snap("mcp-none"); await shut(t);
    await menu(t, "Search this conversation"); await t.page.keyboard.type("total"); await t.settle(300); await t.snap("search"); await t.page.locator("#dialog .found details summary").nth(1).click(); await t.snap("search-hit"); await shut(t);
    await menu(t, "Earlier prompts"); await t.snap("prompts"); await t.page.locator("#dialog input").fill("files"); await t.snap("prompts-filter"); await t.click("#dialog .choices button"); await t.snap("prompt-used");
    await menu(t, "Copy conversation"); await t.snap("copy"); await t.click("#dialog .choices button >> nth=1"); await t.snap("copied"); await t.go(session(ID.prs));
    await menu(t, "Rename"); await t.snap("rename"); await t.page.locator("#dialog input").fill("New name"); await t.click('#dialog button:text-is("Save name")'); await t.snap("renamed"); t.check(t.fx.log.some((l) => l.includes('/rename {"title":"New name"}')), "the name is sent");
    await menu(t, "Pin to the top"); await t.snap("pinned"); await menu(t); await t.click(".choices [role=switch]"); await t.snap("tell"); await shut(t);
    await menu(t, "Close session"); await t.settle(300); t.check(t.fx.log.some((l) => l.includes("/closeidle")) && await t.page.locator("#dialog[open]").count() === 0, "nothing runs any more, so it closes without a question"); await t.snap("closed");
  },
  async changes(t) {
    t.fx.hold = /changes/; await t.go(session(ID.idle)); await open(t, "diff"); await t.snap("loading"); t.fx.release(); await t.snap("files");
    await t.click('.tree button:has(span:text-is("total.ts"))'); await t.snap("file");
    await t.page.locator(".viewtick").click(); await t.snap("viewed-next");
    t.fx.fail("POST /api/viewed", "Could not save."); await t.page.locator(".viewtick").click(); await t.settle(); await t.snap("viewed-fails"); t.fx.on.clear();
    if (t.phone) { await t.click(".file .all"); await t.snap("all-files"); }
    await t.page.locator('.tree summary').first().click(); await t.snap("folder-closed"); await t.page.locator('.tree summary').first().click(); await t.settle();
    await t.click('.tree button:has(span:text-is("logo.png"))'); await t.snap("binary"); if (t.phone) await t.click(".file .all");
    await t.click('.tree button:has(span:text-is("private.txt"))'); await t.snap("hidden-text"); if (t.phone) await t.click(".file .all");
    await t.click('.tree button:has(span:text-is("notes.md"))'); await t.snap("markdown-file");
    await t.page.locator(".file button.next").click(); await t.snap("next"); if (t.phone) await t.click(".file .all");
    if (!t.phone) { await t.page.locator('.tree button[aria-current]').focus(); await t.key("ArrowDown"); await t.snap("tree-keys"); await t.click(".treeshow"); await t.snap("tree-hidden"); await t.click(".treeshow"); }
    await t.click('.tab >> nth=1'); await t.snap("not-committed");
    await t.page.locator('.dochead select').selectOption({ index: 1 }); await t.settle(); await t.snap("second-folder"); await t.page.locator('.dochead select').selectOption({ index: 0 }); await t.settle();
    await t.click('.dochead button:has-text("Reload")'); await t.snap("reload");
    await t.click('.tree button:has(span:text-is("notes.md"))'); await t.click('.filetools button'); await t.snap("preview"); await t.click('.dochead button:has-text("Back")'); await t.snap("back-to-changes");
    t.fx.on.set(`GET /api/sessions/${ID.idle}/changes`, { folders: [] }); await t.click('.dochead button:has-text("Reload")'); await t.snap("no-git"); await shut(t); await t.snap("closed");
    t.fx.fail(`GET /api/sessions/${ID.idle}/changes`, "git broke", 500); await open(t, "diff"); await t.snap("error");
  },
  async usage(t) {
    const pick = (name: string) => t.page.locator(`.setbody label:has(span:text-is("${name}"))`).click();
    await t.go(); t.fx.hold = /usage|room/; await t.go("#/settings/usage"); await t.snap("counting"); t.fx.release(); await t.snap("sessions");
    const plans = t.page.locator(".plans"); t.check(/Acme[\s\S]*5-hour[\s\S]*100%[\s\S]*resets[\s\S]*Weekly[\s\S]*84%[\s\S]*Weekly Fable[\s\S]*Private[\s\S]*Not known/.test(await plans.innerText()), `the limits of each profile: ${await plans.innerText()}`);
    await plans.locator("button").click(); await t.settle(200); t.check(t.fx.log.some((l) => l.includes("/api/profiles/room?fresh")), "asks again"); t.fx.fail("GET /api/profiles/room", "Hwee does not answer.", 500); await plans.locator("button").click(); await t.settle(200); await t.snap("limits-fail"); t.check((await plans.innerText()).includes("Acme"), "the last numbers stay"); t.fx.on.clear(); await t.page.evaluate(() => { for (const x of document.querySelectorAll(".setbody, .settings")) x.scrollTop = 9999; }); await t.snap("end");
    t.fx.on.set("GET /api/usage", { ...data.uses, sessions: [], more: 0 }); await pick("Today"); await t.settle(200); await t.snap("nothing"); t.fx.on.clear();
    t.fx.fail("GET /api/usage", "The disk broke", 500); await pick("Private"); await t.settle(200); await t.snap("fails"); t.fx.on.clear();
    await pick("30 days"); await t.settle(200); const asked = t.fx.log.filter((l) => l.includes("/api/usage")).at(-1)!, days = (data.NOW - Number(/from=(\d+)/.exec(asked)![1])) / 86_400_000; t.check(asked.includes("profile=private") && days > 29 && days <= 30.05, `it asks for 30 days of Private: ${asked}`);
    await pick("Acme"); await t.settle(200); await t.click(".tokens li a"); await t.settle(300); t.check(t.page.url().endsWith(`#/s/acme/${ID.idle}`), "a row opens its session"); await t.snap("opened");
  },
  /** Comments on changed lines, sent as one message. */
  async comments(t) {
    const file = (name: string) => t.click(`.tree button:has(span:text-is("${name}"))`), line = (n: number) => t.page.locator(".lines > div > button").nth(n).click(), field = t.page.locator(".remark textarea"), says = () => t.fx.log.filter((l) => l.includes("/message")), all = () => t.page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("remarks:")).map(([, v]) => v).join(""));
    await t.go(session(ID.idle)); await open(t, "diff"); await file("total.ts"); await t.snap("hint");
    await line(2); await t.settle(200); t.check(await field.evaluate((x) => x === document.activeElement), "the box has the cursor"); t.check(await t.page.locator(".remark").evaluate((r) => r.scrollWidth <= r.clientWidth && new Set([...r.querySelectorAll(".btn")].map((b) => b.getBoundingClientRect().top)).size === 1), "the buttons fit in the box, on one line"); await t.snap("box");
    await t.page.keyboard.type("Why 3? The old value was right."); await t.key("Escape"); await t.settle(200); t.check(await field.count() === 1 && await field.inputValue() !== "", "Escape keeps what you wrote"); await t.snap("written");
    t.check(await t.page.locator(".lines").isVisible(), "Escape does not close Changes");
    await t.key("Control+Enter"); await t.settle(200); await t.snap("added"); t.check(await t.page.locator(".remark button, .remarkbar button").evaluateAll((all) => all.every((b) => b.scrollWidth <= b.clientWidth)), "each button is as wide as its text");
    await line(1); await t.page.keyboard.type("Keep this line."); await t.click('.remark button:text-is("Add comment")'); await t.snap("two");
    await line(3); await t.page.keyboard.type("Not finished"); t.check((await all()).includes("Not finished"), "an open box is saved");
    await t.page.reload(); await t.settle(800); if (!await t.page.locator(".lines").isVisible()) { if (!await t.page.locator("#review[data-kind=diff]").isVisible()) await open(t, "diff"); await file("total.ts"); }
    t.check(await field.inputValue() === "Not finished", "the open box is there after a reload"); await t.snap("after-reload");
    await field.fill(""); await t.click('.remark button:text-is("Cancel")'); t.check(await t.page.locator(".remark").count() === 2, "Cancel takes an empty box away");
    await t.page.locator('.remark button:has-text("Edit")').first().click(); await t.page.keyboard.press("End"); await t.page.keyboard.type(" Please."); await t.snap("edit"); await t.click('.remark button:text-is("Save")');
    t.fx.on.set("GET /api/diff", { text: data.diff.replace("b = 3", "b = 9"), cut: false }); if (t.phone) await t.click(".file .all"); await t.click('.dochead button:has-text("Reload")'); await t.settle(300); if (t.phone) await file("total.ts"); await t.snap("line-gone");
    t.check((await t.page.locator(".remark small").first().textContent())!.includes("not in these lines now"), "a comment stays when its line is gone"); t.fx.on.delete("GET /api/diff");
    // Another list with other lines: the comment is there, and "Your comments" leads back to the list you wrote it in.
    t.fx.on.set("GET /api/diff", (_: unknown, u: URL) => ({ text: u.searchParams.get("scope") === "open" ? "@@ -1 +1 @@\n-x\n+y" : data.diff, cut: false })); if (t.phone) await t.click(".file .all"); await t.click('.tab:has-text("Not committed")'); await file("total.ts"); await t.settle(300); await t.snap("other-list");
    t.check(await t.page.locator(".remark small").count() === 2, "both comments say that their line is not here"); await t.click(".remarkbar button"); await t.click(".remarked > button"); await t.settle(300); t.check(await t.page.locator(".lines .remark").count() === 2, "the way back leads to the right list");
    await t.click(".remarkbar button"); await t.snap("your-comments");
    await t.click(".remarked > button"); await t.settle(300); t.check(await t.page.locator(".lines").isVisible(), "a comment leads to its lines"); await t.snap("to-the-line"); await t.click(".remarkbar button");
    await t.page.locator('.remark button:has-text("Edit")').first().click(); await t.snap("edit-in-list"); await t.click('.remark button:text-is("Cancel")');
    await t.page.locator(".remarknote textarea").fill("Then run the tests.");
    t.fx.fail(`POST /api/sessions/${ID.idle}/message`, "No connection", 500); await t.click(".panel .actions .primary"); await t.settle(200); t.check(await t.page.locator(".remarked").count() === 2, "nothing is lost when it does not send"); await t.snap("send-fails"); t.fx.on.clear();
    const before = says().length; await t.click(".panel .actions .primary"); await t.settle(400); await t.snap("sent");
    const got = says().slice(before); t.check(got.length === 1 && ["1. `src/total.ts` removed line 2\\n> const b = 2;\\nKeep this line. Please.", "2. `src/total.ts` line 2\\n", "> const", "Please.", "Then run the tests."].every((x) => got[0]!.includes(x)), `one message has it all: ${got.join(" | ")}`);
    t.check(!(await all()).includes("Keep this line"), "the comments are gone after sending");
    await quiet(t); if (!await t.page.locator(".tree").isVisible() && !await t.page.locator(".lines").isVisible()) await open(t, "diff"); if (!await t.page.locator(".lines").isVisible() || t.phone) await file("total.ts");
    await line(0); await t.page.keyboard.type("Only this."); await t.click('.remark button:text-is("Send now")'); await t.settle(300); await t.snap("sent-one");
    t.check(says().at(-1)!.includes("Only this.") && !says().at(-1)!.includes("My comments"), "one comment goes alone"); t.check(await t.page.locator(".remark").count() === 0, "its box is closed");
  },
  /** You come back to a session: the page opens at the first thing that you have not read. */
  async comeback(t) {
    const long = (n: number, at: number, more = 14): Item => ({ kind: "text", uuid: `c${n}`, at, text: `## Answer ${n}\n\n${Array.from({ length: more }, (_, i) => `Part ${i + 1}. ${"The checkout asks the payment service first. ".repeat(4)}`).join("\n\n")}` });
    const you = (text: string, at: number): Item => ({ kind: "user", text, uuid: text, at }), T = data.NOW - 600_000, old: Item[] = [you("Question 1", T - 90_000), long(1, T)];
    const end = () => t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight < 3; }), marks = () => t.page.locator(".since").count();
    const top = () => t.page.evaluate(() => Math.round(document.querySelector(".since")!.getBoundingClientRect().top - document.querySelector("#log")!.getBoundingClientRect().top));
    const away = async (then: () => void) => { for (const hidden of [true, false]) { await t.page.evaluate((h) => { Object.defineProperty(document, "hidden", { value: h, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, hidden); if (hidden) then(); await t.settle(300); } };
    await t.page.addInitScript(([id, at]) => { if (!localStorage.getItem("seen")) { localStorage.setItem("seen:since", "1"); localStorage.setItem("seen", JSON.stringify({ [id]: at })); } }, [ID.idle, T] as const);
    t.fx.get(ID.idle).answeredAt = T;
    t.fx.snapshot[ID.idle] = { items: old }; await t.go(session(ID.idle)); t.check(await end() && (await marks()) === 0, "nothing new: the page opens at the end");
    // You left, and the page was closed.
    t.fx.snapshot[ID.idle] = { items: [...old, you("Question 2", T + 1000), long(2, T + 60_000)] }; t.fx.get(ID.idle).answeredAt = T + 60_000; await t.go("#/"); await t.go(session(ID.idle));
    t.check((await marks()) === 1 && Math.abs((await top()) - 12) <= 2, `the first new part is at the top, not at ${await top()}`); t.check(await t.page.locator(".since + .md", { hasText: "Answer 2" }).count() === 1, "the mark is right above it"); await t.snap("new");
    await t.go("#/"); await t.go(session(ID.idle)); t.check(await end() && (await marks()) === 0, "read once, it is not new any more");
    // You look at another app, and the session stays open.
    const more = [...old, you("Question 2", T + 1000), long(2, T + 60_000), you("Question 3", T + 70_000), long(3, T + 120_000)];
    await away(() => { t.fx.snapshot[ID.idle] = { items: more }; t.fx.send(ID.idle, ...more.slice(-2).map((item) => ({ type: "item", item }))); });
    t.check((await marks()) === 1 && Math.abs((await top()) - 12) <= 2 && await t.page.locator(".since + .md", { hasText: "Answer 3" }).count() === 1, "the same after another app"); await t.snap("other-app");
    // A short answer fits, so you see the end as before.
    await t.page.evaluate(() => { const l = document.querySelector("#log")!; l.scrollTop = l.scrollHeight; }); await away(() => { t.fx.snapshot[ID.idle] = { items: [...more, long(4, T + 180_000, 1)] }; }); t.check(await end() && (await marks()) === 1, "a short answer: the end is on the screen"); await t.snap("short");
    t.fx.send(ID.idle, { type: "item", item: you("Thanks", T + 200_000) }); await t.settle(); t.check((await marks()) === 0, "your next message takes the mark away");
  },
  /** A message that Claude has not read: change it or take it back. */
  async takeback(t) {
    const waits = (uuid: string, text: string): Item => ({ kind: "user", text, uuid, queued: true }), address = `POST /api/sessions/${ID.idle}/takeback`, value = () => t.page.locator(box).inputValue(), press = (name: string) => t.page.locator(`.waiting button:text-is("${name}")`).first().click();
    const file = '@"/home/me/.local/share/hwee/files/0a1b2c3d/log.txt"', thumb = `data:image/png;base64,${data.PNG.toString("base64")}`;
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "Start", uuid: "u0" }, waits("u1", `Also test the empty kart\n${file}`), waits("u2", "And the full one")] };
    t.fx.on.set(address, (b: any) => { t.fx.send(ID.idle, { type: "takenback", uuid: b.uuid }); return { photos: b.uuid === "u1" ? [{ data: "/9j/AAAA", thumb }] : [] }; });
    await t.go(session(ID.idle)); await t.snap("queued"); t.check(await t.page.locator(".waiting").count() === 2, "only a message that waits has the buttons");
    await type(t, box, "Written since then"); await press("Edit"); await t.settle(); await t.snap("edit");
    t.check(await value() === "Also test the empty kart\n\nWritten since then", `the text is back, and nothing is lost: ${await value()}`); t.check(await t.page.locator("#foot .photos button").count() === 2, "its file and its photo are back too"); t.check(await t.page.locator(".user").count() === 2, "it left the conversation");
    await t.page.locator(box).fill("Also test the empty cart"); await t.click('#act [type="submit"]'); const out = t.fx.log.findLast((l) => /\/message /.test(l))!; t.check(out.includes("empty cart") && out.includes("0a1b2c3d/log.txt") && out.includes("/9j/AAAA"), "sent again with both");
    await press("Cancel"); await t.settle(); t.check(await t.page.locator(".waiting").count() === 0 && await value() === "", "taken back, and the box stays empty");
    t.fx.fail(address, "Too late: Claude has read this message already."); t.fx.send(ID.idle, { type: "item", item: waits("u3", "One more") }); await t.settle(); await press("Edit"); await t.settle(); await t.snap("late"); t.check(await value() === "" && await t.page.locator(".user").count() === 2, "too late: the message stays where it is"); t.check((await t.page.locator("#toast").textContent())!.includes("Too late"), "and the page says why");
  },
  /** Stop gives back what waits, and "Send now" lets Claude read it next. */
  async stopback(t) {
    const waits = (uuid: string, text: string): Item => ({ kind: "user", text, uuid, queued: true }), address = `POST /api/sessions/${ID.idle}/interrupt`, value = () => t.page.locator(box).inputValue(), says = async () => (await t.page.locator("#toast").textContent())!, now = t.page.locator(".waiting button:has-text('now')");
    const status = (s: string) => ({ type: "status", status: s, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null }), thumb = `data:image/png;base64,${data.PNG.toString("base64")}`, file = '@"/home/me/.local/share/hwee/files/0a1b2c3d/log.txt"', stops = () => t.fx.log.filter((l) => l.includes("/interrupt"));
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "Start", uuid: "u0" }, waits("u1", `First\n${file}`)] };
    await t.go(session(ID.idle)); t.fx.send(ID.idle, status("busy")); await t.settle(); t.check(await now.textContent() === "Send now", "one message waits"); await t.snap("one");
    t.fx.send(ID.idle, { type: "item", item: waits("u2", "Second") }); await t.settle(); t.check(await now.count() === 1 && await now.textContent() === "Send all now" && await t.page.locator(".user:last-child .waiting button").count() === 3, "they go together, so one button, on the last one"); await t.snap("two");
    await now.click(); await t.settle(); t.check(stops().length === 1 && stops()[0].includes('"waits":"u2"') && !stops()[0].includes('"back"'), `the server knows which message you mean: ${stops()}`); t.check(await value() === "", "nothing comes back");
    t.fx.fail(address, "Claude has read this message already."); await now.click(); await t.settle(); t.check((await says()).includes("already"), "too late: the page says so");
    t.fx.on.set(address, () => { t.fx.send(ID.idle, { type: "takenback", uuid: "u1" }, { type: "takenback", uuid: "u2" }); return { back: [{ text: `First\n${file}`, photos: [] }, { text: "Second", photos: [{ data: "/9j/AAAA", thumb }] }] }; });
    await t.page.locator(box).fill("Written since then"); await t.page.evaluate(() => (document.activeElement as HTMLElement).blur()); await t.click("#act .stop"); await t.settle(); await t.snap("back");
    t.check(await value() === "First\n\nSecond\n\nWritten since then", `both are back, in their order, and nothing is lost: ${JSON.stringify(await value())}`); t.check(await t.page.locator("#foot .photos button").count() === 2, "with the file and the photo"); t.check(await t.page.locator(".waiting").count() === 0 && (await says()).includes("messages are back"), "and the page says it");
    t.check(await t.page.locator(box).evaluate((n) => n === document.activeElement) === !t.phone, "a phone keeps its keyboard closed");
    t.fx.on.set(address, {}); await t.page.locator(box).fill("Mine"); await t.click("#act .stop"); await t.settle(); t.check(await value() === "Mine", "an older session service gives nothing back");
    // You are in another session before the answer comes.
    await t.page.locator(box).fill(""); t.fx.on.set(address, { back: [{ text: "Late", photos: [] }] }); t.fx.hold = /interrupt/; await t.click("#act .stop"); await t.go(session(ID.prs)); t.fx.release(); await t.settle(); t.check(await value() === "", "it does not go in the box of another session"); await t.go(session(ID.idle)); t.check(await value() === "Late", `it waits in its own: ${await value()}`);
  },
  /** Copy, use again and save what you wrote. */
  async prompt(t) {
    const LONG = `${"A long line. ".repeat(3_000)}END`, value = () => t.page.locator(box).inputValue(), clip = () => t.page.evaluate(() => navigator.clipboard.readText()), says = async () => (await t.page.locator("#toast").textContent())!, exists = "GET /api/exists";
    const file = (n: string) => `@"/home/me/.local/share/hwee/files/0a1b2c3d/${n}"`, items: Item[] = [{ kind: "user", text: `Check the total\n${file("a.pdf")}\n${file("old.txt")}`, uuid: "u1" }, { kind: "text", uuid: "a1", text: "Done." }, { kind: "user", text: "Like this\n[image]" }, { kind: "user", text: LONG }, { kind: "user", text: "", uuid: "u4", photos: [`data:image/png;base64,${data.PNG.toString("base64")}`] }, { kind: "user", text: "ok" }];
    t.fx.snapshot[ID.idle] = { items }; t.fx.on.set(exists, (_: unknown, url: URL) => ({ found: !url.searchParams.get("name")!.includes("old.txt") }));
    const user = (n: number) => t.page.locator("#log .user").nth(n), acts = (n: number) => user(n).locator(".acts"), shown = (n: number) => acts(n).evaluate((e) => { const s = getComputedStyle(e); return s.opacity === "1" && s.clipPath === "none"; });
    const show = async (n: number) => { await user(n).scrollIntoViewIfNeeded(); if (t.phone) { if (!(await shown(n))) await user(n).tap({ position: { x: 12, y: 12 } }); } else await user(n).hover({ position: { x: 12, y: 12 } }); await t.settle(); }, press = async (n: number, name: string) => { await show(n); await acts(n).locator(`button:has-text("${name}")`).click(); await t.settle(); };
    await t.go(session(ID.idle)); t.check(!(await shown(0)), "nothing extra until you want it"); await show(0); t.check(await shown(0), "a tap or the mouse shows the buttons"); await t.snap("shown");
    const at = (await acts(0).boundingBox())!; t.check(at.x >= 0 && at.x + at.width <= t.size.width, `they are on the screen: ${JSON.stringify(at)}`);
    if (t.phone) { await show(4); t.check(await shown(4) && !(await shown(0)), "one message at a time"); for (const b of await acts(4).locator("button").all()) t.check((await b.boundingBox())!.height >= 44, "room for a finger"); await t.snap("short"); await user(4).tap({ position: { x: 12, y: 12 } }); t.check(!(await shown(4)), "a second tap closes them"); }
    else { await t.page.mouse.move(2, 2); await user(4).hover(); await t.snap("short"); await acts(4).locator("button").first().focus(); await t.page.mouse.move(2, 2); await t.key("Tab"); t.check(await shown(4), "with the keyboard too"); await t.page.evaluate(() => (document.activeElement as HTMLElement).blur()); }
    await press(0, "Copy"); t.check(await clip() === "Check the total", `your text, without the paths of files: ${await clip()}`);
    await press(1, "Copy"); t.check(await clip() === "Like this", "without the word that stands for a photo"); await press(2, "Copy"); t.check(await clip() === LONG, "all of a long one");
    t.check(await acts(3).locator("button").count() === 2 && await acts(3).locator("button:has-text('Copy')").count() === 0, "a photo alone has nothing to copy, but it can go again");
    await t.page.locator(box).fill("Mine"); await press(0, "Use again"); await t.snap("again"); t.check(await value() === "Check the total\n\nMine", `what you wrote stays: ${JSON.stringify(await value())}`); t.check(await t.page.locator("#foot .photos button").count() === 1 && (await says()).includes("without its files that are deleted"), `only the file that is still there: ${await says()}`); t.check(!t.fx.log.some((l) => /\/message /.test(l)), "it is not sent");
    await t.page.locator("#foot .photos button").click(); await t.page.locator(box).fill(""); await press(1, "Use again"); t.check(await value() === "Like this" && (await says()).includes("without its photos"), "an older service does not say which message it was, so its photo does not come back, and the page says so"); await t.page.locator(box).fill(""); await t.page.evaluate(() => (document.activeElement as HTMLElement).blur()); await t.settle();
    const photo = `GET /api/sessions/${ID.idle}/photo`, shown3 = () => t.page.locator("#foot .photos img").count(); t.fx.fail(photo, "Gone", 404); await press(3, "Use again"); await t.settle(300); t.check(await shown3() === 0 && (await says()).includes("not there any more"), `the page says why a photo does not come back: ${await says()}`); t.fx.on.delete(photo); await press(3, "Use again"); await t.settle(300); t.check(await shown3() === 1, "a photo comes back"); await t.page.locator("#foot .photos button").click();
    await press(4, "Save"); t.check(t.fx.log.some((l) => l.startsWith("POST /api/prompts/add") && l.includes('"ok"')), "saved"); await show(4); t.check(await acts(4).locator("button:has-text('Saved')").isDisabled(), "and the button says so"); await t.snap("saved");
    const adds = () => t.fx.log.filter((l) => l.includes("/prompts/add")).length, was = adds(); await press(2, "Save"); t.check(adds() === was && (await says()).includes("Too long to save"), "a long one is not cut in secret");
    t.fx.send(ID.idle, { type: "item", item: { kind: "user", text: "Wait for me", uuid: "u9", queued: true } }); await t.settle(); await show(5); t.check(await acts(5).locator("button").count() === 2, "one that waits has Edit, so no Use again"); await t.snap("waits");
    t.fx.snapshot[ID.terminal] = { items }; await t.go(session(ID.terminal)); await show(0); t.check(await acts(0).locator("button").count() === 2, "without a message box there is nothing to use it in");
  },
  /** Change a message that Claude has answered: a new session starts from there. */
  async edit(t) {
    const file = '@"/home/me/.local/share/hwee/files/0a1b2c3d/a.pdf"', address = `POST /api/sessions/${ID.idle}/edit`, value = () => t.page.locator(box).inputValue(), says = async () => (await t.page.locator("#toast").textContent())!, tray = () => t.page.locator("#foot .photos button").count(), strip = t.page.locator(".editing");
    const tool = (id: string, path: string): Item => ({ kind: "tool", id, name: "Edit", summary: path, detail: "{}" });
    const items: Item[] = [{ kind: "user", text: `Check the total\n[image]\n${file}`, uuid: "u1" }, tool("t1", "/home/me/dev/shop/a.ts"), tool("t2", "/home/me/dev/shop/a.ts"), tool("t3", "/home/me/dev/shop/b.ts"), { kind: "text", uuid: "a1", text: "Done." }, { kind: "user", text: "Also the tax", uuid: "u2", mid: true }, { kind: "text", uuid: "a2", text: "Done too." }, { kind: "user", text: "And the cart", uuid: "u3" }, { kind: "text", uuid: "a3", text: "It is empty." }];
    t.fx.snapshot[ID.idle] = { items }; t.fx.on.set("GET /api/exists", { found: true }); t.fx.on.set(address, { session: data.sessions().find((s) => s.id === ID.prs)!, back: [] });
    const user = (n: number) => t.page.locator("#log .user").nth(n), edit = (n: number) => user(n).locator('.acts button:has-text("Edit")'), show = async (n: number) => { await user(n).scrollIntoViewIfNeeded(); if (!t.phone) await user(n).hover({ position: { x: 12, y: 12 } }); else if (!(await user(n).evaluate((e) => e.classList.contains("on")))) await user(n).tap({ position: { x: 12, y: 12 } }); await t.settle(); }, press = async (n: number) => { await show(n); await edit(n).click(); await t.settle(400); };
    const sent = (what: string) => t.fx.log.filter((l) => new RegExp(`/${what} `).test(l));
    await t.go(session(ID.idle)); await show(0); await t.snap("shown"); const at = (await user(0).locator(".acts").boundingBox())!; t.check(at.x >= 0 && at.x + at.width <= t.size.width && await user(0).locator(".acts button").count() === 4, `four buttons fit: ${JSON.stringify(at)}`);
    if (t.phone) t.check(new Set(await user(0).locator(".acts button").evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)))).size === 1, "in one row");
    await show(1); t.check(await edit(1).count() === 0, "not one that Claude read during its work");
    await t.page.locator(box).fill("Mine"); await press(0); await t.snap("editing");
    t.check(await value() === "Check the total" && await tray() === 2, `your words, the file and the photo: ${await value()}, ${await tray()}`); t.check((await strip.textContent())!.includes("2 files edited since then"), `it says what stays: ${await strip.textContent()}`); t.check(await t.page.locator(box).evaluate((n) => n === document.activeElement), "you write at once"); t.check(sent("edit").length === 0 && await t.page.locator(".user.edited").count() === 1, "nothing happens before you send it");
    await t.click(".editing .btn"); t.check(await value() === "Mine" && await tray() === 0 && await strip.count() === 0, `Cancel gives back what was there: ${await value()}`);
    await press(2); t.check(await value() === "And the cart" && !(await strip.textContent())!.includes("edited"), "no file changed after this one");
    if (!t.phone) { await t.key("Escape"); t.check(await value() === "Mine" && t.page.url().includes(ID.idle), "Esc ends the edit, and stays here"); await press(2); }
    // A phone loads the page again while you write.
    await press(0); await t.page.locator(box).fill("Check the tax"); await t.page.reload(); await t.settle(600); t.check(await value() === "Check the tax" && await strip.count() === 1 && await tray() === 2, `still an edit after a reload: ${await value()}, ${await tray()}`);
    // The reply box of the list has your normal draft, not the edit.
    t.check(await t.page.evaluate((id) => localStorage.getItem(`draft:${id}`), ID.idle) === "Mine", "your earlier text is still the draft that the list shows"); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400); t.check(await value() === "Check the tax" && await strip.count() === 1 && await tray() === 2, "the edit is still there when you come back");
    // What waits comes back after the edit, not into it.
    t.fx.on.set(`POST /api/sessions/${ID.idle}/interrupt`, { back: [{ text: "Waited", photos: [] }] }); t.fx.send(ID.idle, { type: "status", status: "busy", mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null }); await t.settle(); t.check(await t.page.locator('#act [type="submit"]').getAttribute("aria-label") === "Send", "an edit does not wait in a queue"); await t.click("#act .stop"); await t.settle(); t.check(await value() === "Check the tax" && (await says()).includes("after this edit"), `it does not mix with the edit: ${await says()}`);
    t.fx.fail(address, "Claude read this message during its work."); await t.click('#act [type="submit"]'); await t.settle(); t.check(await value() === "Check the tax" && await strip.count() === 1 && (await says()).includes("during its work"), "refused: your text stays"); await t.snap("refused");
    t.fx.on.set(address, { session: data.sessions().find((s) => s.id === ID.prs)!, back: [{ text: "Still waited", photos: [] }] }); await t.click('#act [type="submit"]'); await t.settle(800); const out = sent("edit").at(-1)!;
    t.check(out.includes('"uuid":"u1"') && out.includes("Check the tax") && out.includes("0a1b2c3d/a.pdf") && out.includes("/9j/") && sent("message").length === 0, `sent as an edit, with both: ${out.slice(0, 200)}`); t.check(t.page.url().includes(ID.prs) && (await says()).includes("new session"), "you are in the new session"); t.check(await value() === "Still waited\n\nWaited\n\nMine", `what you did not send goes along: ${JSON.stringify(await value())}`); await t.snap("new");
    await t.go(session(ID.idle)); t.check(await value() === "" && await strip.count() === 0, "the old one is no longer in an edit");
    // An older session service goes on through an update.
    t.fx.snapshot[ID.idle] = { items, edits: undefined }; await t.go("#/"); await t.go(session(ID.idle)); await show(0); t.check(await edit(0).count() === 0 && await user(0).locator(".acts button").count() === 3, "no button that the service does not know");
  },
  /** A question makes room for the conversation. */
  async askfold(t) {
    await t.go(session(ID.bash)); t.fx.send(ID.bash, { type: "pending", pending: [data.question] }); await t.settle(800);
    const high = () => t.page.evaluate(() => document.querySelector("#log")!.clientHeight), was = await high(), answers = () => t.fx.log.filter((l) => /\/answer /.test(l)).length; await t.snap("open");
    await t.page.locator('#foot .ask label:has-text("Green")').click(); await t.click(".fold"); await t.snap("folded"); t.check(await high() > was + 100, `the conversation gets the room: ${was} to ${await high()}`); t.check((await t.page.locator(".fold").textContent())!.includes("Which colour?"), "one line says what it asks");
    if (!t.phone) { await t.page.locator(box).focus(); await t.key("Control+Enter"); t.check(answers() === 0 && await t.page.locator("#foot .shut").count() === 0, "the key first shows the question"); } else await t.click(".fold");
    t.check(await t.page.locator('#foot .ask input[value="Green"]').isChecked(), "your choice is still there"); await t.snap("open-again");
    t.fx.on.set(`GET /api/sessions/${ID.question}/pending`, { pending: [data.question] }); await t.go("#/"); await t.page.locator(`${row(ID.question)} button:text-is("Answer")`).click(); await t.settle(); t.check(await t.page.locator("#dialog .ask").count() === 1 && await t.page.locator("#dialog .fold").count() === 0, "over the list there is nothing to make room for");
  },
  /** Reply to a part of an answer. */
  async quote(t) {
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "Give me ideas", uuid: "u" }, { kind: "text", uuid: "a", text: "Two ideas:\n\n1. **Open** at the first new line.\n2. Cancel a message.\n\n```js\nlet a = 1;\n```" }] };
    const choose = async (from: string, to = from, word = "") => { await t.page.evaluate(([a, b, w]) => { const s = getSelection()!, x = document.querySelector(a)!, y = document.querySelector(b)!; s.removeAllRanges(); const r = document.createRange(); if (w) { const n = x.lastChild as Text, at = n.data.indexOf(w); r.setStart(n, at); r.setEnd(n, at + w.length); } else { r.setStart(x, 0); r.setEnd(y, y.childNodes.length); } s.addRange(r); }, [from, to, word]); await t.settle(400); };
    const button = t.page.locator("#quote button"), value = () => t.page.locator(box).inputValue();
    await t.go(session(ID.idle)); t.check(await button.count() === 0, "no button without a choice");
    await choose("#log li:first-child"); await t.snap("chosen"); const at = (await button.boundingBox())!; t.check(at.x >= 0 && at.x + at.width <= t.size.width && at.y > 0 && at.y + at.height < t.size.height, "the button is on the screen");
    await button.click(); await t.settle(); await t.snap("quoted"); t.check(await value() === "> Open at the first new line.\n\n", `the quote is in the box: ${JSON.stringify(await value())}`); t.check(await button.count() === 0 && await t.page.locator(box).evaluate((n) => n === document.activeElement), "you write on at once");
    await t.page.keyboard.type("Yes."); await choose("#log li:last-child", undefined, "message"); await button.click(); await t.settle();
    t.check(await value() === `> Open at the first new line.\n\nYes.\n\n> ${t.phone ? "Cancel a message." : "message"}\n\n`, `the second one goes under it, and a long press on a phone takes the whole line: ${JSON.stringify(await value())}`); await t.snap("two");
    await choose("#log .user"); t.check(await button.count() === 0, "not for your own message"); await choose("#log .user", "#log li"); t.check(await button.count() === 0, "and not for both together");
  },
  /** The page has only the end of a long conversation. */
  async earlier(t) {
    const text = (n: number): Item => ({ kind: "text", uuid: `x${n}`, text: `Answer ${n}. ${"One more line of text for this answer. ".repeat(6)}` }), tool = (id: string): Item => ({ kind: "tool", id, name: "Read", summary: `src/${id}.ts`, detail: id }), result = (id: string): Item => ({ kind: "result", id, text: `out of ${id}`, error: false });
    const late: Item[] = [result("old"), { kind: "user", text: "Question 3" }, tool("t1"), result("t1"), ...Array.from({ length: 12 }, (_, n) => text(n + 30)), { kind: "user", text: "And now?" }], address = `GET /api/sessions/${ID.idle}/earlier`, count = (words: string) => t.page.locator("#log > *", { hasText: words }).count();
    const pages: Record<string, object> = { t1: { items: [{ kind: "user", text: "Question 2" }, ...Array.from({ length: 5 }, (_, n) => text(n + 20)), tool("old"), result("old"), { kind: "user", text: "Question 3" }], before: "at:500" }, "at:500": { items: [{ kind: "user", text: "Question 1" }, text(10), tool("a"), result("a"), text(11)], before: null } };
    t.fx.on.set(address, (_: unknown, url: URL) => (url.searchParams.has("peek") ? { more: true } : pages[url.searchParams.get("before")!])); t.fx.snapshot[ID.idle] = { items: late };
    await t.go(session(ID.idle)); await t.snap("end"); t.check((await t.page.locator("#newest").count()) === 0, "no button to the newest message at the end");
    await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); await t.settle(); await t.snap("top");
    const top = () => t.page.locator("#log > .md", { hasText: "Answer 30." }).evaluate((n) => Math.round(n.getBoundingClientRect().top)), press = async (what: string) => {
      await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); const was = await top(); await t.page.locator(".earlier button").click(); await t.settle(); t.check(Math.abs(await top() - was) <= 1, `${what}: what you read moved from ${was} to ${await top()}`);
    };
    t.fx.hold = /earlier\?.*before=t1$/; await t.page.locator(".earlier button").click(); await t.snap("waits"); const was = await top(); t.fx.release(); await t.settle(); t.check(Math.abs(await top() - was) <= 1, `first page: what you read moved from ${was} to ${await top()}`); await t.snap("first-page");
    for (const words of ["Question 3", "Question 2", "Answer 20.", "Answer 30."]) t.check((await count(words)) === 1, `${words} is there ${await count(words)} times`);
    await press("second page"); await t.snap("second-page"); t.check((await t.page.locator(".earlier").count()) === 0, "nothing more before the start"); t.check((await count("Question 1")) === 1, "the start is there");
    const away = async () => { for (const hidden of [true, false]) { await t.page.evaluate((h) => { Object.defineProperty(document, "hidden", { value: h, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, hidden); await t.settle(200); } };
    const place = await top(); await away(); t.check((await top()) === place && (await count("Question 1")) === 1, "after another app you are at the same place"); await t.snap("came-back");
    t.fx.snapshot[ID.idle] = { items: [...late, text(60)] }; await away(); t.check((await top()) === place && (await count("Answer 60.")) === 1, "what came in is below"); await t.snap("came-back-to-more");
    await t.click("#newest button"); await t.snap("newest"); t.check((await t.page.locator("#newest").count()) === 0, "the button is gone at the end");
    await away(); t.check((await count("Question 1")) === 0 && (await count("Answer 60.")) === 1, "at the end you get the end again");
    await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); t.fx.fail(address, "The saved conversation changed. Open the session again."); await t.page.locator(".earlier button").click(); await t.settle(); await t.snap("fails");
    // The page starts inside a row of steps: both parts become one line, with the result in it.
    t.fx.snapshot[ID.idle] = { items: [result("old"), tool("t1"), result("t1"), text(1)] }; t.fx.on.set(address, (_: unknown, url: URL) => (url.searchParams.has("peek") ? { more: true } : { items: [{ kind: "user", text: "Question 2" }, tool("old"), result("old")], before: null }));
    await t.go(session(ID.seen)); await t.go(session(ID.idle)); await t.click(".earlier button"); await t.click(".steps > summary"); await t.click(".tool summary"); await t.snap("one-row-of-steps");
    t.check((await t.page.locator(".steps").count()) === 1 && (await count("out of old")) === 1, "the steps are one line");
  },
  /** The work is in the main branch already: the view still shows what this session committed. */
  async changesMerged(t) {
    const [f] = data.folders(), mine = f.branchFiles.slice(0, 3), own = { ...f, branch: "main", base: "main", commits: 0, more: 0, branchFiles: [], openFiles: [], mine, mineCommits: 2 };
    t.fx.on.set(`GET /api/sessions/${ID.idle}/changes`, { folders: [own] }); await t.go(session(ID.idle)); await open(t, "diff"); await t.snap("merged");
    t.check(await t.page.getByText("Committed by this session").count(), "says whose commits these are"); t.check(await t.page.getByText("2 commits by this session").count(), "says how many commits");
    await t.click('.tree button:has(span:text-is("total.ts"))'); await t.snap("merged-file");
    t.check(t.fx.log.some((l) => l.includes("scope=session") && l.includes(`session=${ID.idle}`)), "asks for the lines of this session");
    if (!t.wide) await shut(t);
    t.fx.on.set(`GET /api/sessions/${ID.idle}/changes`, { folders: [{ ...own, branch: "" }] }); await t.go(); await t.go(session(ID.idle)); await open(t, "diff"); await t.snap("worktree-removed");
    t.check(await t.page.getByText("worktree removed").count(), "names no branch when the worktree is gone"); if (!t.wide) await shut(t);
    t.fx.on.set(`GET /api/sessions/${ID.idle}/changes`, { folders: [{ ...f, mine, mineCommits: 2 }] }); await t.go(); await t.go(session(ID.idle)); await open(t, "diff"); await t.snap("three-lists");
    await t.click('.tab:has-text("This session")'); await t.snap("this-session"); t.check(await t.page.locator(".tab").count() === 3, "three lists to choose from");
  },
  async changesReload(t) {
    if (!t.wide) return;
    const status = (s: string) => ({ type: "status", status: s, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null });
    await t.go(session(ID.idle)); await open(t, "diff"); t.fx.send(ID.idle, status("busy")); await t.settle();
    const f = data.folders(); f[0].branchFiles[0].plus = 99; t.fx.on.set(`GET /api/sessions/${ID.idle}/changes`, { folders: f });
    t.fx.send(ID.idle, status("idle")); await t.snap("loads-again-by-itself");
  },
  /** Colours of code: they come after the text, move nothing, and know the whole file. */
  async colours(t) {
    const now = ["/**", ...Array.from({ length: 20 }, (_, i) => ` * line ${i}`), " * const NEW = 1;", " */", "export const total = (a: Item) => `sum ${a.b}`; // done"], was = " * const old = 2;", diff = `@@ -21,4 +21,4 @@\n  * line 19\n-${was}\n+${now[21]}\n  */\n ${now[23]}`;
    const inside = (where: string) => t.page.locator(where).evaluate((x) => [...x.querySelectorAll("[class^=c-]")].map((p) => `${p.className.slice(2)}:${p.textContent!.trim()}`)), there = (where: string) => t.page.waitForSelector(`${where} [class^=c-]`, { state: "attached", timeout: 15_000 }), look = () => t.page.locator(".lines").evaluate((x) => [x.textContent, x.getBoundingClientRect().height]);
    const whole = ["note:* line 19", `note:${was.trim()}`, `note:${now[21].trim()}`, "note:*/", "word:export const", "name:total", "type:Item", "text:`sum", "text:`", "note:// done"], same = (a: unknown, b: unknown, what: string) => t.check(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}`);
    let start = () => {}; const held = new Promise<void>((r) => { start = r; }); await t.page.context().route(/syntax\.worker/, async (r) => { await held; await r.continue(); });
    t.fx.on.set("GET /api/diff", { text: diff, cut: false, files: [{ lines: 6, file: now.join("\n") }] });
    await t.go(session(ID.idle)); await open(t, "diff"); await t.click('.tree button:has(span:text-is("total.ts"))'); await t.snap("text-first");
    const before = await look(); t.check(await t.page.locator(".lines [class^=c-]").count() === 0 && String(before[0]).includes("const NEW"), "the text does not wait for its colours");
    start(); await there(".lines"); await t.snap("coloured"); same(await look(), before, "the colours move nothing"); same(await inside(".lines"), whole, "the lines inside a long comment are a comment, on both sides");
    // A comment on a line works on coloured lines, and keeps the text of the line.
    await t.page.locator(".lines > div > button").nth(2).click(); await t.page.keyboard.type("Why?"); await t.key("Control+Enter"); await t.settle(200); t.check(await t.page.locator(".lines .remark").count() === 1, "a comment on a coloured line"); same(await inside(".lines"), whole, "the colours stay beside a comment"); await t.snap("with-a-comment");
    // A pull request: the lines come from GitHub, and the whole file after them.
    t.fx.on.set("GET /api/pr/files", { files: [{ ...data.prFiles[0], text: diff, blob: "a".repeat(40) }] }); t.fx.on.set("GET /api/pr/file", { file: now.join("\n") });
    await t.go(session(ID.prs)); await open(t, "pull"); await t.click(".prlist button >> nth=0"); await t.click(".prtabs button >> nth=3"); if (t.phone) await t.click('.tree button:has(span:text-is("total.ts"))'); await there(".lines"); same(await inside(".lines"), whole, "a pull request knows the whole file"); await t.snap("pull-request");
    t.fx.fail("GET /api/pr/file", "no", 502); await t.page.reload(); await t.settle(800); if (!await t.page.locator(".prtabs").isVisible()) { await open(t, "pull"); await t.click(".prlist button >> nth=0"); } await t.click(".prtabs button >> nth=3"); if (t.phone) await t.click('.tree button:has(span:text-is("total.ts"))'); await there(".lines"); t.check((await inside(".lines")).includes("word:export const"), "without the file the lines alone get colours");
    // A request to allow, an edit of Claude, and the code in a message.
    t.fx.snapshot[ID.bash] = { items: [{ kind: "tool", id: "e1", name: "Edit", summary: "/home/me/dev/shop/a.py", detail: "", diff: " x = 1\n-return None\n+return 'a'" }, { kind: "text", uuid: "c1", text: "Two blocks:\n\n```ts\nconst a = 1;\n```\n\n```text\nconst b = 1;\n```" }], pending: [data.bash, { ...data.edit, diff: "-const a = 1;\n+const b = 'x';" }, data.tool] };
    await t.go(session(ID.bash)); await there(".ask .diff"); await t.snap("asks"); await there("#log .code"); /* above the requests, not in sight yet */ const cards = t.page.locator(".ask");
    same(await inside(".ask .diff"), ["word:const", "number:1", "word:const", "text:'x'"], "an edit to allow"); same(await cards.first().locator("pre").innerText(), data.bash.input.command, "a command to allow keeps its text"); t.check(await cards.first().locator("pre .c-name").count() > 0, "a command to allow has colours");
    same(await t.page.locator("#log .code pre").evaluateAll((all) => all.map((x) => [x.textContent, x.querySelectorAll("[class^=c-]").length])), [["const a = 1;\n", 2], ["const b = 1;\n", 0]], "only a block with a language that we know");
    t.check(await t.page.locator("#log .diff [class^=c-]").count() === 0, "a closed edit waits"); await t.page.locator("#log .steps > summary").click(); await t.settle(200); if (!await t.page.locator("#log .tool .diff").isVisible()) await t.page.locator("#log .tool > summary").click(); await there("#log .diff"); same(await inside("#log .diff"), ["number:1", "word:return", "number:None", "word:return", "text:'a'"], "an edit that is open"); await t.snap("edit");
    // While Claude writes: no colours before a block is complete, and then they stay through the next words.
    const send = async (text: string) => { t.fx.send(ID.bash, { type: "delta", text }); await t.settle(); }, last = "#partial .code pre";
    await send("Look:\n\n```ts\nconst z"); t.check(await t.page.locator(`${last} [class^=c-]`).count() === 0, "an unfinished block has no colours"); await send(" = 2;\n```\n\nThis"); await there(last); await send(" is"); t.check(await t.page.locator(`${last} [class^=c-]`).count() === 2, "the colours do not blink when the message grows"); await t.snap("written");
  },
  /** The part that finds the colours does not load: the code stays as it was. */
  async coloursGone(t) {
    await t.page.context().route(/syntax\.worker/, (r) => r.abort());
    await t.go(session(ID.idle)); await open(t, "diff"); await t.click('.tree button:has(span:text-is("total.ts"))'); await t.settle(300); await t.snap("plain"); t.check((await t.page.locator(".lines").innerText()).includes("const b = 3;") && await t.page.locator("[class^=c-]").count() === 0, "the lines are there without colours");
  },
  async pulls(t) {
    t.fx.hold = /\/prs/; await t.go(session(ID.prs)); await open(t, "pull"); await t.snap("loading"); t.fx.release(); await t.snap("list");
    await t.click(".prlist button >> nth=0"); await t.snap("one"); await t.click(".prsum"); await t.snap("details");
    await t.page.locator(".prbox details summary").click(); await t.snap("checks-open");
    for (const [i, name] of ["commits", "checks", "files"].entries()) { await t.click(`.prtabs button >> nth=${i + 1}`); await t.snap(name); }
    t.check(t.fx.log.some((l) => l.includes("/api/pr/files?") && l.includes("on=github") && l.includes("profile=acme") && l.includes("repo=acme%2Fshop&")), "the files of GitHub, with all that the server needs"); await t.click('.tree button >> nth=1'); await t.snap("file"); if (t.phone) await t.click(".file .all");
    await t.click('.dochead button:has-text("Check again")'); await t.snap("again-keeps-the-tab");
    await t.click('.dochead button:has-text("All pull requests")'); await t.snap("list-again");
    for (const i of [1, 2, 3, 4]) { await t.click(`.prlist button >> nth=${i}`); await t.snap(`pr-${i}`); await t.click('.dochead button:has-text("All pull requests")'); }
    t.fx.on.set(`GET /api/sessions/${ID.prs}/prs`, { prs: data.prs().slice(0, 1), more: 0 }); await t.click('.dochead button:has-text("Check again")'); await t.snap("only-one");
    t.fx.on.set(`GET /api/sessions/${ID.prs}/prs`, { prs: [], more: 0 }); await t.click('.dochead button:has-text("Check again")'); await t.snap("none");
    t.fx.fail(`GET /api/sessions/${ID.prs}/prs`, "gh is not logged in", 502); await t.click('.dochead button:has-text("Check again")'); await t.snap("error");
  },
  /** Two questions about the pull requests, and the answer to the older one comes last. It never takes the place of the newer one. */
  async pullsOrder(t) {
    const where = t.wide ? "#review" : "#dialog", asked: ((title: string) => Promise<void>)[] = [], [one] = data.prs();
    await t.page.route(/\/prs\?/, (r) => { asked.push(async (title) => { await r.fulfill({ json: { prs: [{ ...one, title }], more: 0 } }); await t.settle(300); }); });
    const next = async (what: string, n: number) => { for (let i = 0; i < 40 && asked.length < n; i++) await t.settle(50); t.check(asked.length === n, `${what}: ${asked.length} questions`); return asked[n - 1]; };
    const shows = async () => { if (await t.page.locator(".panel .prtitle").count()) await shut(t); if (!await t.page.locator("[data-side]").count()) { if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); } await t.settle(200); return (await t.page.locator(`${where} [data-go="pull ${one.number}"]`).innerText()).trim(); };
    // The page asks when it opens, then you open the panel.
    await t.go(session(ID.prs)); const atStart = await next("it opens", 1); await t.settle(1600); await open(t, "pull"); const ofPanel = await next("the panel", 2);
    await ofPanel("The second"); await atStart("The first"); t.check((await shows()).includes("The second"), `the panel was later: ${await shows()}`);
    // You open the panel again, and then Claude finishes.
    if (!t.wide) await shut(t); await open(t, "pull"); const older = await next("the panel again", 3); t.fx.send(ID.prs, { type: "status", status: "busy" }, { type: "status", status: "idle" }); const newer = await next("Claude finished", 4);
    await newer("The fourth"); await older("The third"); t.check((await shows()).includes("The fourth"), `the end of the turn was later: ${await shows()}`);
    // Claude finishes two times.
    for (const n of [5, 6]) { t.fx.send(ID.prs, { type: "status", status: "busy" }, { type: "status", status: "idle" }); await next(`it finished, ${n}`, n); await t.settle(1600); }
    await asked[5]("The sixth"); await asked[4]("The fifth"); t.check((await shows()).includes("The sixth"), `two ends: ${await shows()}`); await t.snap("the-newest");
  },
  /** Pull requests of Bitbucket: the same view as those of GitHub, with other words. */
  async bitbucket(t) {
    const path = `GET /api/sessions/${ID.prs}/prs`, where = t.wide ? "#review" : "#dialog", text = () => t.page.locator(where).innerText(), all = '.dochead button:has-text("All pull requests")', s = t.fx.get(ID.prs); s.prs = []; s.pulls = [12, 11, 10, 9].map((number) => ({ on: "bitbucket" as const, repo: "acme/shop-web", number }));
    await t.go(); await t.snap("home"); t.check(t.phone || (await t.page.locator(row(ID.prs)).innerText()).includes("4 PRs"), "the list has the number");
    await t.go(session(ID.prs)); await open(t, "pull"); await t.snap("list"); const list = await text(); t.check(["Change the basket", "Merged with one commit", "Another way"].every((x) => list.includes(x)) && !list.includes("GitHub") && !list.includes("acme/shop-web"), `all of them, and nothing says GitHub: ${list}`);
    await t.click(".prlist button >> nth=0"); await t.snap("one"); const one = await text(); t.check(one.includes("2 open tasks") && !one.includes("GitHub"), `the open tasks: ${one}`); const link = t.page.locator(`${where} a:has-text("Open on Bitbucket")`).first(); t.check(await link.getAttribute("href") === "https://bitbucket.org/acme/shop-web/pull-requests/12", "it opens there");
    for (const [i, name] of ["commits", "checks", "files"].entries()) { await t.click(`.prtabs button >> nth=${i + 1}`); await t.snap(name); }
    t.check(t.fx.log.some((l) => l.includes("/api/pr/files?") && l.includes("on=bitbucket") && l.includes("profile=acme") && l.includes("number=12")), "the files come from the login of this profile"); if (t.phone) await t.click('.tree button:has(span:text-is("total.ts"))'); await t.page.waitForSelector(".lines [class^=c-]", { state: "attached", timeout: 15_000 }); t.check(!t.fx.log.some((l) => l.includes("/api/pr/file?")), "the lines get colours, and no whole file is asked for"); if (t.phone) await t.click(".file .all"); await t.click(all);
    await t.click('.prlist button:has-text("Merged with one commit")'); await t.click(".prtabs button >> nth=2"); await t.snap("merged"); const merged = await text(); t.check(merged.includes("Bitbucket does not say what ran"), `it does not say that all is good: ${merged}`); await t.click(all);
    await t.click('.prlist button:has-text("Another way")'); await t.snap("declined"); t.check((await text()).includes("Declined"), "the word of Bitbucket"); await t.click(all);
    // One of each platform in one session.
    t.fx.on.set(path, { prs: [data.prs()[0], ...data.bitbucketPrs().slice(0, 1).map((p) => ({ ...p, checks: [], unread: true as const }))], more: 0 }); await t.click('.dochead button:has-text("Check again")'); await t.settle(200); await t.snap("both"); const both = await text(); t.check(both.includes("Make the total right") && both.includes("Change the basket"), "both are in one list"); t.check(both.includes("GitHub · acme/shop · #41") && both.includes("Bitbucket · acme/shop-web · #12"), `and each says where it is: ${both}`); await t.click('.prlist button:has-text("Change the basket")'); await t.settle(200); t.check((await text()).includes("Checks not known"), "without the pipelines it does not say that all is good"); await t.snap("no-pipelines"); await t.click(all);
    // The same number on both: each opens its own.
    const same = [{ ...data.prs()[0], number: 12, url: "https://github.com/acme/shop/pull/12" }, data.bitbucketPrs()[0]]; t.fx.on.set(path, { prs: same, more: 0 }); await t.click('.dochead button:has-text("Check again")'); await t.settle(200);
    for (const p of same) { await t.click(`.prlist button:has-text("${p.title}")`); await t.settle(200); t.check((await t.page.locator(`${where} .prtitle`).innerText()).includes(p.title) && await t.page.locator(`${where} .dochead a`).first().getAttribute("href") === p.url, `#12 of ${p.on} opens`); await t.click(all); }
    if (t.wide) { // and each has its own line in the sidebar
      s.prs = [12]; s.pulls = [{ on: "bitbucket", repo: "acme/shop-web", number: 12 }]; await t.page.setViewportSize({ width: 1360, height: t.size.height }); await t.go(); await t.settle(5_100); await t.go(session(ID.prs)); await t.settle(400); if (!await t.page.locator('#review [data-go^="pull"]').count()) await t.click("#views [data-kind=side]"); await t.settle(200);
      const lines = await t.page.locator('#review [data-go^="pull"]').allInnerTexts(); t.check(lines.length === 2 && lines.some((l) => l.includes("Make the total right")) && lines.some((l) => l.includes("Change the basket")), `two lines: ${lines}`); await t.snap("sidebar");
      await t.click('#review [data-go="pull acme/shop-web · 12"]'); await t.settle(200); t.check(await t.page.locator("#review .prlist button").count() === 2, "a line opens the list"); await t.page.setViewportSize({ width: t.size.width, height: t.size.height }); await t.settle(200);
    }
    // No connection: the button goes to the settings.
    t.fx.on.set(path, { prs: data.bitbucketPrs().slice(3), more: 0 }); await t.click('.dochead button:has-text("Check again")'); await t.settle(200); await t.snap("not-connected"); t.check((await text()).includes("Claude is not connected to Bitbucket in this profile."), "it says why"); await t.page.locator(where).getByRole("button", { name: "Connect Bitbucket" }).click(); await t.settle(300); t.check(await t.page.evaluate(() => location.hash) === "#/settings/tickets", "one click to the settings"); await t.snap("settings");
    // The login is over: the last answer stays, and the button is there too.
    t.fx.on.set(path, { prs: data.bitbucketPrs().slice(0, 1).map((p) => ({ ...p, connect: true, old: { at: data.NOW - 12 * 60_000, why: "Claude is not connected to Bitbucket any more. Connect it again." } })), more: 0 }); await t.go(session(ID.prs)); await open(t, "pull"); await t.settle(200); const old = await text(); t.check(/This is from 1\dm ago\./.test(old) && old.includes("Change the basket") && old.includes("Connect Bitbucket"), `the old answer: ${old}`); await t.snap("old");
  },
  async docs(t) {
    await t.go(session(ID.idle)); await open(t, "page"); await t.snap("files");
    await t.page.locator('.panel input[type=search]').fill("notes"); await t.settle(200); await t.snap("found"); await t.click(".panel .choices button"); await t.snap("doc");
    await t.page.locator('.panel .md a:text-is("Go to the end")').click(); await t.snap("jump"); await t.click('.dochead button:has-text("Show source")'); await t.snap("source"); await t.click('.dochead button:has-text("Show preview")'); await t.snap("preview");
    await t.click('.dochead button:has-text("Copy all")'); t.check((await t.page.evaluate(() => navigator.clipboard.readText())).startsWith("---"), "the text is copied");
    await t.click('.dochead button:has-text("Reload")'); await t.snap("reload"); await t.click('.dochead button:has-text("Back")'); await t.snap("back-to-files");
    await t.page.locator('.panel input[type=search]').fill("zzz"); await t.settle(200); await t.snap("no-files"); await shut(t);
    const link = t.page.locator("#log .doclink:has-text('new-page.png')"); await link.first().scrollIntoViewIfNeeded(); await link.first().click(); await t.settle(200); await t.snap("image");
    t.check(await t.page.locator(".big .fullpath code").innerText() === "/home/me/dev/shop/shots/new-page.png", "the full path"); await t.click('.big [aria-label="Previous"]'); await t.snap("image-other"); await t.key("Escape"); t.check(!await t.page.locator("dialog[open]").count(), "Esc closes the picture");
    t.fx.fail(`GET /api/sessions/${ID.idle}/file`, "This file is not there any more, or Claude did not name it in this session.", 404); await t.page.locator("#log .doclink:has-text('docs/notes.md')").first().click(); await t.settle(); await t.snap("missing"); await t.click('.panel button:has-text("Search for it")'); await t.snap("search-for-it"); await shut(t);
    await t.page.locator("#log .codehead button").first().scrollIntoViewIfNeeded(); await t.click("#log .codehead button"); await t.snap("copied"); await t.settle(1600); await t.snap("copy-again");
    t.check((await t.page.evaluate(() => navigator.clipboard.readText())).startsWith("const total"), "the code is copied");
  },
  async media(t) {
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "Make them", uuid: "u1" }, { kind: "text", uuid: "x1", text: "The voice is in out/voice.wav, the video is [the demo](out/demo.webm), and out/broken.mp4 does not work." }] };
    await t.go(session(ID.idle));
    const open = async (name: string) => { await t.click(`#log .doclink:has-text("${name}")`); await t.settle(200); }, ready = (tag: string) => t.page.waitForFunction((x) => (document.querySelector(`#viewer ${x}.player`) as HTMLMediaElement | null)?.readyState! >= 1, tag), close = () => t.click('#viewer [aria-label="Close"]');
    /** Plays from another moment, so the browser has to ask for a part. */
    const plays = (tag: string) => t.page.locator(`#viewer ${tag}.player`).evaluate(async (x: HTMLMediaElement) => { x.muted = true; x.currentTime = 0.4; await x.play(); await new Promise((r) => x.addEventListener("timeupdate", r, { once: true })); x.pause(); return x.currentTime >= 0.4 && !x.error; });
    const saves = async (name: string, bytes: Buffer) => { const [file] = await Promise.all([t.page.waitForEvent("download"), t.click('#viewer .panelhead a.copy')]); t.check(file.suggestedFilename() === name && readFileSync(await file.path()).equals(bytes), `${name} is saved as it is`); };
    await open("voice.wav"); await ready("audio"); t.check(await plays("audio"), "the sound plays"); await t.snap("sound"); await saves("voice.wav", data.WAV); await close();
    await open("the demo"); await ready("video"); t.check(await plays("video"), "the video plays"); await t.snap("video"); await saves("demo.webm", data.WEBM); await close();
    await open("broken.mp4"); await t.page.waitForSelector("#viewer .error"); await t.snap("broken"); t.check(await t.page.locator('#viewer a.copy').count() === 1, "it can still be saved"); await close();
    // The app on the home screen of an iPhone: a download has no way back there, so it gets the share sheet.
    if (!t.phone) return;
    await t.page.evaluate(() => { const shared: string[] = []; let first = true; Object.assign(window, { shared }); Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      Object.defineProperty(navigator, "share", { configurable: true, value: async ({ files }: { files: File[] }) => { if (first) { first = false; throw new DOMException("", "NotAllowedError"); } shared.push(`${files[0].name} ${files[0].type} ${files[0].size}`); } }); });
    await open("the demo"); await t.click('#viewer button.copy:has-text("Download")'); await t.page.locator('#viewer button.copy:has-text("Save")').waitFor(); await t.snap("share-again"); await t.click('#viewer button.copy:has-text("Save")');
    t.check(await t.page.evaluate(() => (window as any).shared.join()) === `demo.webm video/webm ${data.WEBM.length}`, "the second tap shares the file");
  },
  /** Files in an answer: 1, 5 and 12 cards, links in the text, and what a tap does. */
  async files(t) {
    const { items, disk, long, gallery } = data.fileTalk(); t.fx.snapshot[ID.idle] = { items }; t.fx.files[ID.idle] = data.filesIn(items, disk); t.fx.galleries[ID.idle] = gallery;
    const at = (s: string) => t.page.locator(s), md = (words: string) => at(`#log .md:has-text("${words}")`), where = t.wide ? "#review" : "#dialog", toast = () => at("#toast").innerText(), home = "/home/me/dev/shop";
    const show = async (s: string, name: string) => { await at(s).first().evaluate((e) => e.scrollIntoView({ block: "center" })); await t.settle(100); await t.snap(name); };
    const links = (words: string) => md(words).locator(".doclink").allInnerTexts(), cards = (words: string) => md(words).locator(".filecard"), end = () => t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight; });
    /** What is too small for a finger, or wider than the screen. */
    const fits = async (s: string, what: string) => {
      const bad = await t.page.evaluate(([s, phone]) => [document.documentElement.scrollWidth > innerWidth && "the page is too wide", document.querySelector("#log")!.scrollWidth > document.querySelector("#log")!.clientWidth && "the conversation is too wide",
        ...[...document.querySelectorAll<HTMLElement>(`${s} :is(button, a.copy)`)].filter((b) => b.getClientRects().length).flatMap((b) => { const r = b.getBoundingClientRect(), n = b.innerText || b.ariaLabel; return [phone && r.height < 44 && `"${n}" is ${r.height} px high`, (r.right > innerWidth || r.left < 0) && `"${n}" is cut off`]; })].filter(Boolean), [s, t.phone] as const);
      t.check(!bad.length, `${what}: ${bad.join(", ")}`);
    };
    await t.go(session(ID.idle)); await t.settle(400); await t.snap("opens"); t.check(await end() < 2, "it opens at the end");
    // One, five and twelve.
    t.check(await cards("The report is ready").count() === 1, "one card"); await show('.filecard:has-text("checkout-report")', "one"); t.check((await cards("The report is ready").innerText()).includes(`${home}/out/`), "a card says its full folder");
    t.check(await cards("all five files").count() === 5 && !await md("all five files").locator(".more").count(), "five cards, all of them"); await show('.filecard:has-text("orders.xlsx")', "five"); t.check((await cards("all five files").nth(2).innerText()).includes("Changed later"), "one changed later");
    const twelve = cards("Done, 12 files"), more = md("Done, 12 files").locator(".more"); t.check(await twelve.count() === 4 && await more.innerText() === "Show 8 more", "twelve: four and a button"); await show('.filecard:has-text("month-02")', "twelve");
    await more.scrollIntoViewIfNeeded(); const top = () => twelve.first().evaluate((x) => x.getBoundingClientRect().top), was = await top(); await more.click(); await t.settle(200); t.check(await twelve.count() === 12 && Math.abs(await top() - was) < 2, "the others come below, and nothing moves"); await t.snap("all-twelve"); await more.click(); await t.settle(200); t.check(await twelve.count() === 4 && await more.innerText() === "Show 8 more", "Show less");
    t.check(!await at("#log :is(td, th, li, p) .filecard").count(), "no card inside a cell, a list or a sentence"); t.check(await at("#log .table + .filespot").count() === 1, "it stands right below the table");
    t.check(await at("#log ul + .setspot + .filespot").count() === 1, "after the pictures of the same list"); await show('.filecard:has-text("numbers.xlsx")', "with-a-picture");
    t.check(await cards("The slides are in").locator("button:has-text('Open')").count() === 1 && await cards("The report is ready").locator("button:has-text('Open')").count() === 1, "Open only for a type that Hwee can show");
    // The links of the text: each has its own words.
    const said = await links("Start with src/data.ts"); t.check(said.join("|") === ["src/data.ts", "a.ts", "data.ts", "a.ts", "the server", "src/server.ts:120-140", "src/init.py", "my rules", `${home}/logs/old-build.log`, "index.ts", "the plan"].join("|"), `the links: ${said.join("|")}`);
    t.check(!await cards("Start with src/data.ts").count(), "code gets no card"); t.check(await md("Start with").locator('a[href="https://example.com/a.ts"]').innerText() === "a.ts on the web", "a name inside another link stays"); t.check(!await md("Start with").locator("pre .doclink").count(), "no link in a command");
    t.check(await md("Start with").locator("a").evaluateAll((all) => all.every((a) => a.classList.contains("doclink") || (a as HTMLAnchorElement).origin !== location.origin)), "no link goes to an address of Hwee"); t.check(await md("Start with").getByText("the notes").evaluate((e) => e.localName === "span" && !e.closest("a") && !e.querySelector("a")), "a name that the server does not know is plain words");
    await show('#log td:has-text("The source of")', "links"); await fits("#log .filespot", "the conversation");
    // A tap on each kind. The panel beside the conversation or the window has the full path.
    const tap = async (words: string) => { await quiet(t); await md("Start with").locator(`.doclink:text-is("${words}")`).first().click(); await t.settle(200); }, inside = () => at(`${where} .panel`).innerText();
    await tap("the server"); await t.snap("a-file"); t.check((await inside()).includes(`${home}/src/server.ts`) && await at(`${where} a.copy:has-text("Download")`).count() === 1, "size, path and Download"); await fits(where, "a file"); await shut(t);
    await tap(`${home}/logs/old-build.log`); await t.snap("gone"); t.check((await inside()).includes("File not found") && (await inside()).includes(`${home}/logs/old-build.log`), "gone: it says so, with the path"); await fits(where, "gone"); await at(`${where} .copy`).click(); t.check(await t.page.evaluate(() => navigator.clipboard.readText()) === `${home}/logs/old-build.log`, "Copy gives the path"); await shut(t);
    await tap("the plan"); t.check((await inside()).includes("/x/gone.md"), "the same behind a Markdown link"); await shut(t);
    await tap("index.ts"); await t.snap("choose"); t.check((await at(`${where} .choices button`).allInnerTexts()).sort().join() === [`${home}/packages/a-long-name-of-a-package/src/index.ts`, `${home}/packages/cart/index.ts`].join(), "both files, with their full path"); await fits(where, "choose");
    await at(`${where} .choices button`).first().click(); await t.settle(200); t.check((await inside()).includes("/index.ts"), "the chosen one opens"); await at(`${where} button:has-text("Back")`).click(); await t.settle(200); t.check(await at(`${where} .choices button`).count() === 2, "Back goes to the choice"); await shut(t);
    await tap("my rules"); t.check(/\/file\?profile=acme&file=[0-9a-f]{16}&line=5$/.test(t.fx.log.at(-1)!) && await at(`${where} .panel .md`).count() === 1, "a Markdown file opens as Markdown, by its ID"); await shut(t);
    const keys = md("Start with").locator(".withkeys"); t.check(await keys.locator("svg").count() === 1 && !await keys.evaluate((e) => Boolean(e.closest("a"))), "a file with keys: plain words with a lock"); await keys.scrollIntoViewIfNeeded(); await quiet(t); await keys.click(); await t.settle(100); t.check(await toast() === KEYS_SAY, await toast()); await t.snap("keys");
    await quiet(t); await keys.focus(); await t.key("Enter"); t.check(await toast() === KEYS_SAY, "the same with the keyboard"); await quiet(t);
    for (const s of [".withkeys", ".doclink", ".doclink.gone", ".filecard button", ".filecard a.copy", ".cardset > .more"]) t.check(await at(`#log ${s}`).first().evaluate((e: HTMLElement) => { e.focus({ preventScroll: true }); const { outlineStyle, outlineWidth } = getComputedStyle(e); return document.activeElement === e && outlineStyle === "solid" && parseFloat(outlineWidth) >= 2; }), `${s}: you see the focus`);
    // Two paths in a block, and one of 200 letters.
    t.check(await cards("Two packages").count() === 3 && (await links("Two packages")).join("|") === [`${home}/dist/app.zip`, `${home}/dist/site.tgz`, long].join("|"), `a block of paths: ${(await links("Two packages")).join("|")}`); await show('.filecard:has-text("archive")', "long-path");
    t.check(await at(".filecard code").evaluateAll((all) => all.every((x) => x.scrollWidth <= x.clientWidth && getComputedStyle(x).textOverflow !== "ellipsis")), "no path is cut off");
    const last = cards("Two packages").last(); await last.locator('button:has-text("Copy path")').click(); t.check(await t.page.evaluate(() => navigator.clipboard.readText()) === long, "the full path is copied");
    // The download: with an ID, never a path. When the server refuses, you read its words and get no file.
    const letter = cards("all five files").nth(2), down = letter.locator('a.copy:has-text("Download")'); await down.scrollIntoViewIfNeeded(); const [file] = await Promise.all([t.page.waitForEvent("download"), down.click()]); t.check(file.suggestedFilename() === "báo cáo 50%.docx" && readFileSync(await file.path()).equals(BYTES), "the file is saved with its name");
    const asked = t.fx.log.findLast((l) => l.includes("/download"))!; t.check(/\/download\?profile=acme&file=[0-9a-f]{16}$/.test(asked), `only an ID: ${asked}`);
    // You go to another page before the server answers. The file still comes.
    await quiet(t); t.fx.hold = /\/download\?/; await down.click(); await t.go("#/"); t.check(!await at("#log").count(), "you left"); const late = t.page.waitForEvent("download").then((d) => d.suggestedFilename(), () => "none"); t.fx.release(); await t.settle(300); t.check(await late === "báo cáo 50%.docx", `a download that you left: ${await late}`); await t.go(session(ID.idle)); await t.settle(400); await down.scrollIntoViewIfNeeded();
    t.fx.fail(`GET /api/sessions/${ID.idle}/download`, "The disk does not answer. Try again.", 503); let saved = 0; t.page.on("download", () => { saved++; }); await quiet(t); await down.click(); await t.settle(300); t.check(await toast() === "The disk does not answer. Try again." && !saved, `a refusal: ${await toast()}, ${saved} files`); await t.snap("refused");
  },
  /** The list of the files comes late, or an answer is new, or the disk does not say everything. What you read does not move. */
  async filesLate(t) {
    const { items: full, disk, gallery } = data.fileTalk(), items = [...data.emptyTalk, ...full], talk = items.slice(0, -2), at = (s: string) => t.page.locator(s), end = () => t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight; }), asked = () => t.fx.log.filter((l) => l.includes("/files?profile")).length;
    const late = async (then?: () => Promise<void>) => { t.fx.hold = /\/files\?profile/; await t.go("#/"); await t.go(session(ID.idle)); t.check(await at("#log.waits").count() === 1, "it waits for the cards"); await t.settle(400); t.check(!await at("#log.waits").count() && !await at(".filecard").count(), "but not for long"); await then?.(); await t.settle(600); t.fx.release(); await t.settle(100); };
    t.fx.snapshot[ID.idle] = { items }; t.fx.files[ID.idle] = data.filesIn(items, disk); t.fx.galleries[ID.idle] = gallery;
    await late(); t.check(await at(".filecard").count() > 10 && await end() < 2, `you stay at the end: ${await end()} px`); await t.snap("at-the-end");
    // You read the middle. Cards come above it and below it.
    const line = at('#log p:has-text("Each one has the same columns.")'), top = () => line.evaluate((e) => e.getBoundingClientRect().top); let was = 0;
    await late(async () => { await line.evaluate((e) => e.scrollIntoView({ block: "start" })); await t.settle(); was = await top(); }); t.check(Math.abs(await top() - was) < 2, `what you read stays: ${was} to ${await top()}`); await t.snap("in-the-middle");
    // A new answer: no link while Claude writes, and its card after the second look.
    t.fx.snapshot[ID.idle] = { items: talk }; t.fx.files[ID.idle] = data.filesIn(talk, disk); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400);
    const words = "The new one is `out/new.pdf`, made by src/a.ts. My notes are in docs/my-notes.md.", next: Item = { kind: "text", uuid: "f9", text: words }, n = asked(); t.fx.send(ID.idle, { type: "status", status: "busy" }, { type: "delta", text: words }); await t.settle(100); t.check(await at("#partial").innerText() === words.replaceAll("`", "") && !await at("#partial a").count(), "no link while Claude writes"); await t.snap("writes");
    t.fx.send(ID.idle, { type: "item", item: next }); await t.settle(700); t.check(asked() === n + 1 && !await at(".filecard:has-text('new.pdf')").count(), `the first look is too early: ${asked() - n}`); t.fx.files[ID.idle] = data.filesIn([...talk, next], disk); await t.settle(1600);
    t.check(asked() === n + 2 && await at(".filecard:has-text('new.pdf')").count() === 1 && await at("#log .doclink:text-is('src/a.ts')").count() === 1, `the second look has it: ${asked() - n}`); t.check(await end() < 2, "and you stay at the end"); await t.settle(5000); t.check(asked() === n + 2, "no third look"); await t.snap("new-answer");
    // The disk did not answer for every path: nothing is said to be gone.
    t.fx.files[ID.idle] = { ...data.filesIn(items, disk), whole: false }; t.fx.snapshot[ID.idle] = { items }; await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400); t.check(!await at("#log .gone").count() && await at("#log .filecard").count() > 10, "a disk that does not answer: no name is gone");
    t.fx.fail(`GET /api/sessions/${ID.idle}/files`, "It does not answer.", 500); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(100); t.check(!await at("#log.waits").count() && !await at(".filecard").count(), "without the list: plain words, and no wait"); await t.snap("no-list");
  },
  /** A link in an answer never leads to an address of Hwee, however it is written. Only a full address does: somebody can write one on purpose. */
  async filesLinks(t) {
    await t.go(); const origin = new URL(t.page.url()).origin, { items, disk } = data.fileTalk(origin), md = t.page.locator('#log .md:has-text("Some odd links")'); t.fx.snapshot[ID.idle] = { items }; t.fx.files[ID.idle] = data.filesIn(items, disk);
    await t.go(session(ID.idle)); await t.settle(400); t.check(await md.count() === 1, "the conversation is there");
    const all = await md.evaluate((e) => [...e.querySelectorAll("*")].flatMap((x) => ["href", "xlink:href"].flatMap((k) => (x.hasAttribute(k) && !x.matches(".doclink, .filecard *") ? [`${x.localName} ${x.textContent}`] : [])))); t.check(all.join("|") === "a this session|a the web|a a letter", `the links: ${all.join("|")}`);
    t.check(await md.locator(".doclink:text-is('out/raw.zip')").count() === 1 && await md.locator(".filespot .filecard").count() === 1 && (await md.innerText()).includes("The pack is out/raw.zip and it is new."), "words after raw HTML have a link and a card too");
    const words = await md.locator("p").first().innerText(); t.check(words === "Some odd links: one, two, three, four, five, six, seven, eight, nine, this session, the web and a letter. See readme.md.", words); await md.evaluate((e) => e.scrollIntoView({ block: "center" })); await t.snap("odd");
  },
  /** The list of the files changes while the conversation is open: each time the text looks as if you just opened it, and what you read stays. */
  async filesChange(t) {
    const { items, disk, gallery } = data.fileTalk(), of = (...ids: string[]) => items.filter((i) => "uuid" in i && ids.includes(i.uuid!)), home = "/home/me/dev/shop", letter = `${home}/out/báo cáo 50%.docx`, sheet = `${home}/out/orders.xlsx`, init = `${home}/src/__init__.py`;
    const at = (s: string) => t.page.locator(s), without = (...paths: string[]) => Object.fromEntries(Object.entries(disk).filter(([p]) => !paths.includes(p))), later = { size: 23_000, minutes: 0, later: true as const }, wait = async () => { await t.settle(200); };
    const states = { file: disk, later: { ...disk, [sheet]: later, [init]: later }, keys: { ...disk, [letter]: "keys" as const, [sheet]: "keys" as const, [init]: "keys" as const }, gone: without(letter, sheet, init), nothing: null };
    /** The text as it stands in the page, and in how many pieces. The answer of the server comes when Claude is ready. */
    const html = () => at("#log .md").evaluateAll((all) => all.map((e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n = 0; while (w.nextNode()) n++; return `${n} ${e.innerHTML}`; }).join("\n")), end = () => t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight; });
    const list = (now: object | null, talk: Item[]) => { const all = data.filesIn(talk, (now ?? {}) as typeof disk); t.fx.files[ID.idle] = now ? all : { ...all, files: [], named: {} }; }, give = async (now: object | null, talk: Item[]) => { list(now, talk); t.fx.send(ID.idle, { type: "status", status: "busy" }); await t.settle(); const [got] = await Promise.all([t.page.waitForResponse(/\/files\?profile/), t.fx.send(ID.idle, { type: "status", status: "idle" })]); await got.finished(); /* `settle` only knows that the server sent it */ await wait(); };
    // At the end of the conversation.
    let talk = [...of("u0", "f0"), ...of("u5", "f5"), ...of("u2", "f2")]; t.fx.snapshot[ID.idle] = { items: talk }; const fresh: Record<string, string> = {};
    for (const [name, now] of Object.entries(states)) { list(now, talk); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400); fresh[name] = await html(); }
    t.check(new Set(Object.values(fresh)).size === 5 && !fresh.nothing.includes("doclink"), "five states that differ");
    for (const name of ["file", "later", "keys", "gone", "file", "nothing", "gone", "later", "file"] as const) { await give(states[name], talk); t.check(await html() === fresh[name], `to "${name}": as if you just opened it`); t.check(await end() < 2, `to "${name}": you stay at the end`); if (name === "keys") t.check(await at("#log .withkeys").evaluateAll((all) => all.length === 4 && all.every((e) => { const words = document.createRange(); words.selectNodeContents(e); words.setStartAfter(e.querySelector("i")!); return e.querySelector("svg")!.getBoundingClientRect().bottom > words.getClientRects()[0].top; })), "each lock stands beside its words"); if (name !== "file" && name !== "nothing") await t.snap(`end-${name}`); }
    // You read the cards. They are the last part of their answer, and its words are above the screen. Once more as in Safari, where the browser does not help to keep the place.
    const five = of("f2").map((i) => ({ ...i, text: (i as { text: string }).text.replace(/\n\nRead the letter first\.$/, "") })) as Item[], csv = `${home}/out/orders.csv`, slides = `${home}/out/slides.pptx`, card = (name: string) => at(`.filecard[aria-label="${name}"]`), read = async (x: Locator) => { await x.evaluate((e) => { const l = document.querySelector("#log")!; l.scrollTop += e.getBoundingClientRect().top - l.getBoundingClientRect().top - 4; }); await t.settle(); }; t.fx.galleries[ID.idle] = gallery;
    for (const safari of [false, true]) {
      talk = [...data.emptyTalk, ...of("u5", "f5", "u2"), ...five, ...of("u3", "f3", "u4", "f4", "u6", "f6")]; t.fx.snapshot[ID.idle] = { items: talk }; list(disk, talk); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400); let n = 0;
      if (safari) await t.page.evaluate(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync("#log { overflow-anchor: none !important; }"); document.adoptedStyleSheets.push(sheet); });
      const top = (x: Locator) => x.evaluate((e) => e.getBoundingClientRect().top), question = at('#log > *:has-text("One file for each month")').first(), below = at('#log p:has-text("Each one has the same columns.")');
      const xlsx = card("orders.xlsx"), docx = card("báo cáo 50%.docx"), first = card("orders.csv");
      for (const [name, reads, now, stays] of [["the one above is changed", xlsx, { ...disk, [csv]: later }, xlsx], ["this one is changed", xlsx, { ...disk, [csv]: later, [sheet]: later }, xlsx], ["the one above has keys", xlsx, { ...disk, [csv]: "keys" }, xlsx], ["it is back", xlsx, disk, xlsx], ["the one above is gone", xlsx, without(csv), xlsx], ["all are back", xlsx, disk, xlsx], ["the one you read is gone", xlsx, without(sheet), docx], ["it is back below the first", first, disk, first], ["the one you read has keys", xlsx, { ...disk, [sheet]: "keys" }, docx], ["and is back", docx, disk, docx], ["the last one is gone, the others are above the screen", card("slides.pptx"), without(slides), question], ["it is back while you read what is below", question, disk, question], ["two above the text below are gone", below, without(csv, sheet), below], ["they are back above the text below", below, disk, below]] as const) {
        await read(reads); const was = await top(stays), next: Item = { kind: "text", uuid: `z${++n}`, text: `The new one is \`out/z${n}.csv\`.` }; talk = [...talk, next]; t.fx.send(ID.idle, { type: "item", item: next }); await give({ ...now, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`${home}/out/z${i + 1}.csv`, {}])) }, talk);
        const is = await top(stays), what = `${safari ? "as in Safari, " : ""}${name}`; t.check(Math.abs(is - was) < 2, `${what}: you still read the same, moved ${Math.round(is - was)} px`); t.check(await card(`z${n}.csv`).count() === 1, `${what}: the new answer has its card`); if (!safari && n < 4) await t.snap(`read-${n}`);
      }
    }
    await give(null, talk); t.check(!await at(".filecard, #log .doclink:not([data-path])").count(), "all cards go while you read them"); await give(disk, talk); t.check(await card("orders.xlsx").count() === 1, "and come back");
    // The place cannot be measured, for a reason that nobody thought of: all is drawn, and the console says it.
    await read(card("orders.xlsx")); await t.page.evaluate(() => { const w = window as any, real = Element.prototype.getBoundingClientRect; w.said = []; addEventListener("unhandledrejection", (e) => { w.said.push(e.reason.message); e.preventDefault(); }); Element.prototype.getBoundingClientRect = function () { if (this.matches(".md") && !w.said.length) throw new Error("made up"); return real.call(this); }; });
    await give({ ...disk, [sheet]: later }, talk); t.check((await card("orders.xlsx").innerText()).includes("Changed later"), "drawn also when the place cannot be measured"); t.check(await t.page.evaluate(() => (window as any).said.join()) === "made up", "and the error is not hidden");
    // Twelve cards stay open, or closed, as you left them.
    const twelve = at('#log .md:has-text("Done, 12 files") .filecard'), more = at('#log .md:has-text("Done, 12 files") .more'), march = `${home}/out/month-03.csv`; await more.click(); await give({ ...disk, [march]: later }, talk); t.check(await twelve.count() === 12 && await more.innerText() === "Show less" && (await twelve.nth(2).innerText()).includes("Changed later"), `open stays open: ${await twelve.count()}`);
    await more.click(); await give(disk, talk); t.check(await twelve.count() === 4 && await more.innerText() === "Show 8 more", "closed stays closed");
  },
  /** At the public address no file opens, but a Markdown file does, as before. */
  async filesPublic(t) {
    const { items, disk } = data.fileTalk(), at = (s: string) => t.page.locator(s), says = "Turn on Tailscale on this device to open files."; t.fx.snapshot[ID.idle] = { items }; t.fx.files[ID.idle] = { ...data.filesIn(items, disk), open: false };
    await t.go(session(ID.idle)); await t.settle(400); t.check(await at(".filecard").count() > 10 && !await at('.filecard :is(a, button):has-text("Download")').count(), "no Download"); await at('.filecard:has-text("checkout-report")').evaluate((e) => e.scrollIntoView({ block: "center" })); await t.snap("cards");
    const tap = async (s: string) => { await quiet(t); await at(s).first().click(); await t.settle(100); }; for (const s of ['.filecard:has-text("checkout-report") button:has-text("Open")', '#log .doclink:text-is("src/data.ts")', '#log .doclink:text-is("/home/me/dev/shop/dist/app.zip")']) { await tap(s); t.check(await at("#toast").innerText() === says && !await at("dialog[open]").count(), `${s}: ${await at("#toast").innerText()}`); }
    await tap('#log .doclink:text-is("index.ts")'); t.check(await at("#toast").innerText() === says && !await at("dialog[open], #review .choices").count(), "two files with one name: it says so at once");
    await quiet(t); await at('#log .doclink:text-is("readme.md")').click(); await t.settle(100); t.check(await at(`${t.wide ? "#review" : "#dialog"} .choices button`).count() === 2, "two Markdown files: you can choose"); await shut(t); await tap('#log .doclink:text-is("src/data.ts")');
    await t.snap("a-tap"); await tap('#log .doclink:text-is("my rules")'); await t.settle(100); t.check(t.fx.log.at(-1)!.startsWith("GET /api/doc?"), "a Markdown file opens by the old way"); t.check(!t.fx.log.some((l) => /\/(download|file)\?/.test(l)), "nothing asks for a file of the session");
  },
  /** The app on the home screen of an iPhone, with a made-up browser: there Download is the share sheet. */
  async filesSheet(t) {
    if (!t.phone) return;
    const { items, disk } = data.fileTalk(), at = (s: string) => t.page.locator(s), safari = "This file cannot be saved here. Open Hwee in Safari to download it.", got = () => t.fx.log.filter((l) => l.includes("/download")).length, shared = () => t.page.evaluate(() => (window as any).shared.join()); t.fx.snapshot[ID.idle] = { items }; t.fx.files[ID.idle] = data.filesIn(items, disk);
    await t.page.addInitScript(() => { const w = window as any; w.shared = []; w.takes = true; const put = (k: string, value: unknown) => Object.defineProperty(navigator, k, { value, configurable: true }); put("standalone", true); put("canShare", () => w.takes); put("share", async ({ files }: { files: File[] }) => { w.shared.push(`${files[0].name} ${files[0].size}`); }); });
    await t.go(session(ID.idle)); await t.settle(400); const tap = async (name: string) => { await quiet(t); await at(`.filecard:has-text("${name}") button:has-text("Download")`).click(); await t.settle(200); }, says = () => at("#toast").innerText();
    await tap("all-pages.zip"); t.check(await says() === safari && got() === 0, `over 100 MB: ${await says()}, ${got()} requests`); await t.snap("too-large");
    await tap("orders.csv"); t.check(await shared() === `orders.csv ${BYTES.length}` && got() === 1, `the sheet gets the file: ${await shared()}`);
    await t.page.evaluate(() => { (window as any).takes = false; }); await tap("orders.xlsx"); t.check(await says() === safari && await shared() === `orders.csv ${BYTES.length}`, "a type that the sheet does not take");
    t.fx.fail(`GET /api/sessions/${ID.idle}/download`, "The disk does not answer. Try again.", 503); await tap("slides.pptx"); t.check(await says() === "The disk does not answer. Try again.", `a refusal: ${await says()}`);
  },
  /** What a tap on a file shows: code with its lines, a long log, a table, Markdown, and what cannot be shown. */
  async reader(t) {
    const home = "/home/me/dev/shop", at = (s: string) => t.page.locator(s), where = t.wide ? "#review" : "#dialog", box = `${where} .filebox`, KEY = `GET /api/sessions/${ID.idle}/file`, MB = 1_000_000;
    const code = Array.from({ length: 300 }, (_, i) => (i === 118 ? "" : i === 119 ? "\tconst price = \"120 €\"; // the line of the answer" : i % 9 ? `export const value${i + 1} = total(${i}, "a text");` : `/** Part ${i / 9 + 1}: ${"what it does, in many words that go on and on. ".repeat(3)}*/`)).join("\r\n") + "\r\n";
    const log = (from: number, n: number) => Array.from({ length: n }, (_, i) => `2026-12-28 14:${String(i % 60).padStart(2, "0")}:07 INFO  worker-${from + i} finished the order ${from + i} in ${i % 90} ms${i % 7 ? "" : ` and then ${"it waited for the next one, ".repeat(4)}`}`).join("\n") + "\n";
    const html = '<!doctype html>\n<script>window.ran = 1</script>\n<img src="x" onerror="window.ran = 2">\n<h1>Hello</h1>\n', table = `name;price;note\n"Lee; Anna";1,5;"two\nlines"\nBo;2;${"a long note, ".repeat(12)}\n${"Ann;3;ok\n".repeat(1200)}`, json = `{"a":[${"\"some words\",1234567,".repeat(47_000)}0]}`;
    const records = Array.from({ length: 211 }, (_, i) => `{"id":${i}${Array.from({ length: 48 }, (_, k) => `,"field${k}":"some words ${k}","n${k}":${k * 37}`).join("")}}`).join("\n") + "\n";
    const short = Array.from({ length: 200_000 }, (_, i) => i % 10).join("\n"), odd = "one \u202Edesrever\u202C two\n\u2066left open\nשלום 5\nlast";
    type Answer = Partial<Omit<FileText, "path">>;
    const all: Record<string, { size?: number; says: (line: number) => Answer }> = {
      "src/server.ts": { says: (line) => ({ text: code, line: Math.min(line, 300) }) },
      "logs/app.log": { size: 4_100_000, says: (line) => (line === 48211 ? { text: log(47_000, 3000), first: 47_000, before: 2.4 * MB, end: log(80_000, 900), left: 0.7 * MB, line } : line === 900_000 ? { text: log(1, 900), end: log(80_000, 900), left: 3.1 * MB, line: "far" } : line === 77 ? { text: log(1, 900), end: log(80_000, 900), left: 3.1 * MB, line: 0 } : line === 81_000 ? { text: log(79_000, 7000), first: 79_000, before: 3.2 * MB, line } : { text: log(1, 900), end: log(80_000, 900), left: 3.1 * MB }) },
      "out/orders.csv": { size: 48_000, says: (line) => ({ text: table, line: Math.min(line, 1204) }) }, "site/x.html": { says: () => ({ text: html }) }, "docs/rules.md": { says: () => ({ text: "# The rules\n\nBe kind. See [the end](#the-end).\n\n## The end\n\nDone." }) }, "docs/all.md": { size: 1_200_000, says: () => ({ text: "# All\n".repeat(900), end: "# Last\n".repeat(20), left: 200_000 }) },
      "bin/tool.bin": { size: 2_345_678, says: () => ({ text: null }) }, "data/one-line.json": { size: json.length, says: (line) => ({ text: json, line: Math.min(line, 1) }) }, "data/records.jsonl": { size: records.length, says: () => ({ text: records }) }, "out/one-row.csv": { says: () => ({ text: "1,".repeat(50_000) }) }, "data/short.txt": { size: short.length, says: () => ({ text: short }) }, "docs/odd.txt": { says: () => ({ text: odd }) }, "docs/empty.txt": { size: 0, says: () => ({ text: "" }) }, "out/report.pdf": { size: REPORT.length, says: () => ({ text: null }) },
      [`packages/${"a-folder-with-a-long-name/".repeat(6)}index.ts`]: { says: () => ({ text: "const a = 1;\n" }) },
    };
    const names = ["src/server.ts:120", "src/server.ts", "src/server.ts:999", "data/one-line.json:5", "out/orders.csv:5000", "logs/app.log", "logs/app.log:48211", "logs/app.log:900000", "logs/app.log:81000", "logs/app.log:77", "out/orders.csv", "out/orders.csv:3", ...Object.keys(all).slice(3)], items: Item[] = [{ kind: "user", uuid: "u1", text: "What is new?" }, { kind: "tool", id: "t1", name: "Bash", summary: "ls", detail: "ls" }, { kind: "text", uuid: "r1", text: `These files:\n\n${names.map((n) => `- [${n}](<${home}/${n}>)`).join("\n")}\n\nThe other \`index.ts\` too.` }];
    const files = data.filesIn(items, Object.fromEntries([...Object.entries(all).map(([p, { size }]) => [`${home}/${p}`, { size }]), [`${home}/cart/index.ts`, {}]]));
    t.fx.snapshot[ID.idle] = { items }; t.fx.files[ID.idle] = files;
    const answer = (_: unknown, url: URL): FileText => { const f = files.files.find((x) => x.id === url.searchParams.get("file"))!, line = Number(url.searchParams.get("line") ?? 0); return { path: f.path, size: f.size, changed: f.changed, text: "const a = 1;\n", first: 1, end: null, before: 0, left: 0, line: 0, ...all[f.path.slice(home.length + 1)]?.says(line) }; };
    t.fx.on.set(KEY, answer);
    const link = (name: string) => at(`#log .doclink:text-is("${name}")`).first(), row = (n: number) => at(`${box} [data-n="${n}"]`), button = (name: string) => at(`${where} .panel button:has-text("${name}")`), pressed = async (name: string) => await button(name).getAttribute("aria-pressed") === "true", asks = () => t.fx.log.filter((l) => l.includes("/file?")), panelSays = () => at(`${where} .panel`).innerText();
    const tap = async (name: string) => { await quiet(t); await link(name).scrollIntoViewIfNeeded(); await link(name).click(); await t.settle(200); }, press = async (name: string) => { await button(name).click(); await t.settle(200); };
    /** How far below the top of the box a line stands. Null: it is not in sight. */
    const inSight = (n: number) => row(n).evaluate((x) => { const r = x.getBoundingClientRect(), b = x.closest(".filebox")!.getBoundingClientRect(); return r.height > 0 && r.top >= b.top && r.top < b.bottom && b.bottom <= innerHeight + 1 ? Math.round(r.top - b.top) : null; }, undefined, { timeout: 1000 }).catch(() => null);
    const topLine = () => at(box).evaluate((b) => Number([...b.querySelectorAll<HTMLElement>("[data-n]")].find((x) => x.getBoundingClientRect().bottom > b.getBoundingClientRect().top + 1)?.dataset.n)), scroll = async (by: number | "end") => { await at(box).evaluate((b, by) => { b.scrollTop = by === "end" ? b.scrollHeight : b.scrollTop + by; }, by); await t.page.waitForFunction((s) => { const b = document.querySelector(s)!, all = b.getBoundingClientRect(); return [...b.querySelectorAll(".rows.plain")].every((x) => { const r = x.getBoundingClientRect(); return r.bottom <= all.top || r.top >= all.bottom; }); }, box); await t.settle(100); };
    /** What is too small for a finger, or wider than the panel. */
    const fits = async (what: string) => {
      const bad = await t.page.evaluate(([s, phone]) => { const p = document.querySelector<HTMLElement>(`${s} .panel`)!, all = p.getBoundingClientRect(); return [p.scrollWidth > p.clientWidth && "the panel is too wide", document.documentElement.scrollWidth > innerWidth && "the page is too wide", phone && (Math.round(all.width) !== innerWidth || Math.round(document.querySelector("#dialog")!.getBoundingClientRect().height) !== innerHeight) && "it does not fill the phone",
        ...[...document.querySelectorAll<HTMLElement>(`${s} :is(button, a.copy)`)].filter((b) => b.getClientRects().length).flatMap((b) => { const r = b.getBoundingClientRect(), n = b.innerText || b.ariaLabel; return [phone && r.height < 44 && `"${n}" is ${r.height} px high`, (r.right > innerWidth + 1 || r.left < 0) && `"${n}" is cut off`]; })].filter(Boolean); }, [where, t.phone] as const);
      t.check(!bad.length, `${what}: ${bad.join(", ")}`);
    };
    await t.go(session(ID.idle)); await t.settle(400);

    // A name with a line: it is marked and in sight, and only an ID goes to the server.
    await tap("src/server.ts:120"); await at(`${box} .c-word`).first().waitFor(); await t.settle(100); await t.snap("code-line");
    t.check(/\/file\?profile=acme&file=[0-9a-f]{16}&line=120$/.test(asks().at(-1)!), `only an ID: ${asks().at(-1)}`); t.check(await inSight(120) !== null && await at(`${box} .marked`).count() === 1 && await row(120).evaluate((x) => x.classList.contains("marked")), `line 120 is marked and in sight: ${await inSight(120)}`);
    t.check(await row(120).evaluate((x) => x.textContent!.trim().startsWith("const price") && getComputedStyle(x, "::before").content.startsWith('"120"')), "its number stands beside it");
    await fits("code"); const says = await panelSays(); t.check([`${home}/src/server.ts`, "14 KB", "changed 5m ago", "Download"].every((x) => says.includes(x)), `the head: ${says.slice(0, 200)}`); await at(`${where} .fullpath .copy`).click(); t.check(await t.page.evaluate(() => navigator.clipboard.readText()) === `${home}/src/server.ts`, "Copy gives the full path");
    // What you mark and copy is the text alone, with its empty line.
    await at(box).evaluate((b) => { const r = document.createRange(), of = (n: number) => b.querySelector(`[data-n="${n}"]`)!; r.setStartBefore(of(118).firstChild!); r.setEndAfter(of(121).lastChild!); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); }); await t.page.keyboard.press("Control+c"); const copied = await t.page.evaluate(() => navigator.clipboard.readText()), want = code.split("\r\n").slice(117, 121).join("\n"); t.check(copied.replace(/\n$/, "") === want, `copied without numbers: ${JSON.stringify(copied)}`); await t.page.evaluate(() => getSelection()!.removeAllRanges());
    // Long lines.
    const wide = () => at(box).evaluate((b) => b.scrollWidth > b.clientWidth); t.check(await pressed("Wrap lines") === t.phone && await wide() === !t.phone, "long lines wrap only on a phone"); await scroll(-1e6); for (const n of [1, 2]) { await press("Wrap lines"); t.check(await topLine() === 1, `at the start you stay at the start: press ${n}, line ${await topLine()}`); } await scroll(900); const top = await topLine(); await press("Wrap lines"); t.check(await pressed("Wrap lines") === !t.phone && await wide() === t.phone, "a press changes that"); t.check(Math.abs(await topLine() - top) <= 1, `you stay at your line: ${top}, now ${await topLine()}`); await t.snap("other-wrap");
    if (t.phone) { await at(box).evaluate((b) => { b.scrollLeft = 200; }); t.check(await row(await topLine() + 3).evaluate((x) => { const n = x.getBoundingClientRect(), b = x.closest(".filebox")!.getBoundingClientRect(); return n.left < b.left && getComputedStyle(x, "::before").position === "sticky"; }), "the numbers stay when you go to the right"); }
    await shut(t); await tap("src/server.ts"); t.check(await pressed("Wrap lines") === !t.phone, "it is remembered"); t.check(!asks().at(-1)!.includes("line=") && !await at(`${box} .marked`).count() && await topLine() === 1, "without a line: from the start"); await press("Wrap lines"); await scroll("end"); t.check(await inSight(300) !== null && !await row(301).count(), "it goes to the last line, and the line end behind it starts no new one"); await shut(t);

    // A long log: two parts, and a line of words where something is left out.
    const cut = (mb: string) => `${mb} MB are not shown. Download has all of it.`, cuts = () => at(`${box} .cut`).allInnerTexts();
    await tap("logs/app.log"); t.check((await cuts()).join() === cut("3.1"), `what is left out: ${await cuts()}`); await t.snap("log"); await at(`${box} .cut`).evaluate((x) => x.scrollIntoView({ block: "center" })); await t.settle(100); await t.snap("log-cut"); t.check(await at(`${box} .cut ~ * [data-n], ${box} .cut ~ [data-n]`).count() === 0, "no numbers after it");
    await scroll("end"); await t.snap("log-end"); t.check((await at(box).innerText()).trimEnd().endsWith("in 89 ms") && await at(box).evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight < 2), "the end of the log"); await fits("a log"); await shut(t);
    await tap("logs/app.log:48211"); t.check((await cuts()).join("|") === [cut("2.4"), cut("0.7").replace("0.7 MB", "700 KB")].join("|") && await inSight(48_211) !== null, `the part around a line: ${await cuts()}, ${await inSight(48_211)}`); await t.snap("log-line"); t.check(await at(`${box} [data-n="46999"]`).count() === 0 && await at(box).evaluate((b) => { b.scrollTop = 0; return b.querySelector(".cut")!.getBoundingClientRect().top >= b.getBoundingClientRect().top; }), "the first gap stands above the text"); await t.settle(100); await t.settle(100); t.check(await topLine() === 47_000, `the numbers begin at the first line: ${await topLine()}`); await shut(t);
    await tap("logs/app.log:81000"); t.check((await cuts()).join() === cut("3.2") && await inSight(81_000) !== null, "a part that goes to the end has one gap"); await scroll("end"); t.check(await inSight(85_999) !== null, "with numbers to the last line"); await shut(t);
    await tap("logs/app.log:900000"); t.check((await panelSays()).includes("Line 900000 is too far into this file to show it.") && !await at(`${box} .marked`).count(), "too far"); await t.snap("too-far"); await shut(t);
    await tap("logs/app.log:77"); t.check((await panelSays()).includes("The text around line 77 cannot be shown.") && !await at(`${box} .marked`).count(), "a line that cannot be shown"); await shut(t);

    // A line after the end: nothing is marked, you see the end, and the words stand where you see them.
    for (const [name, words, last] of [["src/server.ts:999", "This file has only 300 lines.", 300], ["out/orders.csv:5000", "This file has only 1,204 lines.", 1204], ["data/one-line.json:5", "This file has only 1 line.", 1]] as const) {
      await tap(name); const note = await at(`${where} .panel .cut`).first().evaluate((x) => { const r = x.getBoundingClientRect(); return [(x as HTMLElement).innerText, document.elementFromPoint(r.left + 40, r.top + r.height / 2)?.closest(".cut") === x].join(); }, undefined, { timeout: 1000 }).catch(() => "nothing");
      t.check(note === `${words},true` && !await at(`${box} .marked`).count() && await inSight(last) !== null, `${name}: ${note}, line ${last} at ${await inSight(last)}`); if (last === 300) { await t.snap("after-the-end"); await fits("a line after the end"); } await shut(t);
    }

    // A table.
    await tap("out/orders.csv"); await t.snap("table"); const cells = (n: number) => at(`${box} tr`).nth(n).locator("th, td").allInnerTexts(); t.check((await cells(0)).join("|") === "name|price|note" && (await cells(1)).join("|") === "Lee; Anna|1,5|two\nlines", `the first rows: ${await cells(0)}, ${await cells(1)}`); t.check(await at(`${box} tr`).count() === 1000 && (await panelSays()).includes("The first 1,000 rows"), `${await at(`${box} tr`).count()} rows`); await fits("a table");
    await at(box).focus(); await t.page.keyboard.press("PageDown"); await t.page.keyboard.press("PageDown"); await new Promise((r) => setTimeout(r, 400)); await t.settle(100); t.check(await at(box).evaluate((b) => b.scrollTop > 100 && Math.abs(b.querySelector("th")!.getBoundingClientRect().top - b.getBoundingClientRect().top) < 2), "the keyboard scrolls it, and the head stays"); await t.snap("table-below");
    t.check(!await pressed("Show source") && !await button("Wrap lines").count(), "it starts as a table"); await press("Show source"); t.check(await pressed("Show source") && await at(`${box} table`).count() === 0 && (await row(1).innerText()).trim() === "name;price;note", "the source"); await t.snap("table-source"); await press("Show source"); t.check(await at(`${box} table`).count() === 1, "and back"); await shut(t);
    await tap("out/orders.csv:3"); t.check(await pressed("Show source"), "a line of a table shows in its source"); await shut(t);
    await tap("out/one-row.csv"); t.check(!await at(`${box} table`).count() && await row(1).count() === 1 && !await button("Show source").count(), "a table of too many columns shows as text"); await shut(t);

    // Nothing in a file runs.
    await tap("site/x.html"); t.check((await at(box).innerText()).includes("<script>window.ran = 1</script>") && !await at(`${box} :is(img, h1, script)`).count(), "HTML shows its source"); await t.snap("html"); const [file] = await Promise.all([t.page.waitForEvent("download"), at(`${where} .panel a.copy:has-text("Download")`).click()]); t.check(file.suggestedFilename() === "x.html" && await t.page.evaluate(() => (window as any).ran) === undefined, "nothing in it runs, also after Download"); await shut(t);

    // Markdown, and all that has no view.
    await tap("docs/rules.md"); t.check(asks().at(-1)!.includes(`file=${data.fileId(`${home}/docs/rules.md`)}`) && await at(`${where} .panel .md h1`).innerText() === "The rules" && await at(`${where} .panel a.copy:has-text("Download")`).count() === 1, "a Markdown file, with Download"); await t.snap("markdown"); await fits("Markdown"); await press("Show source"); t.check((await row(1).innerText()).trim() === "# The rules" && await pressed("Show source"), "its source"); await press("Copy all"); t.check((await t.page.evaluate(() => navigator.clipboard.readText())).startsWith("# The rules\n\nBe kind"), "Copy all"); await shut(t);
    await tap("docs/all.md"); t.check(!await at(`${where} .panel .md`).count() && await row(1).count() === 1 && (await cuts()).length === 1 && !await button("Show source").count(), "over 1 MB it is text"); await shut(t);
    { const had = asks().length; await tap("out/report.pdf"); for (let i = 0; i < 50 && !await at(`${where} .page:not(.loading) .textLayer .endOfContent`).count(); i++) await t.settle(100); /* it draws with the clock, which stands still here */ await quiet(t); await t.snap("pdf"); const now = await panelSays(); t.check(["4 KB", "changed 5m ago", `${home}/out/report.pdf`, "1 of 4", "Download"].every((x) => now.includes(x)) && asks().length === had, `a PDF shows its pages: ${now}`); await fits("a PDF"); await shut(t); }
    { const name = "bin/tool.bin", had = asks().length; await tap(name); await t.snap("binary"); const now = await panelSays(); t.check(["2.3 MB", "changed 5m ago", `${home}/${name}`, "Download", "Hwee cannot show this file. Download it to open it in another app."].every((x) => now.includes(x)), `${name}: ${now}`); t.check(asks().length - had === 1, `${name}: it is asked for`); await fits(name); await shut(t); }
    await tap("docs/empty.txt"); t.check((await panelSays()).includes("This file is empty.") && !await at(`${box} [data-n]`).count(), "an empty file"); await shut(t);
    await tap("docs/odd.txt"); t.check(await at(`${box} [data-n]`).evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.n).join()) === "1,2,3,4" && await row(4).evaluate((x) => { const r = document.createRange(); r.selectNodeContents(x.firstChild!); return r.getBoundingClientRect().left - x.getBoundingClientRect().left < 80; }), "letters that change the direction stay in their line"); await t.snap("directions"); await shut(t);
    await tap(names.at(-1)!); await fits("a path of 200 letters"); t.check((await at(`${where} .fullpath code`).innerText()).replace(/\s/g, "") === `${home}/${names.at(-1)}`, "the whole path"); await t.snap("long-path"); await shut(t);

    // Back goes to where you came from: the choice between two files, or on a phone the conversation.
    await tap("index.ts"); await t.settle(200); await at(`${where} .choices button`).first().click(); await t.settle(200); await press("Back"); t.check(await at(`${where} .choices button`).count() === 2, "Back goes to the choice"); await shut(t);
    await tap("src/server.ts"); t.check(await button("Back").count() === (t.phone ? 1 : 0), "Back only where the file takes the whole screen"); if (t.phone) { await press("Back"); t.check(!await at("dialog[open]").count(), "Back goes to the conversation"); } else await shut(t);

    // The server refuses: its words, and a second try only when that can help.
    for (const [status, words] of [[403, "This file can hold keys, so Hwee does not show it."], [404, "This file is not there any more, or Claude did not name it in this session."], [503, "The disk does not answer. Try again."]] as const) { t.fx.fail(KEY, words, status); await tap("src/server.ts:120"); t.check((await panelSays()).includes(words) && await button("Try again").count() === (status === 503 ? 1 : 0), `${status}: ${await panelSays()}`); if (status === 503) { await t.snap("refused"); await fits("a refusal"); } else await shut(t); }
    t.fx.on.set(KEY, answer); await press("Try again"); t.check(await inSight(120) !== null && !(await panelSays()).includes("The disk does not answer"), "Try again shows the file, at its line"); await shut(t);

    // An answer that comes late belongs to what you left.
    const slow = async (name: string) => { t.fx.hold = new RegExp(`file=${data.fileId(`${home}/${name}`)}`); await tap(name); t.check((await panelSays()).includes("Loading…") && (await panelSays()).includes(`${home}/${name}`), "while it loads you see which file it is"); }, late = async () => { t.fx.release(); await t.settle(300); };
    await slow("site/x.html"); await shut(t); await late(); t.check(!await at(`${box}`).count() && !await at("dialog[open]").count(), "a closed panel stays closed");
    await slow("site/x.html"); if (!t.wide) await shut(t); await tap("src/server.ts"); await late(); t.check((await panelSays()).includes("export const value2") && !(await panelSays()).includes("window.ran"), "another file: the old answer does not show"); await shut(t);
    await slow("site/x.html"); await t.page.evaluate((to) => { location.hash = to; }, session(ID.bash)); await t.settle(300); await late(); t.check(!await at(box).count() && !(await at("body").innerText()).includes("window.ran"), "another session: the old answer does not show"); await t.go(session(ID.idle)); await t.settle(400);

    // Awkward files open fast, and the page answers. The clock of the page stands still, so this one is real.
    for (const [name, first] of [["data/one-line.json", 1], ["data/short.txt", 1]] as const) {
      const opens: number[] = [], answers: number[] = [];
      for (const again of [false, true]) {
        if (again) { await press("Wrap lines"); await shut(t); } // as the first time
        await quiet(t); await link(name).scrollIntoViewIfNeeded(); const from = performance.now(); await link(name).click(); await row(first).waitFor(); await t.page.evaluate(() => document.body.offsetHeight); opens.push(Math.round(performance.now() - from)); const was = await pressed("Wrap lines"), clicked = performance.now();
        await button("Wrap lines").click(); await at(`${where} button[aria-pressed="${!was}"]:has-text("Wrap lines")`).waitFor(); await t.page.evaluate(() => document.body.offsetHeight); answers.push(Math.round(performance.now() - clicked));
      }
      const opened = Math.min(...opens), answered = Math.min(...answers); t.check(opened < 1000 && answered < 1000, `${name}: open after ${opened} ms, and a click took ${answered} ms`); await t.settle(200); await scroll("end"); t.check(await at(box).evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight < 2), `${name}: its end`); if (name === "data/short.txt") t.check(await inSight(200_000) !== null, "its last line has its number"); await press("Wrap lines"); await shut(t);
    }
    // Long records in colours are very many pieces, so only those near the screen are drawn. The colours stay when the lines wrap.
    await quiet(t); await tap("data/records.jsonl"); await at(`${box} .c-text`).first().waitFor(); const groups = await at(`${box} .rows`).evaluateAll((all) => all.map((x) => x.textContent!.length)), pieces = await at(`${box} [class^="c-"]`).count();
    t.check(Math.max(...groups) <= 20_000 && pieces < 20_000, `long records: ${pieces} pieces, and groups of up to ${Math.max(...groups)} letters`);
    for (const n of [1, 2]) { const left = await button("Wrap lines").evaluate(async (b, s) => { (b as HTMLElement).click(); for (let i = 0; i < 9; i++) await null; return document.querySelectorAll(`${s} .c-text`).length; }, box); t.check(left > 0, `the colours stay when the lines wrap: press ${n}, ${left} pieces`); await t.settle(200); }
    // Deep inside a wrapped line, then the lines wrap no longer: the line is one row high now, and you still see it.
    if (!await pressed("Wrap lines")) await press("Wrap lines"); await scroll(-1e9); while (!await row(39).count()) await scroll(600);
    await at(box).evaluate((b) => { const r = b.querySelector('[data-n="39"]')!.getBoundingClientRect(); b.scrollTop += r.top - b.getBoundingClientRect().top + r.height * 0.7; }); await t.settle(200); t.check(await topLine() === 39, `deep inside line 39: ${await topLine()}`);
    await press("Wrap lines"); const below = await row(39).evaluate((x) => x.getBoundingClientRect().top - x.closest(".filebox")!.getBoundingClientRect().top); t.check(below > -1 && below < 100 && await topLine() === 39, `you stay at your line when it no longer wraps: line ${await topLine()} is first, line 39 at ${below}`);
    const closing = await faster(async () => {
      if (!await at(box).count()) { await tap("data/records.jsonl"); await at(`${box} .c-text`).first().waitFor(); while (!await row(39).count()) await scroll(600); }
      const from = performance.now(); await shut(t); await t.page.evaluate(() => document.body.offsetHeight); return Math.round(performance.now() - from);
    }); t.check(closing < 1000, `closing takes ${closing} ms`);
  },
  /** Pictures, videos and sound in the answer: one, a few, twenty, a tall one, a missing one, and a name of two files. */
  async pictures(t) {
    const { items, gallery } = data.pictures; t.fx.snapshot[ID.idle] = { items }; t.fx.galleries[ID.idle] = gallery;
    const set = (uuid: string) => t.page.locator(`#log .shown:has([data-piece*="${uuid}"])`), at = (s: string) => t.page.locator(s), loaded = () => t.page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>("#log .pic img")].filter((x) => { const b = x.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; }).every((x) => x.complete && x.naturalWidth > 0));
    const show = async (s: string, name: string) => { await at(s).first().evaluate((e) => e.scrollIntoView({ block: "center" })); await t.settle(); await loaded(); await t.snap(name); };
    await t.go(session(ID.idle)); await loaded(); await t.snap("opens");
    t.check(await t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight < 2; }), "it opens at the end");
    // What each answer shows.
    const banner = set("banner"), phones = set("phone-home"), table = set("out-home-1280"), last = set("checkout-1280");
    t.check(await banner.locator(".pic").count() === 1, "one picture"); await show('[data-piece*="banner"]', "one");
    t.check(await phones.locator(".pic").count() === 6 && await phones.locator(".more").innerText() === "Show all 20", "twenty: the first six, and a button to all"); await show('[data-piece*="phone-cart"]', "twenty");
    t.check(await table.locator(".pic").count() === 6 && await table.locator(".more").innerText() === "Show 3 more", "nine: the first six"); t.check(!await at("#log td .shown, #log p .shown").count(), "no picture inside a cell or a sentence"); await show('[data-piece*="out-home-1280"]', "table");
    await show('[data-piece*="checkout-1280"]', "shapes");
    // Nothing is cut, unless it is a tall page, and nothing is wider than the conversation.
    const bad = await t.page.evaluate(() => { const l = document.querySelector("#log")!; return [l.scrollWidth > l.clientWidth && "the conversation is too wide", ...[...document.querySelectorAll<HTMLElement>("#log .pic > button:not(.tall)")].map((b) => { const i = b.querySelector("img"); if (!i?.naturalWidth) return ""; const box = b.getBoundingClientRect(), off = Math.abs(box.width / box.height - i.naturalWidth / i.naturalHeight) / (i.naturalWidth / i.naturalHeight); return off > .03 ? `${b.title} has another shape: ${box.width} × ${box.height}` : box.width < 80 ? `${b.title} is ${box.width} px wide` : ""; })].filter(Boolean); }); t.check(!bad.length, bad.join(", "));
    t.check(await last.locator(".tall").count() === 1 && (await last.locator(".tall").innerText()).includes("Tall page"), "a tall page says so");
    // Full paths, on the page and copied.
    t.check(await banner.locator(".fullpath code").innerText() === "/home/me/dev/shop/out/banner-1600x300.png", "one file: its full path"); t.check(await phones.locator(".fullpath code").innerText() === "/home/me/dev/shop/out/", "many files: their full folder");
    t.check(await at("#log .fullpath code").evaluateAll((all) => all.every((x) => x.scrollWidth <= x.clientWidth && getComputedStyle(x).textOverflow !== "ellipsis")), "no path is cut off");
    await banner.locator(".fullpath .copy").click(); t.check(await t.page.evaluate(() => navigator.clipboard.readText()) === "/home/me/dev/shop/out/banner-1600x300.png", "the full path is copied");
    // More of them: what you look at stays at its place.
    const more = table.locator(".more"), top = () => table.locator(".pic").first().evaluate((x) => x.getBoundingClientRect().top); await more.scrollIntoViewIfNeeded(); const was = await top(); await more.click(); await t.settle(200); t.check(await table.locator(".pic").count() === 9 && Math.abs(await top() - was) < 2, "the other three come below, and nothing moves"); await loaded(); await t.snap("more");
    await more.click(); await t.settle(200); t.check(await table.locator(".pic").count() === 6, "Show less");
    // A file that is gone, and a name of two files.
    const lost = at("#log .lost"); t.check(await lost.count() === 2, `two of them cannot show, not ${await lost.count()}`); await lost.first().evaluate((e) => e.scrollIntoView({ block: "center" })); await loaded(); await t.snap("lost");
    await t.click('#log .lost:has-text("logo.png")'); await t.snap("choose"); t.check(await at("#dialog .choices button, #review .choices button").count() === 2, "both files, with their full path"); await t.click('.choices.fullnames button >> nth=1'); await t.settle(200); t.check(await at("#viewer[open]").count() === 1, "the chosen one opens"); await t.key("Escape"); await shut(t);
    // The large view goes through the pictures of this set, also those that do not show yet.
    await phones.locator(".pic button").nth(1).evaluate((e) => (e as HTMLElement).click()); await t.settle(250); await t.page.waitForFunction(() => document.querySelector<HTMLImageElement>("#viewer .area img")?.naturalWidth === 390); await t.snap("large");
    const count = () => at("#viewer .place").innerText(), percent = () => at("#viewer small.nearer").textContent(); t.check(await count() === "2 of 20", `its place: ${await count()}`); await t.key("ArrowRight", "ArrowRight"); t.check(await count() === "4 of 20", "the arrow keys go on");
    // The next one of the same size shows the same part.
    if (!t.phone) { await t.key("+", "+", "+"); const zoom = await percent(); await t.click('#viewer [aria-label="Next"]'); await t.settle(200); t.check(await count() === "5 of 20" && await percent() === zoom, `the next picture keeps the size: ${zoom}, ${await percent()}`); await t.snap("compare"); }
    await t.click('#viewer button:has-text("Go to the answer")'); await t.settle(300); t.check(!await at("dialog[open]").count(), "it closes");
    // A saved copy, a link in a sentence, a video and a sound.
    await t.click('#log .doclink:has-text("old-800x600")'); await t.settle(200); t.check((await at("#viewer .bigfoot").innerText()).includes("Saved copy"), "it says that this is a copy"); await t.snap("copy"); await t.key("Escape");
    await t.click('#log .doclink:has-text("the whole way")'); await t.settle(200); t.check(await at("#viewer video.player").count() === 1, "a link opens the same video"); await t.snap("video"); await t.key("Escape");
    t.check(await at("#log .heard audio").count() === 1, "a sound plays in the answer");
    // Over another window: Esc closes only the picture.
    await menu(t); await t.page.evaluate(() => (document.querySelector('#log [data-piece*="banner"] button') as HTMLElement).click()); await t.settle(200); await t.key("ArrowRight", "Escape"); await t.settle(200); t.check(await at("#dialog[open]").count() === 1 && !await at("#viewer[open]").count(), "Esc closes the picture, not the window below it"); await t.key("Escape"); await t.settle(200);
    if (t.wide) { await open(t, "diff"); await t.settle(200); await t.page.evaluate(() => (document.querySelector('#log [data-piece*="banner"] button') as HTMLElement).click()); await t.settle(200); await t.key("Escape"); await t.settle(200); t.check(await at("#review").isVisible() && !await at("#viewer[open]").count(), "and not the panel beside it"); }
  },
  /** The list of the pictures comes late, or never. What you read does not move. */
  async picturesLate(t) {
    const { items, gallery } = data.pictures, long = { kind: "text", uuid: "x9", text: "A line of text. ".repeat(400) }, path = `GET /api/sessions/${ID.idle}/gallery`; t.fx.snapshot[ID.idle] = { items: [...items, long] };
    await t.go(session(ID.idle)); await t.settle(400); t.check(!await t.page.locator("#log.waits").count(), "it does not wait for long");
    // You read the end, and an answer above it gets its pictures.
    t.fx.galleries[ID.idle] = gallery; const line = () => t.page.locator('#log .md:has-text("A line of text.")').last().evaluate((e) => e.getBoundingClientRect().bottom), was = await line();
    t.fx.send(ID.idle, { type: "item", item: { kind: "text", uuid: "x10", text: "One more: `out/home-1280x800.png`." } }); await t.settle(700); await t.settle(100); t.check(await t.page.locator("#log .pic").count() > 0, "the pictures come"); 
    t.check(await t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight < 2; }), `you stay at the end (${was} to ${await line()})`); await t.snap("came");
    t.fx.fail(path, "It does not answer.", 500); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400); t.check(await t.page.locator("#log .doclink").count() > 0 && !await t.page.locator("#log.waits").count(), "without the list there are links, as before"); await t.snap("no-list");
  },
  /** Pictures, videos and sound that can hold keys: a name with a lock, and no tile. Next to them all others are as before. */
  async picturesKeys(t) {
    const shut = [".ssh/pic-390x844.png", ".ssh/film.webm", ".aws/voice.wav", ".ssh/one-800x600.png", ".ssh/two-800x600.png"], fine = ["out/home-1280x800.png", "out/cart-1280x800.png"], group = (keys: boolean) => data.galleryOf([{ id: 1, text: "Which pictures are there?", at: data.NOW, pieces: [...shut.map((p) => data.piece(p, keys ? { show: "keys", file: null, width: 0, height: 0 } : {})), ...fine.map((p) => data.piece(p))] }], { k1: [...shut, ...fine] });
    const items: Item[] = [{ kind: "user", uuid: "u1", text: "Which pictures are there?" }, { kind: "text", uuid: "k1", text: `The first is \`${shut[0]}\` and the [film](${shut[1]}).\n\n![The page before](${shut[3]})\n\n| Page | File |\n|---|---|\n| Sound | ${shut[2]} |\n| Home | \`${fine[0]}\` |\n\n![The cart](${fine[1]})\n\n![The other page](${shut[4]})\n\nThat is all.` }, { kind: "user", uuid: "u2", text: "Thank you" }, { kind: "text", uuid: "k2", text: "A line of text. ".repeat(400) }];
    const at = (s: string) => t.page.locator(s), md = at('#log .md:has-text("The first is")'), locks = md.locator(".withkeys"), toast = () => at("#toast").innerText(), give = async (keys: boolean) => { t.fx.galleries[ID.idle] = group(keys); t.fx.send(ID.idle, { type: "item", item: { kind: "text", uuid: `more${++n}`, text: "See `out/home-1280x800.png`." } }); await t.settle(900); }; let n = 0;
    t.fx.snapshot[ID.idle] = { items }; t.fx.galleries[ID.idle] = group(true);
    await t.go(session(ID.idle)); await t.settle(400); await md.evaluate((e) => e.scrollIntoView({ block: "start" })); await t.settle(200); await t.snap("locks");
    t.check((await locks.allInnerTexts()).join("|") === `${shut[0]}|film|[Image: The page before]|${shut[2]}|[Image: The other page]`, (await locks.allInnerTexts()).join("|")); t.check(await locks.locator("svg").count() === 5, "each has its lock");
    t.check(await at("#log .pic").count() === 2 && !await at("#log .heard, #log .lost, #log .gone").count(), "a tile only for the two others, and nothing is called gone"); t.check((await md.locator("a.doclink:visible").allInnerTexts()).join() === fine[0], "the others are links as before");
    t.check(!t.fx.log.some((l: string) => /\.ssh|\.aws/.test(decodeURIComponent(l))), "the page asks for none of them");
    for (let i = 0; i < 5; i++) { await quiet(t); await locks.nth(i).click(); await t.settle(100); t.check(await toast() === KEYS_SAY, `${i}: ${await toast()}`); if (!i) await t.snap("says-why"); }
    await quiet(t); await locks.nth(0).focus(); await t.key("Tab"); t.check(await locks.nth(1).evaluate((e) => document.activeElement === e && getComputedStyle(e).outlineStyle === "solid"), "the next one gets the focus, and you see it"); await t.key("Enter"); await t.settle(100); t.check(await toast() === KEYS_SAY && !await at("dialog[open]").count() && t.page.url().includes(ID.idle), "the same with the keyboard");
    // What a name means can change, in both ways. What you read does not move.
    const line = () => at('#log .md:has-text("A line of text.")').first().evaluate((e) => e.getBoundingClientRect().top); await at('#log .md:has-text("A line of text.")').first().evaluate((e) => { e.scrollIntoView({ block: "start" }); document.querySelector("#log")!.scrollTop += 40; }); await t.settle(300); let was = await line();
    await give(false); t.check(!await locks.count() && !await md.locator("a > svg").count() && await md.locator("a.doclink").count() === 7 && await md.locator("a:not([href])").count() === 0 && await md.locator("[role=button]").count() === 0, "now they are links like all others"); t.check(await md.locator(".pic").count() === 6 && await md.locator(".heard").count() === 1, "with their tiles"); t.check(Math.abs(await line() - was) < 2, `nothing moves: ${was} to ${await line()}`); was = await line();
    await md.locator('a.doclink:has-text("film")').evaluate((e) => (e as HTMLElement).click()); await t.settle(200); t.check(await at("#viewer[open]").count() === 1, "and a tap opens it"); await t.key("Escape"); await t.settle(200);
    await give(true); t.check(await locks.count() === 5 && await locks.locator("svg").count() === 5 && await md.locator(".pic").count() === 2, "and back again"); t.check(Math.abs(await line() - was) < 2, `nothing moves: ${was} to ${await line()}`);
  },
  /** The same pictures in the sidebar and in a panel of their own, in groups. */
  async gallery(t) {
    const { items, gallery } = data.pictures, where = t.wide ? "#review" : "#dialog", at = (s: string) => t.page.locator(`${where} ${s}`); t.fx.snapshot[ID.prs] = { items }; t.fx.galleries[ID.prs] = gallery; t.fx.results[ID.prs] = data.results;
    const loaded = () => t.page.waitForFunction((w) => [...document.querySelectorAll<HTMLImageElement>(`${w} .pic img`)].filter((x) => { const b = x.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; }).every((x) => x.complete && x.naturalWidth > 0), where);
    if (t.wide) await t.page.setViewportSize({ width: 1360, height: t.size.height });
    await t.go(session(ID.prs)); await t.settle(400);
    if (t.phone) await menu(t, "Details"); else if (!t.wide) await t.click("#views [data-kind=side]");
    await t.settle(200); await loaded(); await t.snap("sidebar");
    t.check((await at(".asked1").innerText()).startsWith("Show me the new checkout page"), "the newest pictures say which message they are for"); t.check(await at(".pic").count() === 4, "four of them");
    await t.click(`${where} [data-go="pictures"]`); await t.settle(200); await loaded(); await t.snap("for-you");
    const tab = async (name: string) => { await t.click(`${where} .tab:has-text("${name}")`); await t.settle(200); await loaded(); };
    t.check(await at(".req").count() === 4, "four messages, four groups"); t.check(await at(".req .heard, .req .pic").count() > 0 && !(await at(".gallery").innerText()).includes("Claude's checks"), "no checks among those for you");
    await tab("All"); await t.snap("all"); t.check((await at(".req").first().innerText()).includes("Claude's checks"), "the checks have a part of their own");
    // Large, through one group. Then back to the same place.
    await t.click(`${where} .req .pic button >> nth=0`); await t.settle(200); await t.snap("large"); t.check((await t.page.locator("#viewer .place").innerText()) === "1 of 9", await t.page.locator("#viewer .place").innerText()); await t.key("Escape"); await t.settle(200); t.check(await at(".gallery").count() === 1, "Esc goes back to the panel");
    const fold = at(".req h4 button").nth(1), folded = await fold.getAttribute("aria-expanded"); await fold.click(); await t.settle(200); await loaded(); t.check(await fold.getAttribute("aria-expanded") !== folded, "a group folds"); await t.snap("folded");
    await at("input[type=search]").fill("phone cart"); await t.settle(200); await loaded(); await t.snap("found"); t.check(await at(".pic").count() === 1, "it finds a picture by its name");
    // A tap on a group counts during a search too, and only for that search.
    const groups = () => at(".req h4 button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-expanded")).join()), search = async (words: string) => { await at("input[type=search]").fill(words); await t.settle(200); };
    await search(""); const before = await groups(); await search("phone cart"); await at(".req h4 button").click(); await t.settle(200); t.check(await groups() === "false" && !await at(".pic").count(), `a tap folds during a search: ${await groups()}`);
    await at(".req h4 button").click(); await t.settle(200); t.check(await groups() === "true" && await at(".pic").count() === 1, `and opens again: ${await groups()}`); await at(".req h4 button").click(); await search("cart"); t.check(!(await groups()).includes("false"), `other words open them again: ${await groups()}`);
    await at(".req h4 button").first().click(); await search(""); t.check(before.includes("false") && await groups() === before, `without words the groups are as before the search: ${before} and ${await groups()}`);
    await at("input[type=search]").fill("zzz"); await t.settle(200); t.check((await at(".gallery").innerText()).includes("No name matches."), "nothing found");
    // From the answer: to its group.
    if (t.wide) await t.key("Escape"); else await shut(t); await t.settle(200);
    await t.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#log .more")].find((b) => b.innerText.includes("20"))!.click()); await t.settle(300); await loaded(); await t.snap("group"); t.check(await at('[data-group="2"] .pic').count() === 20, "Show all goes to that group"); const line = await t.page.evaluate((w) => { const g = document.querySelector(`${w} [data-group="2"]`)!, p = document.querySelector(`${w} .gallery .dochead`)!.getBoundingClientRect(); const s = g.closest(".panel")!; return s.scrollHeight - s.scrollTop - s.clientHeight < 2 ? 0 : Math.round(g.getBoundingClientRect().top - p.bottom); }, where); t.check(line > -3 && line < 40, `the group is at the top, not at ${line} px`);
  },
  /** Deleting pictures of one session: you choose, a question in the same place, Undo. */
  async cleanup(t) {
    const { items } = data.pictures, gallery = structuredClone(data.pictures.gallery), where = t.wide ? "#review" : "#dialog", at = (s: string) => t.page.locator(`${where} ${s}`), click = (s: string) => t.click(`${where} ${s}`); t.fx.snapshot[ID.prs] = { items }; t.fx.galleries[ID.prs] = gallery;
    // Two checks are files, one of them is in Git. The others are only copies in the conversation.
    const checks = gallery.groups[0].pieces.filter((p) => !p.forYou); checks[0].file = { size: 1_200_000, changed: 1 }; checks[0].path = "/tmp/one.png"; checks[1].file = { size: 2_000, changed: 1 }; checks[1].path = "/home/me/dev/shop/logo2.png"; const [later, two] = gallery.groups[1].pieces.filter((p) => !p.forYou); for (const p of [later, two]) Object.assign(p, { kind: "image", show: "file", file: { size: 1_000, changed: 1 }, path: "/tmp/two.png" }); later.path = gallery.groups[0].pieces[0].path;
    t.fx.locks = { [checks[1].id]: "It is in Git.", [checks[2].id]: "It is only a copy in the conversation, so it takes no space of its own." };
    if (t.wide) await t.page.setViewportSize({ width: 1360, height: t.size.height });
    await t.go(session(ID.prs)); await t.settle(400); await t.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#log .more")].find((b) => b.innerText.includes("20"))!.click()); await t.settle(300);
    await click('.tab:has-text("All")'); await t.page.evaluate((w) => { document.querySelector(`${w} .gallery`)!.closest(".panel")!.scrollTop = 0; }, where); await click('.dochead button:has-text("Select")'); await t.settle(200); await t.snap("select");
    const bar = () => at(".pickbar").innerText(), first = at(".req").first(); t.check((await bar()).includes("Choose what to delete"), "nothing is chosen at first"); t.check(await at(".picktick input:checked").count() === 0, "no tick");
    t.check(await first.locator("span.picktick").count() === 3, `a lock on what has to stay: ${await first.locator("span.picktick").count()}`);
    await first.locator('button:has-text("Select the checks (1)")').click(); await t.settle(); t.check((await bar()).includes("1 file, 1.2 MB"), await bar()); await first.locator('.pic button[title*="checkout-390x844"]').click(); await t.settle(); t.check((await bar()).includes("2 files"), "a tap on a picture chooses it"); await t.snap("chosen");
    const locked = first.locator('.pic:has(span.picktick) button').first(); await locked.scrollIntoViewIfNeeded(); await locked.click(); await t.settle(200); t.check((await t.page.locator("#toast").innerText()).includes("has to stay"), "a lock says why"); await t.settle(5100);
    // Esc: first the question, then the choice, then the panel.
    await t.settle(600); await click('.pickbar .primary'); await t.settle(200); await t.snap("question"); t.check((await at(".asked").innerText()).includes("Delete 2 files, 1.4 MB? 1 of them is for you."), await at(".asked").innerText());
    await t.key("Escape"); await t.settle(200); t.check(!await at(".asked").count() && (await bar()).includes("2 files"), "Esc takes away only the question"); t.check(!t.fx.log.some((l) => l.includes("/clean ")), "nothing is deleted");
    await t.settle(600); await click('.pickbar .primary'); await t.settle(600); await click(".asked .primary"); await t.settle(400); await t.settle(100); await t.snap("deleted"); t.check(await t.page.evaluate(() => { const b = [...document.querySelectorAll(".outcome button")].find((x) => x.textContent === "Undo"), r = b?.getBoundingClientRect(); return Boolean(b && r && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))); }), "Undo is in view, with nothing over it"); await t.settle(500); t.check((await at(".outcome").innerText()).includes("2 files deleted"), "it says what happened");
    t.check(await at(".pic button[title*='checkout-390x844']").count() === 0, "it is no longer in the panel"); t.check(await t.page.locator('#log .lost:has-text("Deleted")').count() === 1, "the answer says that it is deleted");
    await click('.outcome button:has-text("Undo")'); await t.settle(400); await t.snap("undone"); t.check((await at(".outcome").innerText()).includes("2 files are back"), await at(".outcome").innerText()); t.check(await t.page.locator('#log .lost:has-text("Deleted")').count() === 0, "the answer shows it again");
    // Only a check goes. The answer stays as it is: its pictures show, so their links do not.
    const links = () => t.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#log a.doclink")].filter((a) => a.innerText.startsWith("[Image: ") && a.getClientRects().length).length), was = await links();
    await click('.dochead button:has-text("Select")'); await t.settle(200); await first.locator('button:has-text("Select the checks (1)")').click(); await t.settle(600); await click(".pickbar .primary"); await t.settle(600); await click(".asked .primary"); await t.settle(500); t.check((await at(".outcome").innerText()).includes("1 file deleted"), await at(".outcome").innerText()); t.check(await links() === was, `no link comes back: ${was}, now ${await links()}`); await t.settle(500); await click('.outcome button:has-text("Undo")'); await t.settle(400);
    // A check of another message that an answer shows: you can tick it, and the button does not.
    await click('.dochead button:has-text("Select")'); await t.settle(200); const second = await at(".req").nth(1).innerText(); t.check(second.includes("Select the checks (1)"), second); await t.key("Escape"); await t.settle(200); for (let i = 0; i < 2; i++) { await click('.dochead button:has-text("Select")'); await t.settle(200); await t.key("Escape"); await t.settle(200); } // Chrome lets a page stop "cancel" only once
    // One file, from the large view.
    await click('.dochead button:has-text("Select")'); await t.settle(200); await t.key("Escape"); await t.settle(200); t.check(await at(".gallery").count() === 1 && !await at(".pickbar").count(), "Esc ends the choice, and the panel stays");
    await click('.pic button[title*="checkout-1280x800"]'); await t.settle(200); await t.click('#viewer button:has-text("Delete")'); await t.snap("one"); await t.click("#viewer .deletes .primary"); await t.settle(400); t.check(!await t.page.locator("#viewer[open]").count(), "it closes"); await t.settle(5100);
    if (t.wide) await t.key("Escape"); else await shut(t); await t.settle(200);
    const lost = t.page.locator('#log .lost:has-text("Deleted")'); await lost.scrollIntoViewIfNeeded(); await lost.click(); await t.settle(200); await t.snap("gone"); await t.click('.does button:has-text("Put it back")'); await t.settle(400); t.check(!await lost.count(), "it is back from the answer too");
    // What the server keeps, it says.
    t.fx.locks[gallery.groups[0].pieces[0].id] = "Another open session uses it."; await t.page.evaluate(() => (document.querySelector('#log [data-piece*="checkout-1280"] button') as HTMLElement).click()); await t.settle(200); await t.click('#viewer button:has-text("Delete")'); await t.click("#viewer .deletes .primary"); await t.settle(300); t.check((await t.page.locator("#viewer .bigfoot").innerText()).includes("It stays. Another open session uses it."), "the reason shows"); await t.snap("stays");
  },
  /** The pictures of all sessions, and what you deleted, in the Server panel. */
  async cleanall(t) {
    t.fx.health = data.health(); await t.go("#/"); await t.click(METER); await t.settle(300); const at = (s: string) => t.page.locator(`.server ${s}`), row = at(".medias").first(); await row.scrollIntoViewIfNeeded(); await t.snap("row");
    await row.locator(".mini").click(); await t.settle(300); await t.snap("reads"); t.check((await row.innerText()).includes("Reading conversation"), "it says how far it is"); await t.settle(700); await t.settle(700); await t.settle(700);
    t.check((await row.innerText()).includes("All 22 sessions"), "all sessions with checks"); await row.scrollIntoViewIfNeeded(); await t.snap("list"); t.check(!await row.locator("input[type=checkbox]:checked").count(), "nothing is ticked"); t.check(await row.locator('.chips input:checked + span').innerText() === "Over 7 days", "the age that it starts with");
    await row.locator('.chips label:has-text("30 days")').click(); await t.settle(200); t.check((await row.innerText()).includes("All 19 sessions"), "older than 30 days: fewer");
    await row.locator('.chips label:has-text("7 days")').click(); await t.settle(200); await row.locator('.tick input').nth(0).check(); await row.locator('.tick input').nth(1).check(); await t.settle(600); await t.snap("ticked");
    await row.locator(".btn.primary").click(); await t.settle(200); await t.snap("question"); t.check((await row.locator(".asked").innerText()).includes("of 2 sessions"), "the question says how many"); await t.key("Escape"); await t.settle(200); t.check(await at("").count() !== 0 && !await row.locator(".asked").count(), "Esc takes away only the question");
    await t.settle(600); await row.locator(".btn.primary").click(); await t.settle(600); await row.locator(".asked .primary").click(); await t.settle(300); for (let i = 0; i < 4; i++) await t.settle(700); await t.snap("deleted"); t.check(await t.page.evaluate(() => { const b = [...document.querySelectorAll(".outcome button")].find((x) => x.textContent === "Undo"), r = b?.getBoundingClientRect(); return Boolean(b && r && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))); }), "Undo is in view, with nothing over it"); t.check((await row.innerText()).includes("214 pictures deleted, 149.8 MB."), "it says what happened"); t.check(t.fx.log.some((l) => l.startsWith("POST /api/allmedia/clean") && l.includes('"days":7') && l.includes('"stamp":"s1"')), "with the age and the list that you saw");
    const trash = at("li:has(> div > b:text-is('Recently deleted'))"); await trash.scrollIntoViewIfNeeded(); await trash.locator("summary").click(); await t.settle(200); await t.snap("trash"); t.check((await trash.innerText()).includes("214 files"), "what you deleted is here");
    await trash.locator(".mini").click(); await t.settle(200); t.check((await trash.locator(".asked").innerText()).includes("for good"), "Empty asks first"); await t.settle(600); await trash.locator(".asked .primary").click(); await t.settle(300); t.check((await trash.innerText()).includes("Emptied"), "it is empty"); await t.snap("emptied");
  },
  async panels(t) {
    if (t.phone) return;
    await t.go(session(ID.idle));
    await t.page.locator("#side .sep").focus(); await t.snap("line-focus"); await t.key("ArrowRight", "ArrowRight"); await t.snap("list-wider"); await t.key("Home"); await t.snap("list-smallest"); await t.page.locator("#side .sep").dblclick(); await t.snap("list-normal");
    const at = (await t.page.locator("#side .sep").boundingBox())!; await t.page.mouse.move(at.x + 4, 300); await t.page.mouse.down(); await t.page.mouse.move(at.x + 60, 300, { steps: 4 }); await t.snap("list-dragged"); await t.page.mouse.up();
    const now = (await t.page.locator("#side .sep").boundingBox())!; await t.page.mouse.move(now.x + 4, 300); await t.page.mouse.down(); await t.page.mouse.move(20, 300, { steps: 4 }); await t.page.mouse.up(); await t.snap("list-dragged-away");
    await t.click(".top .show"); await t.snap("list-back"); await t.click("#hide"); await t.snap("list-hidden"); await t.key("Control+b"); await t.snap("ctrl-b");
    await open(t, "diff"); await t.snap("review");
    if (t.wide) {
      await t.page.locator("#review > .sep").focus(); await t.key("ArrowLeft"); await t.snap("review-wider"); await t.key("End"); await t.snap("review-widest");
      await t.page.locator("#review .split > .sep").focus(); await t.key("ArrowRight"); await t.snap("tree-wider"); await t.key("Enter"); await t.snap("tree-hidden"); await t.click(".treeshow");
      await t.click(".top .show:visible, #hide:visible"); await t.snap("list-while-reviewing");
      await open(t, "page"); await t.snap("other-kind"); await open(t, "diff"); await open(t, "diff"); await t.snap("same-button-closes");
      await open(t, "diff"); await t.page.setViewportSize({ width: 1000, height: 800 }); await t.snap("too-narrow"); await t.page.setViewportSize({ width: t.size.width, height: t.size.height }); await open(t, "diff"); await t.page.locator("#log").click({ position: { x: 5, y: 5 } }); await t.key("Escape"); await t.snap("escape-closes-the-review");
      await open(t, "diff"); await t.page.locator("#review > .sep").focus(); await t.key("Enter"); await t.snap("enter-closes-the-review");
    }
  },
  /** The mark of the focus is for the keys. After the mouse or a finger there is none, also when the page itself moves the focus. */
  async focusMark(t) {
    const marked = () => t.page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => { const c = getComputedStyle(e); return e.getClientRects().length > 0 && c.opacity !== "0" && c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0 && !/, 0\)$/.test(c.outlineColor); }).map((e) => `${e.localName}.${e.className}`).join(", "));
    const none = async (what: string) => { const m = await marked(); t.check(!m, `no mark of the focus after ${what}, but: ${m}`); }, some = async (what: string) => t.check(await marked(), `a mark of the focus after ${what}`);
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "How?", uuid: "u1" }, { kind: "text", text: data.commands, uuid: "a1" }] };
    await t.go(session(ID.idle)); if (!t.phone) await t.page.locator(box).focus();
    await t.click('.runs button:has(span:text-is("Run")) >> nth=1'); t.check(await t.page.locator("#dialog[open] .actions").count(), "the window that asks is open"); await none("a click that opens a window"); await t.snap("window");
    await t.key("Tab"); await some("Tab in a window"); await t.key("Escape");
    await t.click("#topaction button"); await none("a click on the menu"); await t.click("#dialog .panelhead button"); await none("closing the menu with a click");
    await t.click("#topaction button"); await t.key("Escape"); await some("closing the menu with a key");
    if (t.phone) return;
    await t.click('#foot select[aria-label="Model"]'); await none("a click on a choice"); await t.key("Escape");
    await t.click("#topaction button"); await t.click("#dialog .panelhead button"); await t.key("Shift"); await none("Shift alone");
    if (t.wide) {
      const back = () => t.page.evaluate(() => document.activeElement?.matches("#views [data-kind=diff]"));
      await open(t, "diff"); await t.click("#review .panelhead button"); t.check(await back(), "the focus goes back when the panel closes with a click"); await none("closing the panel with a click");
      await open(t, "diff"); await t.page.locator("#review .panelhead button").focus(); await t.key("Enter"); await t.settle(300); t.check(await back(), "the focus goes back when the panel closes with Enter"); await some("closing the panel with Enter");
      await open(t, "diff"); await t.page.locator("#review .tree button").first().focus(); await t.key("Escape"); await t.settle(300); t.check(await back(), "the focus goes back when the panel closes with Esc");
      await open(t, "diff"); await t.page.locator(box).focus(); await t.key("Escape"); await t.settle(300); t.check(await t.page.locator(box).evaluate((e) => e === document.activeElement), "the cursor stays in the message box when the panel closes");
    }
    await t.go(); await t.click("#find"); await none("a click on Search"); await t.snap("search-by-mouse"); await t.click("#find"); await t.page.locator("#find").focus(); await t.key("Enter"); await some("opening Search with a key"); await t.snap("search-by-keys"); await t.key("Escape");
    const card = () => t.page.evaluate(() => getComputedStyle(document.querySelector("#list .card.picked")!).boxShadow !== "none");
    await t.page.locator("#list .card").nth(1).hover(); await t.click('#list .card .btn:text-is("Not now")'); t.check(!(await card()), "the chosen card has no edge after a click"); await t.snap("card-by-mouse");
    await t.key("ArrowDown"); t.check(await card(), "the chosen card has its edge after an arrow key"); await t.snap("card-by-keys");
  },
  async palette(t) {
    await t.go(); await t.key("Control+k"); await t.snap("home"); await t.page.keyboard.type("pr"); await t.snap("typed"); await t.page.keyboard.type("oject zz"); await t.snap("nothing"); await t.key("Control+k"); await t.snap("closed");
    await t.key("Control+k"); await t.page.keyboard.type("#41"); await t.key("Enter"); await t.snap("session-opened");
    await t.key("Control+k"); await t.snap("in-a-session"); await t.key("ArrowUp"); await t.snap("last"); await t.page.locator("#found [role=option]").nth(3).hover(); await t.snap("hover"); await t.page.keyboard.type("tasks"); await t.key("Enter"); await t.snap("tasks");
    await t.key("Control+k"); await t.page.keyboard.type("changes"); await t.key("Enter"); await t.snap("changes"); if (!t.wide) await shut(t);
    await t.key("Control+k"); await t.page.keyboard.type("switch"); await t.key("Enter"); t.check((await t.page.locator("#profile-name").textContent()) === "Private", "\"switch\" and Enter changes the profile"); await t.snap("switched");
    await t.key("Control+k"); await t.page.keyboard.type("saved prom"); await t.key("Enter"); await t.snap("saved-prompts"); await shut(t);
    await t.key("Control+k"); await t.page.keyboard.type("notif"); await t.key("Enter"); await t.snap("notifications");
  },
  async login(t) {
    t.fx.locked = true; await t.go(session(ID.idle)); await t.snap("login");
    t.fx.fail("POST /api/login", "That password is not correct.", 401); await t.page.locator("#main input").fill("x"); await t.click("#main button"); await t.snap("wrong");
    t.fx.on.clear(); t.fx.locked = false; await t.click("#main button"); await t.snap("logged-in"); t.check(await t.page.locator("#log .md").count() > 0, "the session opens after the login");
    t.fx.locked = true; await t.settle(5100); await t.snap("logged-out"); await t.settle(5100); await t.snap("asks-nothing");
    const text = () => t.page.locator("#main").innerText(), again = async (ways: typeof t.fx.ways) => { t.fx.ways = ways; await t.page.reload(); await t.settle(); };
    await again({ password: true, passkey: true }); await t.snap("both-ways"); t.check(await t.page.locator("#main button").count() === 2, "the password and the passkey");
    await again({ password: false, passkey: true }); await t.snap("public"); t.check(!(await t.page.locator("#main input").count()) && (await text()).includes("Log in with a passkey"), "a public address has no field for the password");
    await again({ password: false, passkey: false }); await t.snap("public-without-a-passkey"); t.check(!(await t.page.locator("#main button").count()) && /scan the code[^]*turn on Tailscale[^]*password/.test(await text()), "it says both ways to get in");
    t.fx.ways = { password: true, passkey: false }; await t.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await t.settle(); t.check(await t.page.locator("#main input").count() === 1, "back from Tailscale, the password is there without a new load");
    // The offer of a passkey: only after a login with the password, only on a device that can, and never again after your answer
    const offer = t.page.locator("#offer"), can = (yes: boolean) => t.page.evaluate((yes) => { PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(yes); }, yes);
    const enter = async (yes: boolean) => { t.fx.locked = true; await t.page.reload(); await t.settle(); await can(yes); t.fx.locked = false; await t.page.locator("#main input").fill("x"); await t.click("#main button"); await t.go("#/"); await t.settle(); };
    const news = () => t.fx.log.filter((l: string) => l.includes("/api/passkeys/new")).length;
    await enter(false); t.check(!(await offer.count()), "no offer on a device that cannot make one");
    t.fx.access = { ...t.fx.access, can: false }; await enter(true); t.check(!(await offer.count()), "no offer at an address where it cannot be added"); t.fx.access = { ...t.fx.access, can: true };
    await enter(true); t.check(await offer.count() === 1, "the offer after a login with the password"); await t.snap("offer");
    t.fx.fail("POST /api/passkeys/new", "The disk is full."); await t.click("#offer .primary"); await t.settle(); await t.snap("offer-fails"); t.check(await offer.count() === 1 && news() === 1, "an error keeps the offer"); t.fx.on.clear();
    await t.click("#offer .btn:not(.primary)"); await t.settle(); await t.snap("offer-ended"); t.check(!(await offer.count()), "Not now ends it");
    await enter(true); t.check(!(await offer.count()), "it does not ask again on this device");
  },
  /** The device in use logs itself out: a borrowed computer must not stay logged in for 90 days. */
  async logout(t) {
    await t.go("#/settings/security"); await t.click('.setbody button[aria-label="Log out this device"]'); await t.snap("asks"); t.check((await t.page.locator("#dialog").innerText()).includes("the password or a passkey"), "it says how to come back");
    await t.click("#dialog .primary"); await t.settle(); await t.snap("logged-out"); t.check(t.fx.log.some((l) => l.startsWith("POST /api/logout")) && await t.page.locator("#main input[type=password]").count() === 1, "the login page comes, and the server was told");
  },
  /** The link in Settings, and the page of the person who opens it. */
  async invite(t) {
    const body = t.page.locator(".setbody"), card = t.page.locator(".invite"), main = t.page.locator("#main"), asked = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/invite/${what}`));
    const ask = async (name: string) => { await t.click('.setbody button:text-matches("^(Invite a person|Make a new link)$")'); await t.page.locator("#dialog input").fill(name); };
    await t.go("#/settings/security"); await t.click('.setbody button:text-is("Invite a person")'); await t.snap("asks");
    t.check((await t.page.locator("#dialog").innerText()).includes("This person can run commands on this computer as you."), "the warning comes before the link"); t.check(!asked("new").length, "and no link is made yet");
    await t.page.locator("#dialog input").fill("Anna"); await t.click("#dialog .primary"); await t.page.waitForSelector(".qr"); await t.settle(300); await card.scrollIntoViewIfNeeded(); await t.snap("link");
    const link = await card.locator("code").innerText(), png = PNG.sync.read(await card.locator(".qr").screenshot());
    t.check(link.startsWith("https://box.example.ts.net/#/invite/"), "the link is there"); let read = ""; try { read = decodeQR(png); } catch (e) { read = (e as Error).message; } t.check(read === link, `a camera reads the same link: ${read}`);
    await t.click(".invite .command button"); t.check((await t.page.evaluate(() => navigator.clipboard.readText())) === link, "Copy gives the link"); t.check((await card.innerText()).includes("10 minutes left"), "the time that is left");
    t.fx.access.invite.left = 45_000; await t.settle(3100); t.check((await card.innerText()).includes("1 minute left"), "the time goes down by itself");
    await t.go("#/settings/look"); await t.go("#/settings/security"); await card.scrollIntoViewIfNeeded(); await t.snap("shown-once"); t.check(!await card.locator("code, .qr").count() && await card.count() === 1, "the link is shown only once, and you can still cancel it");
    await t.click('.invite button:text-is("Cancel the link")'); await t.snap("cancel-asks"); await t.click("#dialog .primary"); await t.settle(300); t.check(asked("cancel").length === 1 && !await card.count(), "cancelled"); await quiet(t);
    // Used: the card goes, and the passkey is in the list.
    t.fx.funnel = false; await ask("Anna"); await t.click("#dialog .primary"); await t.page.waitForSelector(".qr"); await t.settle(300); await card.scrollIntoViewIfNeeded(); await t.snap("funnel-is-off"); t.check((await card.innerText()).includes("Tailscale Funnel is off"), "it says that the link does not open from the internet");
    t.fx.access = { ...t.fx.access, invite: null, passkeys: [...t.fx.access.passkeys, { id: "k3", name: "Anna", invited: true, made: data.NOW, used: null, site: "" }], logins: [...t.fx.access.logins, { id: "l3", name: "Android, Chrome", passkey: true, key: "Anna", made: data.NOW, seen: data.NOW, here: false }] };
    await t.settle(3100); await t.snap("used"); t.check(!await card.count() && (await t.page.locator("#toast").innerText()) === "Anna added a passkey.", "you see at once that it is used"); t.check((await body.innerText()).includes('with the passkey "Anna"'), "the list of devices says whose passkey it was"); await quiet(t);
    t.fx.funnel = null; await ask("Bo"); t.fx.fail("POST /api/invite/new", "You have 20 passkeys. Remove one first."); await t.click("#dialog .primary"); await t.settle(300); await t.snap("no-room"); t.check(!await card.count(), "no link without room"); t.fx.on.clear(); await quiet(t);
    for (const [name, more] of [["on-the-internet", { open: true, can: false }], ["without-https", { open: false, can: false }]] as const) { t.fx.access = { ...t.fx.access, ...more }; await t.go("#/settings/look"); await t.go("#/settings/security"); await body.locator('h3:text-is("Invite a person")').scrollIntoViewIfNeeded(); await t.snap(name); t.check(!await body.locator('button:text-is("Invite a person")').count(), `${name}: no button`); }
    t.check((await body.innerText()).includes("a passkey works only with a name and https://"), "it says why");
    // The person. Nothing of Hwee is asked, and the address does not keep the secret.
    const token = "ab12".repeat(16), open = async (can = true) => { t.fx.locked = true; t.fx.log.length = 0; await t.page.goto("about:blank"); await t.page.addInitScript(`globalThis.PublicKeyCredential = ${can ? "class { static isUserVerifyingPlatformAuthenticatorAvailable() { return Promise.resolve(true); } }" : "undefined"}`); await t.go(`#/invite/${token}`); await t.settle(300); };
    const device = (does: string) => t.page.evaluate((does) => { const bytes = new Uint8Array([1, 2, 3]).buffer; navigator.credentials.create = () => (does === "cancels" ? Promise.reject(new DOMException("no", "NotAllowedError")) : Promise.resolve({ id: "AQID", rawId: bytes, type: "public-key", response: { clientDataJSON: bytes, attestationObject: bytes }, getClientExtensionResults: () => ({}) } as any)); }, does);
    await open(); await t.snap("page"); t.check(await t.page.evaluate(() => location.hash) === "#/", "the secret is not in the address"); t.check(t.fx.log.every((l) => l.startsWith("POST /api/invite/ask")), `nothing else is asked: ${t.fx.log.join(", ").slice(0, 200)}`); t.check(!t.fx.log.some((l) => l.split(" ")[1].includes(token)), "and it is in no address of a request");
    await device("cancels"); await t.click("#main .primary"); await t.settle(300); await t.snap("page-again"); t.check(!asked("add").length && await main.locator('button:text-is("Copy the link")').count() === 1, "after Cancel you can try again, or take the link to another browser"); await quiet(t);
    await t.click('#main button:text-is("Copy the link")'); t.check((await t.page.evaluate(() => navigator.clipboard.readText())).endsWith(`/#/invite/${token}`), "the copy has the whole link"); await quiet(t);
    await device("works"); t.fx.fail("POST /api/invite/add", "This passkey was not accepted. Try again.", 400); await t.click("#main .primary"); await t.settle(300); await t.snap("page-refused"); t.check(await main.locator('button:text-is("Add a passkey")').count() === 1, "an error keeps the button"); t.fx.on.clear(); await quiet(t);
    await t.click("#main .primary"); await t.settle(300); await t.snap("page-saved"); t.check(asked("add").length === 2 && (await main.innerText()).includes("Your passkey is saved"), "saved"); t.check(await main.locator('button:text-is("Log in with a passkey")').count() === 1, "then the normal login");
    // Opened in a tab where Hwee is open already.
    t.fx.fail("POST /api/invite/ask", "This link does not work.", 403); await t.page.evaluate((token) => { location.hash = `#/invite/${token}0`; }, token); await t.settle(300); await t.snap("page-dead"); t.check((await main.innerText()).includes("This link does not work") && !await main.locator('button:text-is("Add a passkey")').count(), "a dead link says so at once"); t.fx.on.clear();
    await open(false); await t.snap("page-no-passkeys"); t.check((await main.innerText()).includes("open it in Safari or Chrome") && !await main.locator('button:text-is("Add a passkey")').count(), "a browser without passkeys says where to go");
  },
  /** Your own Chromes in Settings, Security: connect one with a line, see it, remove it. */
  async chromes(t) {
    const body = t.page.locator(".setbody"), card = t.page.locator('[aria-label="Line for the extension"]'), asked = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/chromes/${what}`)).length, again = async () => { await t.go("#/settings/look"); await t.go("#/settings/security"); await body.locator('h3:text-is("Your own Chrome")').scrollIntoViewIfNeeded(); };
    const one = (id: string, name: string, on: boolean, old = false) => ({ id, name, on, old, made: data.NOW - 86_400_000 * 3, seen: data.NOW - (on ? 0 : 7_200_000) });
    await again(); await t.snap("none"); t.check(!await card.count(), "no line before you ask for one"); t.check(await body.locator('a:text-is("Download the extension")').isVisible() && (await body.locator('a:text-is("Download the extension")').getAttribute("href"))!.startsWith("https://github.com/"), "the steps for the extension are open, and its file comes from GitHub");
    await t.click('.setbody button:text-is("Connect a Chrome")'); await card.waitFor(); await card.scrollIntoViewIfNeeded(); await t.snap("line");
    const line = await card.locator("code").innerText(); await t.click('[aria-label="Line for the extension"] .command button'); t.check((await t.page.evaluate(() => navigator.clipboard.readText())) === line && line.includes("/#/chrome/"), "Copy gives the line"); t.check(await card.locator("[data-hwee-line]").getAttribute("data-hwee-line") === line, "the extension can read it from the page"); t.check((await card.innerText()).includes("5 minutes left"), "the time that is left"); await quiet(t);
    await again(); await card.scrollIntoViewIfNeeded(); await t.snap("shown-once"); t.check(!await card.locator("code").count() && await card.count() === 1, "the line is shown only once");
    await t.click('.setbody button:text-is("Cancel the line")'); await t.settle(300); t.check(asked("cancel") === 1 && !await card.count(), "cancelled");
    await t.click('.setbody button:text-is("Connect a Chrome")'); await card.waitFor(); t.fx.chromes = { ...t.fx.chromes, left: 0, chromes: [one("c1", "Mac, private", true)] }; await t.settle(2500); t.check(!await card.count() && (await t.page.locator("#toast").innerText()) === "Mac, private is connected.", "you see at once that it is used"); await quiet(t);
    t.fx.chromes = { ...t.fx.chromes, chromes: [one("c1", "Mac, private", true), one("c2", "Work computer with a long name of forty", false)] }; await again(); await t.snap("two"); t.check((await body.innerText()).includes("Connected now") && (await body.innerText()).includes("Not connected, last here"), "one is there, one is not"); t.check(!await body.locator('a:text-is("Download the extension")').isVisible(), "who has the extension does not see its steps");
    t.fx.chromes = { ...t.fx.chromes, chromes: [one("c1", "Mac, private", true, true), t.fx.chromes.chromes[1]] }; await again(); await t.snap("old-extension"); t.check((await body.innerText()).includes("There is a new version of its extension: 1.2.0") && await body.locator('a:text-is("Download the extension")').isVisible(), "an old extension is named, with the steps");
    await t.click('.setbody button[aria-label="Remove Mac, private"]'); await t.snap("remove-asks"); t.check(!asked("remove"), "it asks first"); await t.click("#dialog .primary"); await t.settle(300); t.check(asked("remove") === 1 && !(await body.innerText()).includes("Mac, private"), "removed"); await quiet(t);
    t.fx.fail("POST /api/chromes/new", "You have 10 Chromes. Remove one first."); await t.click('.setbody button:text-is("Connect a Chrome")'); await t.settle(300); await t.snap("no-room"); t.check(!await card.count(), "no line without room"); t.fx.on.clear(); await quiet(t);
    t.fx.chromes = { ...t.fx.chromes, open: true }; await again(); await t.snap("on-the-internet"); t.check(!await body.locator('button:text-is("Connect a Chrome")').count() && (await body.innerText()).includes("turn on Tailscale"), "not from the open internet");
  },
  /** Settings, Phone and devices, and the steps on the computer. Each step begins by itself when the one before it is there. */
  async phone(t) {
    const body = t.page.locator(".setbody"), text = () => body.innerText(), asked = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/phone/${what}`)).length, normal = t.fx.phone;
    const now = (tailscale: object, more: object = {}) => { t.fx.phone = { ...t.fx.phone, ...more, tailscale: { ...t.fx.phone.tailscale, ...tailscale } }; }, open = async () => { await t.go("#/settings/look"); await t.go("#/settings/phone"); };
    const big = () => body.locator("h3.headline").innerText(), step = async () => (await body.locator(".path .now, .path li.done:last-child").last().innerText()).replace(/\s+/g, " ");
    // Nothing is set up: the steps are there at once.
    now({ state: "none", account: "", network: "", name: "", way: "off", address: "", ends: null, peers: [] }, { tried: { ok: null, at: 0 }, devices: normal.devices.slice(0, 1), keys: 0 });
    await t.go(); const offer = t.page.locator("#phoneoffer"), big801 = t.size.width > 800; t.check(await offer.count() === (big801 ? 1 : 0), "the offer is only on a computer"); await t.snap("offer");
    if (big801) { await t.click('#phoneoffer button:text-is("Show me how")'); t.check(await t.page.evaluate(() => location.hash) === "#/settings/phone", "it opens the steps"); await t.go(); t.check(!await offer.count(), "the offer comes once"); }
    await open(); await t.snap("choose"); t.check(await big() === "Who can open the login page?", "the first question"); t.check((await body.locator(".ways button").nth(0).innerText()).includes("Recommended") && /More risk[^]*a mistake in Hwee is open to everybody/.test(await body.locator(".ways button").nth(1).innerText()), "the private way is the recommended one, and the public one says its risk");
    await t.click('.ways button:has-text("Only my devices")'); await t.snap("computer"); t.check((await body.locator(".runit code").innerText()) === "hwee phone", "one command");
    await t.click(".runit .copy"); t.check((await t.page.evaluate(() => navigator.clipboard.readText())) === "hwee phone", "Copy gives the command"); await quiet(t);
    now({ state: "login" }); await t.settle(2600); await t.snap("computer-login"); t.check(await body.locator(".health .disc").count() === 1, "Tailscale is there, and the page saw it by itself");
    now({ state: "approve" }); await t.settle(2600); await t.snap("computer-approve");
    now({ state: "on", account: "anna@example.com", network: "example.ts.net", name: "box.example.ts.net", way: "private", address: "https://box.example.ts.net" }, { tried: { ok: true, at: data.NOW } }); await t.settle(2600); await t.snap("app"); t.check(await big() === "Get the Tailscale app on your device", "it goes on by itself");
    const read = async () => { try { return decodeQR(PNG.sync.read(await body.locator(".qr").screenshot())); } catch (e) { return (e as Error).message; } };
    t.check((await read()).startsWith("https://apps.apple.com/"), "the App Store"); await body.locator('.kinds label:has-text("Android")').click(); await t.settle(); t.check((await read()).startsWith("https://play.google.com/"), "the Play Store");
    await body.locator('.kinds label:has-text("Laptop")').click(); await t.snap("app-laptop"); await body.locator('.kinds label:has-text("iPhone")').click();
    now({ peers: [{ id: "p9", name: "annas-iphone", os: "iOS" }] }); await t.settle(2600); await t.snap("app-found"); t.check((await text()).includes("New in your network: annas-iphone"), "the new device is a sign, not a step"); t.check(!asked("new"), "no code before you go on");
    await t.click('.addphone button:text-is("It has Tailscale")'); await t.page.waitForSelector(".qr"); await t.settle(300); await t.snap("scan"); t.check((await read()).startsWith("https://box.example.ts.net/#/phone/"), `a camera reads the link: ${await read()}`); t.check((await text()).includes("10 minutes left") && asked("new") === 1, "one code, and its time");
    t.fx.phone.link = { made: data.NOW, left: 0 }; await t.settle(2600); await t.snap("scan-over"); t.check(!await body.locator(".qr").count(), "an old code is not shown"); await t.click('.addphone button:text-is("Make a new code")'); await t.settle(300); t.check(await body.locator(".qr").count() === 1 && asked("new") === 2, "a new code");
    now({}, { link: null }); await t.settle(2600); t.check(!await body.locator(".qr").count(), "a code that the server does not know any more is not shown"); await t.click('.addphone button:text-is("Make a new code")'); await t.settle(300);
    await t.click('.addphone button:text-is("Back")'); await t.settle(300); t.check(asked("cancel") === 1 && !t.fx.phone.link, "Back ends the code"); await t.click('.addphone button:text-is("It has Tailscale")'); await t.settle(300);
    // The phone came in.
    now({}, { came: { name: "iPhone, Safari", at: data.NOW + 1, app: false, hears: "" }, link: null, keys: 1 }); await t.settle(2600); await t.snap("done-first"); t.check(await big() === "Your iPhone is logged in", "it does not say ready too early");
    now({}, { came: { name: "iPhone, Safari", at: data.NOW + 1, app: true, hears: "l2" }, devices: normal.devices.slice(0, 2) }); await t.settle(2600); await t.snap("done"); t.check(await big() === "Your iPhone is ready" && (await step()).includes("Ready"), "all is there");
    await t.click('.addphone button:text-is("Send a test")'); t.check(t.fx.log.at(-1)!.includes('"login":"l2"') || t.fx.log.some((l) => l.startsWith("POST /api/push/test") && l.includes('"login":"l2"')), "the test goes to that device"); await quiet(t);
    await t.click('.addphone button:text-is("Add another device")'); await t.settle(300); t.check(await big() === "Get the Tailscale app on your device", "the next device");
    // The public way, and errors.
    now({ way: "off", address: "" }, { came: null, devices: normal.devices.slice(0, 1) }); await open(); await t.click('.ways button:has-text("Any browser")'); await t.snap("computer-public"); t.check((await body.locator(".runit code").innerText()) === "hwee phone --public", "the command for the public way");
    t.fx.fail("POST /api/phone/new", "Tailscale is off on this computer, so no phone can open Hwee. Run hwee phone here."); now({ way: "public", address: "https://box.example.ts.net" }); await t.settle(2600); await t.snap("scan-fails"); t.check((await text()).includes("Tailscale is off on this computer"), "the reason"); t.fx.on.clear();
    // Android has no step for the Home Screen.
    await t.click('.addphone button:text-is("Make a new code")'); await t.settle(300); await t.snap("scan-public"); now({}, { came: { name: "Android, Chrome", at: data.NOW + 1, app: false, hears: "l2" } }); await t.settle(2600); await t.snap("done-android"); t.check(await big() === "Your Android is ready" && !(await text()).includes("Home Screen"), "Android is ready without the Home Screen");
    // The page in the settings, and each warning.
    t.fx.phone = normal; await open(); await t.snap("settings"); t.check(!await body.locator(".trouble").count(), "no warning when all is fine"); t.check((await text()).includes("with Automatic Hwee updates by itself when the version is 3 days"), "a public address, and new versions wait for you: a hint"); await body.locator("ul.health").last().scrollIntoViewIfNeeded(); await t.snap("settings-devices");
    await t.click('.setbody summary'); await t.snap("settings-private"); t.check((await text()).includes("hwee phone --private"), "how to make it private");
    const warn = async (name: string, tailscale: object, more: object, says: string) => { t.fx.phone = normal; now(tailscale, more); await open(); await body.evaluate((n) => n.scrollTo(0, 0)); await t.snap(name); t.check(await body.locator(".trouble").count() === 1 && (await body.locator(".trouble").innerText()).includes(says), `${name}: one warning: ${says}`); };
    await warn("ends-soon", { ends: data.NOW + 6.5 * 86_400_000, soon: true }, {}, "In 7 days your devices stop opening Hwee");
    await warn("login-ended", { state: "login", soon: true, ends: data.NOW - 1000 }, { tried: { ok: null, at: 0 } }, "Your devices cannot open Hwee now");
    await warn("raw-funnel", { way: "raw", address: "" }, { tried: { ok: null, at: 0 }, devices: normal.devices.slice(0, 1) }, "The password is off"); t.check((await text()).includes("so the password is off") && !/Only your own devices|Only this computer|Add a device/.test(await text()), "a raw Funnel is never called private");
    await warn("no-passkey", {}, { keys: 0 }, "Nobody can log in at the public address");
    await warn("public-and-old", {}, { newer: "1.3.0" }, "Hwee 1.3.0 is out, and this one is on the internet"); t.check(await body.locator('.trouble.critical a[href="#/settings/updates"]').count() === 1 && !(await text()).includes("with Automatic Hwee updates by itself"), "it leads to Updates, and says it once");
    await warn("private-and-old", { way: "private" }, { newer: "1.3.0", tried: { ok: false, at: data.NOW - 60_000 } }, "The address does not answer"); t.check(!(await text()).includes("is on the internet"), "a private address has no such warning");
    t.fx.settings.updates = "off"; await t.settle(5100); await warn("public-and-no-looking", {}, {}, "Nobody tells you about a new version");
    t.fx.settings.updates = "auto"; await t.settle(5100); t.fx.phone = normal; await open(); t.check(!await body.locator(".trouble").count() && !(await text()).includes("with Automatic Hwee updates by itself"), "with automatic updates there is nothing to say"); t.fx.settings.updates = "tell"; await t.settle(5100);
    await warn("no-answer", {}, { tried: { ok: false, at: data.NOW - 60_000 } }, "The address does not answer");
    t.fx.phone = { ...normal, open: true }; await open(); await t.snap("from-the-internet"); t.check(!await body.locator('button:text-is("Add a device")').count() && (await text()).includes("open Hwee on your computer"), "the internet adds no device");
    t.fx.fail("GET /api/phone", "The computer does not answer.", 500); await open(); await t.snap("no-server"); t.check((await text()).includes("The computer does not answer."), "an error is shown"); t.fx.on.clear();
  },
  /** The steps on the phone: from the scan to the first notification. The app on the Home Screen of an iPhone starts again with its own login. */
  async phoneSteps(t) {
    const main = t.page.locator("#main"), token = "cd34".repeat(16), asked = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST ${what}`)), title = () => main.locator("h1").innerText();
    const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1", ANDROID = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
    /** `add` and `get`: what the phone does when it asks for the face. */
    const open = async (agent: string, { app = false, can = true, hash = `#/phone/${token}`, add = "works", answer = "granted" } = {}) => {
      t.fx.locked = true; t.fx.log.length = 0; await t.page.goto("about:blank");
      await t.page.addInitScript(({ agent, app, can, add, answer }) => {
        const w = window as any, bytes = new Uint8Array([1, 2, 3]).buffer; w.add = add; w.permission = "default"; w.sub = null;
        const put = (at: object, name: string, get: () => unknown) => Object.defineProperty(at, name, { get, configurable: true });
        put(navigator, "userAgent", () => agent); put(navigator, "standalone", () => app); w.PublicKeyCredential = can ? class { static isUserVerifyingPlatformAuthenticatorAvailable() { return Promise.resolve(true); } } : undefined;
        if (!navigator.credentials) return; // the empty page between two visits
        navigator.credentials.create = () => (w.add === "works" ? Promise.resolve({ id: "AQID", rawId: bytes, type: "public-key", response: { clientDataJSON: bytes, attestationObject: bytes }, getClientExtensionResults: () => ({}) } as any) : Promise.reject(new DOMException("no", w.add)));
        navigator.credentials.get = () => Promise.resolve({ id: "AQID", rawId: bytes, type: "public-key", response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes }, getClientExtensionResults: () => ({}) } as any);
        put(Notification, "permission", () => w.permission); Notification.requestPermission = async () => (w.permission = answer) as NotificationPermission;
        PushManager.prototype.getSubscription = async () => w.sub; PushManager.prototype.subscribe = async () => (w.sub = { endpoint: "https://push.example.com/1", toJSON: () => ({ endpoint: "https://push.example.com/1" }) }) as any;
      }, { agent, app, can, add, answer });
      await t.go(hash); await t.settle(300);
    };
    // iPhone, in Safari.
    await open(IPHONE, { add: "NotAllowedError" }); await t.snap("scan"); t.check(await t.page.evaluate(() => location.hash) === "#/", "the secret is not in the address"); t.check(t.fx.log.every((l) => l.startsWith("POST /api/phone/ask")), `nothing else is asked: ${t.fx.log.join(", ").slice(0, 200)}`); t.check((await main.innerText()).includes("Step 1 of 4"), "4 steps on an iPhone");
    await t.click("#main .primary"); await t.settle(300); await t.snap("scan-again"); t.check(!asked("/api/phone/add").length && await main.locator('button:text-is("Copy the link")').count() === 1, "after Cancel you can try again"); await quiet(t);
    await t.page.evaluate(() => { (window as any).add = "works"; }); await t.click("#main .primary"); await t.settle(300); await t.snap("home-screen"); t.check(asked("/api/phone/add").length === 1 && await title() === "Put Hwee on your Home Screen", "logged in, and then the Home Screen");
    await t.click('#main button:text-is("Not now")'); await t.settle(300); t.check(await t.page.locator("#list .row").count() > 0, "Not now opens Hwee");
    // The same iPhone, from the Home Screen: its own storage, so its own login.
    t.fx.ways = { password: false, passkey: true }; await open(IPHONE, { app: true, hash: "#/" }); await t.snap("app-login"); t.check(await title() === "Log in with your passkey", "it says why you log in again"); await t.click("#main .primary"); await t.settle(300); await t.snap("app-bell"); t.check(await title() === "Hear when Claude needs you" && (await main.innerText()).includes("Step 4 of 4"), "then the notifications");
    await t.click("#main .primary"); await t.page.waitForTimeout(400); await t.settle(300); await t.snap("app-ready"); t.check(asked("/api/push/on").length > 0 && await t.page.locator("#list .row").count() > 0, "they are on, and Hwee opens"); await quiet(t);
    // Android: no step for the Home Screen. A "no" is no dead end.
    await t.page.evaluate(() => localStorage.clear()); await open(ANDROID, { answer: "denied" }); t.check((await main.innerText()).includes("Step 1 of 2"), "2 steps on Android"); await t.click("#main .primary"); await t.settle(300); await t.snap("android-bell"); await t.click("#main .primary"); await t.settle(300); await t.snap("android-says-no"); await t.click('#main button:text-is("Go on")'); await t.settle(300); t.check(await t.page.locator("#list .row").count() > 0, "Hwee opens without notifications");
    // A phone that has a passkey already, a browser without passkeys, and a dead code.
    await open(ANDROID, { add: "InvalidStateError" }); await t.click("#main .primary"); await t.settle(300); await t.snap("has-one"); t.check(await title() === "This device knows Hwee already", "it has a passkey"); await t.click("#main .primary"); await t.settle(300); t.check(asked("/api/passkey/login").some((l) => l.includes(token)), "that login uses up the code too");
    await open(IPHONE, { can: false }); await t.snap("no-passkeys"); t.check(await title() === "Open this in your browser" && await main.locator('button:text-is("Copy the link")').count() === 1, "a browser inside another app says where to go");
    t.fx.fail("POST /api/phone/ask", "This code does not work.", 403); await open(IPHONE); await t.snap("dead"); t.check(await title() === "This code does not work" && !(await main.innerText()).includes("Go on"), "a dead code says so at once"); t.fx.on.clear();
  },
  /** An answer that ends with a question needs you, as a request does. A phone shows only the name of a session. The server is a sign in the header until something is wrong. */
  async short(t) {
    const visible = (at: string) => t.page.locator(at).isVisible(), isCard = (id: string) => t.page.locator(`.card${row(id)}`).count(), need = t.page.locator('#list h2 button:has-text("Needs you")'), card = `.card${row(ID.prs)}`;
    t.fx.health = data.health(); Object.assign(t.fx.get(ID.prs), { asks: true, question: "Shall I merge both?", line: "Both are ready" }); Object.assign(t.fx.get(ID.stopped), { asks: true, question: "Old?" }); await t.go(); await unfold(t); await t.snap("list");
    t.check(await isCard(ID.prs) === 1 && (await need.textContent()) === "Needs you7" && (await t.page.title()).startsWith("(7)"), "it is with the ones that need you, and counts"); t.check(await t.page.locator(row(ID.prs)).count() === 1, "and only there");
    const said = await t.page.locator(card).innerText(); t.check(said.includes("Shall I merge both?") && !said.includes("Both are ready"), `the card shows the question: ${said}`); t.check(await isCard(ID.stopped) === 0, "an old question does not need you");
    t.check(await visible(`${row(ID.idle)} .l`) === !t.phone, "the status line is not on a phone"); t.check(await visible("#meter") && !(await visible("#server")), "all is fine: only the sign, on every screen");
    if (t.phone) {
      const high = await t.page.locator(".row").evaluateAll((all) => all.map((n) => Math.round(n.getBoundingClientRect().height))); t.check(high.every((h) => h === 48), `every row is one line: ${high}`);
      const line = t.fx.get(ID.idle).line; await t.click(`${row(ID.idle)} .more`); t.check(line && (await t.page.locator("#dialog").textContent())!.includes(line), "the line is behind the three dots"); await t.snap("more"); await shutAny(t);
    }
    await t.click(`${card} button:text-is("Reply")`); await t.settle(); t.check(await visible(".reply textarea"), "you can answer from the list"); await t.snap("reply"); await t.click('.reply button:text-is("Cancel")');
    // Claude's turn is over, and its command still runs.
    const under = (id: string) => t.page.locator(row(id)).evaluate((n) => { for (let x = n.previousElementSibling; x; x = x.previousElementSibling) if (x.matches("h2")) return x.textContent; return ""; }), idle = t.fx.get(ID.idle);
    t.check(await under(ID.idle) === "Ready", "nothing runs"); Object.assign(idle, { runs: ["Full test run"], answeredAt: 1 }); await t.settle(5100); await t.snap("runs"); t.check(await under(ID.idle) === "Working" && await t.page.locator(`${row(ID.idle)} .dot.busy`).count() === 1, `it works in the background: ${await under(ID.idle)}`);
    if (!t.phone) t.check((await t.page.locator(`${row(ID.idle)} .l`).innerText()) === "Runs in the background: Full test run", "and the line says what");
    Object.assign(idle, { asks: true, question: "Which one?" }); await t.settle(5100); t.check(await isCard(ID.idle) === 1, "a question comes first, also while something runs"); Object.assign(idle, { asks: undefined, question: undefined, runs: undefined }); await t.settle(5100); t.check(await under(ID.idle) === "Ready", "it ended");
    t.fx.get(ID.prs).status = "busy"; t.fx.health = data.health("warn"); await t.settle(5100); await t.snap("low"); t.check(await isCard(ID.prs) === 0 && (await need.textContent()) === "Needs you6", "it works again, so it asks nothing"); t.check(await visible("#server") && !await visible("#meter"), "low memory brings the line back");
    t.fx.health = data.health("ok", { stale: 720 }); await t.settle(5100); t.check(await visible("#server") && !await visible("#meter"), "old numbers do not look fine");
  },
  /** The groups of the list fold, and stay so. */
  async folds(t) {
    const head = (name: string) => t.page.locator(`#list h2 button:has-text("${name}")`), rows = () => t.page.locator("#list [data-id]").count(), shows = (id: string) => t.page.locator(row(id)).count();
    await t.go(); const few = await rows(); t.check(await shows(ID.stopped) === 0, "Earlier is folded at first"); await head("Earlier").click(); await t.settle(); await t.snap("earlier"); t.check(await shows(ID.stopped) === 1 && await rows() > few, "a press opens it"); await t.page.reload(); await t.page.waitForSelector("#list h2"); await t.settle(); t.check(await shows(ID.stopped) === 1, "it stays open after a reload"); await head("Earlier").click(); await t.settle(); t.check(await shows(ID.stopped) === 0 && await rows() === few, "the rows of a folded group are gone");
    await t.page.evaluate(() => localStorage.setItem("folded", JSON.stringify(["Earlier"]))); await t.page.reload(); await t.page.waitForSelector("#list h2"); await t.settle(); t.check(await shows(ID.stopped) === 0, "who folded it before 1.27 still has it folded");
    t.check((await head("Needs you").textContent()) === "Needs you6" && (await head("Ready").textContent()) === "Ready", "only the group that waits for you says how many it has while it is open");
    await head("Ready").click(); await head("Needs you").click(); await t.settle(); await t.snap("three"); t.check(/^Needs you6/.test((await head("Needs you").textContent())!), "a folded group says how many it has");
    await t.page.reload(); await t.page.waitForSelector("#list h2"); await t.settle(); t.check(await shows(ID.idle) === 0 && await shows(ID.busy) === 1, "it stays folded after a reload");
    if (!t.phone) {
      await t.go(session(ID.idle)); await t.settle(); await t.snap("in-a-session"); t.check(await shows(ID.idle) === 1 && await shows(ID.prs) === 0, "the open session shows, also in a folded group");
      await t.page.locator(box).fill("I write"); await head("Working").click(); t.check(await t.page.evaluate(() => document.activeElement?.matches("#foot textarea")) === true, "the cursor stays in the message box"); await head("Working").click(); await t.page.locator(box).fill("");
      await t.go(); await head("Ready").focus(); await t.key("Enter"); await t.settle(); t.check(await shows(ID.prs) === 1, "Enter opens a group"); await t.snap("by-key"); await t.key("ArrowDown"); await t.snap("arrow-goes-on"); await head("Ready").click();
    }
    await t.go(); if (!(await t.page.locator("#search").isVisible())) await t.click("#find"); await t.page.locator("#search").fill("last week"); await t.settle(300); await t.snap("search"); t.check(await shows(ID.old) === 1, "a search finds a session in a folded group");
  },
  /** The grey message that you may want to write next. */
  async suggestion(t) {
    const value = () => t.page.locator(box).inputValue(), grey = () => t.page.locator(box).getAttribute("placeholder"), sent = () => t.fx.log.filter((l) => l.includes("/message")).length, idea = "Run the tests and fix what fails";
    const status = (is: string) => t.fx.send(ID.idle, { type: "status", status: is, mode: "default", model: "default", effort: "", title: "Copy the settings page", cwd: "/home/me/dev/shop", halted: null });
    t.fx.snapshot[ID.idle] = { suggestion: idea }; await t.go(session(ID.idle)); await t.snap("shown"); t.check(await grey() === idea && await value() === "", "it is grey, and the box is empty");
    await t.page.locator(box).focus(); if (!t.phone) await t.key("Enter"); t.check(sent() === 0 && await value() === "", "Enter in the empty box sends nothing"); await t.snap("in-the-box");
    if (t.phone) { await t.click(".offer"); t.check(await value() === idea, "a tap puts it in the box"); }
    else {
      await t.key("Tab"); t.check(await value() === idea && await t.page.evaluate(() => document.activeElement?.matches("#foot textarea")) === true, "Tab puts it in the box"); await t.page.locator(box).fill(""); await t.settle();
      await t.key("ArrowRight"); t.check(await value() === idea, "Right puts it in the box"); await t.key("ArrowRight", "End"); t.check(await value() === idea, "Right in text moves the cursor only");
      await t.page.locator(box).fill(""); await t.click(".offer"); t.check(await value() === idea, "a click puts it in the box");
    }
    t.check(sent() === 0 && await t.page.locator(".offer").count() === 0, "it is not sent yet, and the button is gone"); await t.snap("taken");
    await t.page.locator(box).fill("I write"); await t.settle(); await t.snap("own-text"); await t.page.locator(box).fill(""); await t.settle(); t.check(await grey() === idea, "it comes back with an empty box");
    status("busy"); await t.settle(); t.check(await grey() === "Write the next message", "not while Claude works"); t.fx.send(ID.idle, { type: "suggestion", text: "" }); status("idle"); await t.settle(); t.check(await grey() === "Message Claude", "a new turn takes it away");
    t.fx.send(ID.idle, { type: "suggestion", text: "Now do the same for the page of the orders, and also check that every old link still goes to the right place" }); await t.settle(); await t.snap("long"); t.check(await t.page.evaluate(() => document.querySelector("#foot textarea")!.clientHeight < 60), "a long one stays on one line");
    await t.click(".offer"); await t.snap("long-taken"); await t.click("#act [type=submit]"); await t.settle(); t.check(sent() === 1 && await grey() === "Message Claude", "after sending, the old one does not come back");
    t.fx.snapshot[ID.bash] = { pending: [data.bash], suggestion: idea }; await t.go(session(ID.bash)); await t.settle(); t.check(await grey() !== idea, "not while a request waits");
  },
  /** The right sidebar: what runs, what ended and what Claude made. */
  async side(t) {
    const kind = () => t.page.locator("#review").getAttribute("data-kind"), focus = () => t.page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.go ?? document.activeElement?.localName), size = (w: number) => t.page.setViewportSize({ width: w, height: t.size.height }), wide = (s: string) => t.page.locator(s).evaluate((e) => (e as HTMLElement).offsetWidth);
    const where = t.wide ? "#review" : "#dialog", go = (name: string) => t.click(`${where} [data-go="${name}"]`), head = () => t.page.locator(`${where} .panelhead h3`).textContent();
    t.fx.results[ID.prs] = data.results; t.fx.galleries[ID.prs] = data.pictures.gallery; t.fx.snapshot[ID.prs] = { work: data.work, todos: data.todos };
    if (t.wide) await size(1360);
    await t.go(session(ID.prs)); await t.settle(400);
    if (t.wide) {
      t.check(await kind() === "side" && await wide("#review") === 320 && await wide("#side") === 300, "at 1360 px it opens by itself, beside the list and the conversation"); await t.snap("opens");
      t.check(await t.page.locator(box).evaluate((e) => e === document.activeElement), "the cursor stays in the message box");
    } else {
      t.check(!await t.page.locator("#dialog[open]").count(), "it never opens by itself on a small screen");
      if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); await t.snap("window");
    }
    t.check(await head() === "Details", "its name");
    await go("done d1"); await t.snap("output"); t.check(await head() === "npm test" && await t.page.locator(`${where} .panel`).evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight < 2), "the output of a command shows its end");
    const back = async () => { if (t.wide) await t.key("Escape"); else await t.click("#dialog .toside"); await t.settle(200); t.check(await head() === "Details", "back to the narrow sidebar"); };
    await back();
    await go("done d2"); await t.snap("report"); t.check(await t.page.locator(`${where} .panel .md h2`).count() || await t.page.locator(`${where} .panel h2`).count(), "the report of a subagent is formatted"); await back();
    await go("done d3"); await t.snap("output-gone"); await back();
    await go("done w2"); await t.snap("output-runs"); await back();
    await t.click(`${where} .siderow.more`); t.check(await t.page.locator(`${where} [data-go="done d6"]`).count() === 1, "all finished work shows");
    await go("pictures"); await t.snap("pictures"); await back();
    await go("links"); await t.snap("links"); t.check(await t.page.locator(`${where} .links a`).first().getAttribute("rel") === "noopener noreferrer", "a link cannot reach this page"); await back();
    await go("files"); await t.snap("files"); await back();
    await go("diff"); await t.snap("changes"); await back();
    await go("pull 42"); await t.snap("pull"); await back();
    if (t.wide) {
      await t.page.locator('#review [data-go="pictures"]').focus(); await t.key("Enter"); await t.key("Tab"); await t.key("Escape"); await t.settle(200); t.check(await focus() === "pictures", `the focus goes back to the row, not to ${await focus()}`);
    }
    t.fx.fail(`POST /api/sessions/${ID.prs}/stopwork`, "It already ended."); await t.click(`${where} .work .btn`); await t.settle(); t.check(t.fx.log.some((l) => l.includes('/stopwork {"id":"w1"}')), "Stop ends that work");
    t.fx.results[ID.prs] = { ...data.results, done: [{ id: "w1", kind: "agent", title: "Looks for the cause", state: "good", note: "", at: data.NOW }, ...data.results.done] };
    t.fx.send(ID.prs, { type: "work", work: data.work.slice(1) }); await t.settle(1600); await t.settle(100); t.check(await t.page.locator(`${where} [data-go="done w1"]`).count() === 1, "work that ends moves to Finished");
    t.fx.send(ID.prs, { type: "work", work: [] }, { type: "todos", todos: [] }); await t.settle(1600); await t.snap("nothing-runs");
    // How it ended is written down late: the page looks once more.
    const late = { id: "w2", kind: "command", title: "npm run build", background: true }; t.fx.send(ID.prs, { type: "work", work: [late] }); await t.settle(); await go("done w2"); t.fx.send(ID.prs, { type: "work", work: [] }); await t.settle(1600);
    t.check((await t.page.locator(`${where} .dochead`).textContent())!.includes("Ended"), "work that ended does not say that it runs"); await back();
    t.fx.results[ID.prs] = { ...data.results, done: [{ id: "w2", kind: "command", title: "npm run build", state: "good", note: "", at: data.NOW }, ...data.results.done] }; await t.settle(5100); await t.settle(100); t.check(await t.page.locator(`${where} [data-go="done w2"]`).count() === 1, "it still comes to Finished");
    if (!t.wide) return;
    await t.click('.sidetools [data-tool="search"]'); t.check(await t.page.locator("#dialog .panelhead h3").textContent() === "Search", "Search opens its window"); await t.click("#dialog .panelhead button:visible"); t.check(await kind() === "side", "and the sidebar stays");
    // Closed: it stays closed, also in another session. Opened again: it stays open.
    await t.click("#review .panelhead button"); await t.settle(300); t.check(await kind() === "", "it closes"); await t.page.reload(); await t.settle(500); t.check(await kind() === "", "and stays closed");
    await t.key("Control+."); await t.settle(200); t.check(await kind() === "side", "the key opens it"); await t.click("#views [data-kind=side]"); await t.settle(300); t.check(await kind() === "", "the button closes it"); await t.click("#views [data-kind=side]"); await t.settle(200);
    await t.click("#views [data-kind=diff]"); t.check(await kind() === "diff", "Changes takes its place"); await t.click("#views [data-kind=diff]"); t.check(await kind() === "side", "and gives it back");
    await t.page.locator(box).focus(); await t.key("Escape"); await t.settle(300); t.check(!t.page.url().includes(ID.prs), "one Esc leaves the session, also with the sidebar open");
    // A session with nothing to show, and one where something comes later.
    t.fx.files[ID.seen] = { files: [], named: {}, last: "", whole: true, open: true };
    await t.go(session(ID.pinned)); await t.settle(400); t.fx.on.set(`GET /api/sessions/${ID.seen}/changes`, { folders: [] }); await t.go(session(ID.seen)); await t.settle(400); t.check(await kind() === "", "an empty one stays closed"); await t.click("#views [data-kind=side]"); await t.snap("empty");
    await t.go(); await t.page.evaluate(() => localStorage.removeItem("panel:side")); await t.go(session(ID.seen)); await t.settle(400); t.fx.send(ID.seen, { type: "work", work: data.work }); await t.settle(200); t.check(await kind() === "", "what comes later does not open it");
    // Between: only after a press, and the list makes room.
    await size(1200); await t.go(session(ID.prs)); await t.settle(400); t.check(await kind() === "", "at 1200 px it does not open by itself"); await t.click("#views [data-kind=side]"); await t.settle(200); t.check(await wide("#review") === 320 && await wide("#side") === 0, "the list hides"); await t.snap("between");
    await t.click("#views [data-kind=side]"); await t.settle(300); t.check(await wide("#side") === 300, "the list comes back");
    await t.click("#views [data-kind=side]"); await size(1000); await t.settle(200); t.check(await kind() === "" && !await t.page.locator("#dialog[open]").count(), "on a window that gets narrow it closes");
  },
  /** All files that Claude named or wrote: the row in the sidebar, the panel with its groups and its search, and the way back from a file. */
  async made(t) {
    const home = "/home/me/dev/shop", at = (s: string) => t.page.locator(s), where = t.wide ? "#review" : "#dialog", long = `packages/${"a-folder-with-a-long-name/".repeat(6)}index.ts`;
    /** `minutes`: since Claude last named or wrote it. */
    const file = (path: string, group: SessionFile["group"], view: SessionFile["view"], minutes: number): SessionFile => ({ id: data.fileId(`${home}/${path}`), name: path.split("/").pop()!, path: `${home}/${path}`, size: view === "pdf" ? REPORT.length : 14_000, changed: data.NOW - minutes * 60_000, at: data.NOW - minutes * 60_000, group, view });
    const twelve = [file("out/report.pdf", "finished", "pdf", 1), file("docs/notes.md", "document", "markdown", 2), file("src/total.ts", "other", "text", 3), file("out/orders.xlsx", "finished", "none", 4), file("docs/plan.md", "document", "markdown", 5), file("src/server.ts", "other", "text", 6), file("out/orders.csv", "finished", "table", 7), file("out/báo cáo tháng 12.txt", "document", "text", 8), file("out/slides.pptx", "finished", "none", 9), file("site/page.html", "document", "text", 10), file("out/app.zip", "finished", "none", 11), file(long, "other", "text", 12)];
    const list = (files: SessionFile[], more: Partial<SessionFiles> = {}) => { t.fx.files[ID.idle] = { files, named: {}, last: "", whole: true, open: true, ...more }; };
    t.fx.on.set(`GET /api/sessions/${ID.idle}/file`, (_: unknown, url: URL) => { const f = t.fx.files[ID.idle].files.find((x) => x.id === url.searchParams.get("file"))!; return { path: f.path, size: f.size, changed: f.changed, text: "const a = 1;\n", first: 1, end: null, before: 0, left: 0, line: 0 }; });
    const details = async () => { if (t.wide ? await at('#review[data-kind="side"]').count() : false) return; if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); };
    const row = () => at(`${where} [data-go="files"]`), head = () => at(`${where} .panelhead h3`).textContent(), says = () => at(`${where} .panel`).innerText();
    const visit = async (files: SessionFile[], more: Partial<SessionFiles> = {}) => { list(files, more); await t.go("#/"); await t.go(session(ID.idle)); await t.settle(400); await details(); };
    const groups = () => at(`${where} .made h4 button`).evaluateAll((all) => all.map((b) => `${b.querySelector("b")!.textContent} ${b.querySelector("small")!.textContent} ${b.getAttribute("aria-expanded")}`).join("|"));
    const rows = () => at(`${where} .made li b`).allInnerTexts(), search = async (words: string) => { await at(`${where} .made input[type=search]`).fill(words); await t.settle(100); };
    const open = (name: string) => at(`${where} .made li > button`).filter({ has: at(`b:text-is("${name}")`) }).click(), back = async () => { await at(`${where} .panel button:has-text("Back")`).click(); await t.settle(200); };
    const fits = async (what: string) => {
      const bad = await t.page.evaluate(([s, phone]) => { const p = document.querySelector<HTMLElement>(`${s} .panel`)!; return [p.scrollWidth > p.clientWidth && "the panel is too wide", document.documentElement.scrollWidth > innerWidth && "the page is too wide",
        ...[...document.querySelectorAll<HTMLElement>(`${s} .made :is(button, a.copy, input), ${s} [data-go="files"]`)].filter((b) => b.getClientRects().length).flatMap((b) => { const r = b.getBoundingClientRect(), n = b.ariaLabel || b.innerText; return [phone && r.height < 44 && `"${n}" is ${r.height} px high`, (r.right > innerWidth + 1 || r.left < 0) && `"${n}" is cut off`]; })].filter(Boolean); }, [where, t.phone] as const);
      t.check(!bad.length, `${what}: ${bad.join(", ")}`);
    };
    // A session with nothing but files, and their list comes after all else: on a wide screen the sidebar still opens by itself.
    t.fx.files[ID.seen] = { files: twelve, named: {}, last: "", whole: true, open: true }; t.fx.on.set(`GET /api/sessions/${ID.seen}/changes`, { folders: [] });
    t.fx.hold = /\/files\?profile/; await t.go(session(ID.seen)); await t.settle(300); t.check(!await at('#review[data-kind="side"]').count(), "nothing to show before the list is there"); t.fx.release(); await t.settle(300);
    if (t.size.width >= 1360) t.check(await at('#review[data-kind="side"]').count() === 1, "a session with only files opens the sidebar");
    await visit(twelve);
    // A slow list of files does not keep the late answer about the pull requests back.
    const title = data.prs()[0].title; let answer = () => {}; const slow = new Promise<void>((go) => { answer = go; });
    await t.page.route(/\/prs\?/, async (r) => { await slow; await r.continue(); }); t.fx.hold = /\/files\?profile/; await t.go("#/"); await t.go(session(ID.prs)); await t.settle(1600); await details();
    const pulls = () => at(`${where} [data-go^="pull "]`).allInnerTexts(); t.check((await pulls()).length > 0 && !(await pulls()).join().includes(title), `the pull request is not there yet: ${await pulls()}`);
    answer(); await t.settle(300); t.check((await pulls()).join().includes(title), `it comes while the files are still on their way: ${await pulls()}`); t.fx.release(); await t.page.unroute(/\/prs\?/); await t.settle(300);
    await visit(twelve); t.check((await row().innerText()).trim() === "12 files", `the row: ${await row().innerText()}`); await t.snap("row"); await fits("the row");
    await row().click(); await t.settle(200); t.check(await head() === "Files" && await at(`${where} .made input[type=search]`).getAttribute("placeholder") === "Find by name", "the panel has a field for the name");
    t.check(await groups() === "Finished files 5 true|Documents 4 true|Code and other files 3 false", `the groups: ${await groups()}`); t.check((await says()).includes("12 files that Claude named or wrote"), "the same number as in the sidebar");
    t.check((await rows()).join("|") === "report.pdf|orders.xlsx|orders.csv|slides.pptx|app.zip|notes.md|plan.md|báo cáo tháng 12.txt|page.html", `the newest first: ${await rows()}`); await t.snap("files"); await fits("the files");
    // Each row has Download, with the name of its file.
    t.check(await at(`${where} .made li`).evaluateAll((all) => all.every((li) => li.querySelector("a")?.getAttribute("aria-label") === `Download ${li.querySelector("b")!.textContent}`)), "each row has Download, and it says which file");
    const [saved] = await Promise.all([t.page.waitForEvent("download"), at(`${where} .made a[aria-label="Download orders.xlsx"]`).click()]); t.check(saved.suggestedFilename() === "orders.xlsx" && /\/download\?profile=acme&file=[0-9a-f]{16}$/.test(t.fx.log.findLast((l) => l.includes("/download"))!), "the file is saved, asked for by its ID");
    await at(`${where} .made h4 button:has-text("Code and other files")`).click(); await t.settle(100); t.check((await rows()).length === 12, `all twelve: ${(await rows()).length}`); await at(`${where} .made li`).last().scrollIntoViewIfNeeded(); await t.snap("code"); await fits("a path of 200 letters");
    t.check((await at(`${where} .made li`).last().innerText()).replace(/\s/g, "").includes(`~/dev/shop/packages/${"a-folder-with-a-long-name/".repeat(6).slice(0, -1)}`), "the whole folder");
    await at(`${where} .made h4 button:has-text("Code and other files")`).click(); await t.settle(100);
    // The search looks at the name and the folder. What it finds in a folded group shows.
    await search("total"); t.check(await groups() === "Code and other files 1 true" && (await rows()).join() === "total.ts", `found in the code: ${await groups()}`); await t.snap("found");
    await search("docs"); t.check((await rows()).join("|") === "notes.md|plan.md", `by the folder: ${await rows()}`);
    await search("zzz"); t.check((await says()).includes("No file matches.") && await groups() === "", "nothing found"); await t.snap("no-match");
    // The search looks at what the row shows: your home folder is "~" there.
    await search("~/dev/shop/out/orders"); t.check((await rows()).join("|") === "orders.xlsx|orders.csv", `by the folder as the row shows it: ${await rows()}`); await search("home"); t.check(!(await rows()).length, `a word that no row shows finds nothing: ${await rows()}`);
    // A group folds also during a search, and that counts only for this search.
    const group = async (name: string) => { await at(`${where} .made h4 button:has-text("${name}")`).click(); await t.settle(100); }, as = async (want: string, what: string) => t.check(await groups() === want, `${what}: ${await groups()}`);
    await search(""); await group("Finished files"); await search("o"); const all = await groups(); t.check(!all.includes("false"), `a search opens every group: ${all}`);
    await group("Documents"); t.check((await groups()).includes("Documents 4 false") && !(await rows()).includes("notes.md"), `a tap folds during a search: ${await groups()}`);
    await search("or"); t.check(!(await groups()).includes("false"), `new words open them again: ${await groups()}`);
    await group("Finished files"); await search(""); await as("Finished files 5 false|Documents 4 true|Code and other files 3 false", "without words the groups are as before the search");
    await search("o"); await group("Documents"); await open("total.ts"); await t.settle(200); await back(); t.check((await groups()).includes("Documents 4 false"), `Back keeps what you folded in the search: ${await groups()}`);
    await search(""); await as("Finished files 5 false|Documents 4 true|Code and other files 3 false", "and after it, as before"); await group("Finished files");
    // A tap opens a file, and Back comes to the same words and groups.
    await search("orders"); await open("orders.csv"); await t.settle(200); t.check(await head() === "orders.csv" && /\/file\?profile=acme&file=[0-9a-f]{16}$/.test(t.fx.log.findLast((l) => l.includes("/file?"))!), "it opens, by its ID"); await t.snap("opened");
    await back(); t.check(await head() === "Files" && await at(`${where} .made input[type=search]`).inputValue() === "orders" && (await rows()).join("|") === "orders.xlsx|orders.csv", `back to the search: ${await rows()}`);
    await shut(t);
    // A long list: it opens fast, and Back comes to the same place, with the same open groups.
    const many = Array.from({ length: 1000 }, (_, i) => file(`out/part-${i % 7}/file-${i}.${["csv", "md", "ts"][i % 3]}`, (["finished", "document", "other"] as const)[i % 3], i % 3 === 1 ? "markdown" : "text", i + 1));
    await visit(many); t.check((await row().innerText()).trim() === "1000 files", `many: ${await row().innerText()}`);
    const opened = await faster(async () => {
      if (await at(`${where} .made`).count()) { await shut(t); await visit(many); }
      const from = performance.now(); await row().click(); await at(`${where} .made li`).first().waitFor(); await t.page.evaluate(() => document.body.offsetHeight); return Math.round(performance.now() - from);
    }); t.check(opened < 1000, `1,000 files open after ${opened} ms`);
    await at(`${where} .made h4 button:has-text("Code and other files")`).click(); await at(`${where} .made h4 button:has-text("Finished files")`).click(); await t.settle(200);
    const panelTop = () => at(`${where} .panel`).evaluate((p) => Math.round(p.scrollTop)); await at(`${where} .panel`).evaluate((p) => { p.scrollTop = 9000; }); await t.settle(100); const was = await panelTop(); t.check(was === 9000, `the panel scrolls: ${was}`); await t.snap("deep");
    await at(`${where} .made li > button`).evaluateAll((all) => (all.find((b) => b.getBoundingClientRect().top > 200) as HTMLElement).click()); await t.settle(200); t.check(await head() !== "Files", "a file is open"); await back();
    t.check(await panelTop() === was && await groups() === "Finished files 334 false|Documents 333 true|Code and other files 333 true", `the same place and groups: ${await panelTop()}, ${await groups()}`);
    await shut(t);
    // One file: the row opens it at once.
    await visit(twelve.slice(0, 1)); t.check((await row().innerText()).trim() === "1 file", "one file"); await row().click(); await t.settle(200); t.check(await head() === "report.pdf", `it opens at once: ${await head()}`); await shut(t);
    // The disk did not answer for each path, also with one file.
    await visit(twelve.slice(0, 1), { whole: false }); await row().click(); await t.settle(200); t.check(await head() === "Files" && (await says()).includes("The disk did not answer for some files. Try again later."), "a list that is not whole says so"); await t.snap("not-whole"); await shut(t);
    // Also with no file at all: else nothing would say it.
    await visit([], { whole: false }); t.check((await row().innerText()).trim() === "Files", `a list that is not whole and is empty: ${await row().innerText()}`); await row().click(); await t.settle(200);
    t.check(await head() === "Files" && (await says()).includes("The disk did not answer for some files. Try again later.") && !(await says()).includes("There are no files."), `it says why: ${await says()}`); await t.snap("not-whole-empty"); await shut(t);
    // At the public address: no Download, and only Markdown opens.
    await visit(twelve, { open: false }); await row().click(); await t.settle(200); t.check(await at(`${where} .made li`).count() === 9 && !await at(`${where} .made a`).count(), "no Download"); await t.snap("public");
    await open("report.pdf"); await t.settle(100); t.check(await at("#toast").innerText() === "Turn on Tailscale on this device to open files." && await head() === "Files", "it says why it does not open");
    await quiet(t); await open("notes.md"); await t.settle(200); t.check(t.fx.log.at(-1)!.startsWith("GET /api/doc?"), "a Markdown file opens"); await back(); t.check(await head() === "Files", "and Back comes to the files"); await shut(t);
    // Without files there is no row.
    await visit([]); t.check(!await row().count(), "a session without files has no row"); await t.snap("no-files");
  },
  /** The ticket of a session: in the sidebar, whole, another one, and what shows when something is missing. */
  async ticket(t) {
    const where = t.wide ? "#review" : "#dialog", go = (name: string) => t.click(`${where} [data-go="${name}"]`), head = () => t.page.locator(`${where} .panelhead h3`).textContent(), text = () => t.page.locator(where).innerText(), row = () => t.page.locator(`${where} [data-go="ticket"]`).innerText();
    const kind = () => t.page.locator("#review").getAttribute("data-kind"), details = async () => { if (t.wide) return; if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); };
    const come = async (look: ReturnType<typeof data.ticketLook>) => { t.fx.tickets[ID.prs] = look; await t.go(); await t.go(session(ID.prs)); await t.settle(400); await details(); }, back = async () => { if (t.wide) await t.key("Escape"); else await t.click("#dialog .toside"); await t.settle(200); t.check(await head() === "Details", "back to the narrow sidebar"); };
    if (t.wide) await t.page.setViewportSize({ width: 1360, height: t.size.height });
    // While Linear is asked, the number is there and the conversation is not held up.
    t.fx.tickets[ID.prs] = data.mine(); t.fx.hold = /GET .*\/ticket\?profile=acme$/; await t.go(session(ID.prs)); await t.settle(400); await details();
    t.check((await row()).trim() === "ENG-123", `the number comes first, not ${await row()}`); await go("ticket"); t.check((await text()).includes("Asking Linear"), "it says that it asks"); await t.snap("asks"); t.fx.release(); await t.settle(300); t.check((await text()).includes("Two discounts"), "and the whole ticket follows"); await back();
    if (t.wide) t.check(await kind() === "side", "the sidebar stays open");
    t.check(/In Review/.test(await row()), "the status is on the row"); await t.snap("row"); await go("ticket"); await t.settle(200); await t.snap("whole");
    t.check(await t.page.locator(`${where} .panel img`).count() === 0 && (await text()).includes("the wrong page"), "an image of Linear shows its name only");
    t.check(await t.page.locator(`${where} .dochead a`).getAttribute("href") === data.ticket.url && await t.page.locator(`${where} .dochead a`).getAttribute("rel") === "noopener noreferrer", "it opens in Linear");
    await t.page.locator(`${where} .prcomment, ${where} .panel h4`).last().scrollIntoViewIfNeeded(); await t.snap("comments");
    // Hwee does not know yet what Claude is connected to: the first answer is not the last one.
    if (t.wide) { t.fx.on.set(`GET /api/sessions/${ID.prs}/ticket`, (_: any, url: URL) => (url.searchParams.has("peek") ? data.ticketLook({ set: true, wait: true }) : data.mine())); await t.go(); await t.go(session(ID.prs)); await t.settle(400); t.check(/In Review/.test(await row()), "it asks again when nobody looked yet"); t.fx.on.delete(`GET /api/sessions/${ID.prs}/ticket`); await go("ticket"); await t.settle(200); }
    // Linear fails: the old one stays.
    t.fx.tickets[ID.prs] = data.mine({ at: data.NOW - 12 * 60_000, problem: "Linear did not answer.", trouble: "down" }); await t.click(`${where} .dochead button:has-text("Reload")`); await t.settle(300);
    t.check(t.fx.log.some((l) => l.includes("fresh=1")) && /Linear did not answer\. This is from 1\dm ago\./.test(await text()) && (await text()).includes("Two discounts"), "the old ticket stays, with its age"); await t.snap("old");
    // Hwee itself fails, before there is any ticket: it does not ask for ever.
    const whole = `GET /api/sessions/${ID.prs}/ticket`; await back(); if (!t.wide) await shut(t); t.fx.tickets[ID.prs] = data.mine(); let n = 0;
    t.fx.on.set(whole, (_: any, url: URL) => { if (url.searchParams.has("peek")) return data.mine({ ticket: null, at: 0 }); n++; throw Object.assign(new Error("The server did not answer."), { status: 500 }); });
    await t.go(); await t.go(session(ID.prs)); await t.settle(400); await details(); await go("ticket"); await t.settle(200); t.check(n > 0 && !(await text()).includes("Asking Linear") && (await text()).includes("The server did not answer."), "it says that Hwee failed"); await t.snap("hwee-fails");
    t.fx.on.delete(whole); await t.click(`${where} .dochead button:has-text("Reload")`); await t.settle(300); t.check((await text()).includes("Two discounts") && !(await text()).includes("did not answer"), "Reload brings it");
    // Another ticket.
    await t.click(`${where} .dochead button:has-text("Switch")`); await t.settle(200); t.check(await head() === "Choose a ticket", "its name"); await t.snap("choose");
    t.fx.fail(`POST /api/sessions/${ID.prs}/ticket`, "Write the number of a ticket, for example ENG-123, or paste its link."); await t.page.locator(`${where} form input`).fill("hello"); await t.click(`${where} form button`); await t.settle(200); await t.snap("wrong-number"); t.check(await t.page.locator(`${where} form input`).inputValue() === "hello", "what you wrote stays");
    t.fx.on.set(`POST /api/sessions/${ID.prs}/ticket`, data.mine({ main: { id: "OPS-7", url: "https://linear.app/shop/issue/OPS-7", why: "you", service: "Linear" }, ticket: { ...data.ticket, id: "OPS-7", title: "Another one", status: { name: "Done", group: "done" }, text: "", talk: [], pulls: [], older: false, person: "", priority: "" } }));
    await quiet(t); await t.click(`${where} .tickets button >> nth=2`); await t.settle(300); t.check(t.fx.log.some((l) => l.includes(`/ticket {"profile":"acme","ticket":"OPS-7"}`)) && (await text()).includes("Another one") && (await text()).includes("You chose this ticket"), "the chosen one opens"); await t.snap("short-one");
    await t.click(`${where} .dochead button:has-text("Switch")`); await t.settle(200); await t.snap("choose-again"); t.fx.on.set(`POST /api/sessions/${ID.prs}/ticket`, data.ticketLook({ set: true, none: true, others: 3 }));
    await t.click(`${where} .choices button:has(b:text-is("No ticket for this session"))`); await t.settle(300); t.check(t.fx.log.some((l) => l.includes('/ticket {') && l.includes('"ticket":""')), "none is a choice"); await t.snap("none"); await quiet(t); t.fx.on.delete(`POST /api/sessions/${ID.prs}/ticket`);
    // No key, a key that is refused, and nothing at all.
    await come(data.mine({ set: false, ticket: null, at: 0, others: 0 })); await t.snap("row-not-connected"); await go("ticket"); await t.snap("not-connected"); t.check(!await t.page.locator(`${where} .dochead button:has-text("Reload")`).count(), "nothing to reload"); await t.click(`${where} .panel .btn.primary`); await t.settle(300); t.check(t.page.url().endsWith("#/settings/tickets"), "the button goes to the settings");
    await come(data.mine({ ticket: null, at: 0, problem: "Claude is not connected to Linear any more. Connect it again.", trouble: "login" })); await go("ticket"); await t.snap("login-again"); t.check((await text()).includes("Connect Linear again"), "it says what to do");
    await come(data.ticketLook({ others: 2 })); await t.snap("only-others"); await go("tickets"); t.fx.named = { list: [], more: 0, problem: "" }; await t.settle(200); await t.key("Escape");
    await come(data.ticketLook()); t.check(!await t.page.locator(`${where} [data-go^="ticket"]`).count(), "without a connection and a ticket there is nothing"); if (!t.wide) await shut(t);
    // An empty session with a key.
    if (t.wide) { t.fx.tickets[ID.seen] = data.ticketLook({ set: true }); t.fx.on.set(`GET /api/sessions/${ID.seen}/changes`, { folders: [] }); await t.go(session(ID.seen)); await t.settle(400); if (await kind() !== "side") await t.click("#views [data-kind=side]"); await t.settle(200); await t.snap("empty-connected"); await t.go(session(ID.prs)); await t.settle(400); }
    // A pull request while GitHub does not answer.
    t.fx.on.set(`GET /api/sessions/${ID.prs}/prs`, { prs: data.prs().slice(0, 1).map((p) => ({ ...p, old: { at: data.NOW - 12 * 60_000, why: "GitHub did not answer in 20 seconds." } })), more: 0 }); await open(t, "pull"); await t.settle(300); t.check(/This is from 1\dm ago\./.test(await text()), "an old answer of GitHub says so"); await t.snap("old-pull");
  },
  /** Changes to a ticket: the status, a comment, and its text for Claude. Nothing goes out without a press. */
  async ticketChange(t) {
    const where = t.wide ? "#review" : "#dialog", text = () => t.page.locator(where).innerText(), sent = (what: string) => t.fx.log.filter((l) => l.includes(`/${what} {`)), field = `${where} .ticketsay textarea`, state = () => t.page.locator(`${where} .tstate`).innerText();
    const openIt = async () => { await quiet(t); if (!t.wide) { if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); } await t.click(`${where} [data-go="ticket"]`); await t.settle(200); };
    const POST = (what: string) => `POST /api/sessions/${ID.prs}/${what}`, pick = async (name: string) => { await t.click(`${where} .tstate`); await t.settle(200); await t.click(`#dialog .choices button:has(b:text-is("${name}"))`); await t.settle(200); };
    if (t.wide) await t.page.setViewportSize({ width: 1360, height: t.size.height });
    t.fx.tickets[ID.prs] = data.mine(); await t.go(session(ID.prs)); await t.settle(400); await openIt(); await t.snap("ticket");
    // The status.
    await t.click(`${where} .tstate`); await t.settle(200); await t.snap("statuses"); t.check(await t.page.locator("#dialog .choices button").count() === 5 && await t.page.locator("#dialog .choices [aria-current]").innerText().then((x) => x.includes("In Review")), "the statuses of the team, with the one it has now"); t.check(!sent("ticketstatus").length, "opening the list changes nothing");
    await t.click('#dialog .choices [aria-current]'); await t.settle(200); t.check(!sent("ticketstatus").length && (await text()).includes("Two discounts"), "the same status sends nothing, and the ticket is there again");
    await pick("Done"); t.check(sent("ticketstatus").length === 1 && sent("ticketstatus")[0].includes('"ticket":"ENG-123","status":"s4"') && await state() === "Done", "one press, one change"); await t.snap("done"); await quiet(t);
    t.fx.hold = /POST .*ticketstatus/; await pick("In Progress"); t.check(await state() === "In Progress", "the new one shows before Linear answers"); t.fx.release(); await t.settle(300); await quiet(t);
    t.fx.fail(POST("ticketstatus"), "Linear did not answer.", 502); await pick("Backlog"); await t.settle(200); t.check(await state() === "In Progress", "a failed one goes back"); await t.snap("status-fails"); await quiet(t);
    t.fx.fail(POST("ticketstatus"), "Claude is not connected to Linear any more. Connect it again.", 403); await pick("Backlog"); await t.settle(200); await t.snap("may-not"); t.check((await t.page.locator("#dialog").innerText()).includes("Your change is not saved."), "it says what happened"); await t.key("Escape"); await t.settle(300); t.fx.on.delete(POST("ticketstatus")); if (!t.wide) await openIt(); t.check(await state() === "In Progress", "and the status is the old one");
    // A comment. What you wrote stays until Linear has it.
    await t.page.locator(field).scrollIntoViewIfNeeded(); t.check(await t.page.locator(`${where} .ticketsay .primary`).isDisabled(), "an empty one cannot go"); await type(t, field, "The total is right **now**."); await t.snap("comment"); t.check(!sent("ticketcomment").length, "writing sends nothing");
    await t.page.reload(); await t.settle(500); await openIt(); t.check(await t.page.locator(field).inputValue() === "The total is right **now**.", "after a reload the text is there");
    t.fx.fail(POST("ticketcomment"), "Linear did not answer, so Hwee does not know if this is saved. Look in Linear, or try again later.", 502); await t.page.locator(field).focus(); await t.key("Control+Enter"); await t.settle(300); await t.snap("comment-fails"); t.check(await t.page.locator(field).inputValue() === "The total is right **now**.", "a failed one stays in the field"); await quiet(t); t.fx.on.delete(POST("ticketcomment"));
    // Closed and opened again while it is on its way: it cannot go twice.
    t.fx.hold = /POST .*ticketcomment/; await t.click(`${where} .ticketsay .primary`); await t.settle(100); await t.snap("sending"); if (t.wide) await t.key("Escape"); else await t.click("#dialog .toside"); await t.settle(200); await t.click(`${where} [data-go="ticket"]`); await t.settle(200); t.check(await t.page.locator(`${where} .ticketsay .primary`).isDisabled(), "while it is on its way there is no second press");
    t.fx.release(); await t.settle(300); const tried = () => sent("ticketcomment").map((l) => Number(/"tried":(\d+)/.exec(l)![1])); t.check(tried().length === 2 && tried()[0] === 0 && tried()[1] > 1_700_000_000_000, `the second try says when the first one was: ${tried()}`);
    t.check(await t.page.locator(field).inputValue() === "" && (await t.page.locator(`${where} .prcomment`).last().innerText()).includes("The total is right now."), "it is in the ticket, and the field is empty"); await t.page.locator(field).scrollIntoViewIfNeeded(); await t.snap("comment-there"); await quiet(t);
    await type(t, field, "The same words."); await t.click(`${where} .ticketsay .primary`); await t.settle(300); t.check(tried()[2] === 0, "a new comment was not tried before"); await quiet(t);
    // For Claude: into the message box, and no further.
    await t.page.locator(`${where} .actions button:has-text("Give to Claude")`).scrollIntoViewIfNeeded(); await t.click(`${where} .actions button:has-text("Give to Claude")`); await t.settle(300); let value = await t.page.locator(box).inputValue(); await t.snap("for-claude");
    t.check(value.startsWith("Work on this Linear ticket: ENG-123, The total") && value.includes(data.ticket.url) && value.includes("\n> **dev-two** commented on"), "the ticket is in the message box"); t.check(!t.fx.log.some((l) => /POST .*\/(send|prompt|message)/.test(l)), "nothing is sent"); t.check(await t.page.locator(box).evaluate((e) => e === document.activeElement && !(e as HTMLTextAreaElement).selectionStart), "the cursor is at its start");
    t.check(!await t.page.locator("#dialog[open]").count(), "no window lies over it"); await t.page.locator(box).fill("First the tests."); await quiet(t); if (!t.wide) await openIt(); await t.click(`${where} .actions button:has-text("Give to Claude")`); await t.settle(300); value = await t.page.locator(box).inputValue(); t.check(value.startsWith("First the tests.\n\nWork on this"), "what you wrote stays before it"); await t.page.locator(box).fill(""); await quiet(t);
    // A key that does not work any more: there is nothing to press.
    t.fx.tickets[ID.prs] = data.mine({ problem: "Claude is not connected to Linear any more. Connect it again.", trouble: "login" }); await t.go(); await t.go(session(ID.prs)); await t.settle(400); await openIt(); t.check(!await t.page.locator(`${where} button.tstate, ${where} .ticketsay`).count(), "no change without a login"); await t.snap("no-change");
    // Another program has the session: there is no message box, so there is no button for it.
    const other = data.sessions().find((s) => s.control === "view"); if (other) { t.fx.tickets[other.id] = data.mine(); await t.go(session(other.id)); await t.settle(400); await openIt(); t.check(await t.page.locator(`${where} button.tstate`).count() === 1 && !await t.page.locator(`${where} button:has-text("Give to Claude")`).count(), "a session of another program gets no text"); }
  },
  /** The narrow right sidebar gets wider and narrower, with the mouse and with the keys. */
  /** Only the conversation and the message box. What you chose for the normal page stays as it is, whatever you open in between. */
  async focus(t) {
    const on = () => t.page.evaluate(() => document.body.classList.contains("focused")), seen = (s: string) => t.page.locator(`${s}:visible`).count(), kind = () => t.page.locator("#review").getAttribute("data-kind"), toggle = async () => { await t.key("Control+Shift+Period"); await t.settle(300); };
    const saved = () => t.page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /^(panel|size):/.test(k) && k !== "panel:focus").sort())), inBox = () => t.page.locator(box).evaluate((e) => e === document.activeElement);
    const parts = () => t.page.evaluate(() => ["#side", "#main", "#review"].map((s) => (document.querySelector(s) as HTMLElement).offsetWidth).join());
    t.fx.results[ID.prs] = data.results; t.fx.galleries[ID.prs] = data.pictures.gallery; t.fx.snapshot[ID.prs] = { work: data.work, todos: data.todos };
    if (t.phone) { // it always looks like that, so there is nothing to turn on
      await t.go(); await t.page.evaluate(() => localStorage.setItem("panel:focus", "on")); await t.page.reload(); await t.settle(400); await t.go(session(ID.prs)); await t.settle(300); t.check(!await on() && !await seen(".unfocus"), "a phone has no focus mode"); await menu(t); t.check(!await t.page.locator('#dialog :text("Focus mode")').count(), "nor a line for it"); return;
    }
    if (t.wide) await t.page.setViewportSize({ width: 1500, height: t.size.height });
    await t.go(session(ID.prs)); await t.settle(400); await t.page.locator(box).focus(); const before = await parts(), choices = await saved(); if (t.wide) t.check(await kind() === "side", "the right sidebar is open");
    await toggle(); t.check(await on() && !await seen("#side") && !await seen("#review") && !await seen("#views") && !await seen(".saved"), "only the conversation and the message box"); await t.snap("on");
    t.check(await seen("#foot select[name=mode]") === 1 && await seen("#topaction button") === 2, "what Claude may do, the menu and the way out stay"); t.check(await inBox(), "the cursor stays in the message box"); t.check(await t.page.locator(".unfocus").evaluate((e) => innerWidth - e.getBoundingClientRect().right < 20), "the way out is at the right edge");
    t.check(await t.page.locator(".top .show small").innerText() === "6" && (await t.page.locator(".top .show").getAttribute("aria-label"))!.endsWith("6 need you"), "how many others need you");
    await toggle(); t.check(!await on() && await parts() === before && await saved() === choices, `the page is as before: ${before}, not ${await parts()}`); await t.snap("off");
    // What you open in it does not count for the normal page.
    await toggle(); await t.key("Control+b"); t.check(await seen("#side") === 1 && await on(), "the list opens in it"); await t.snap("with-list"); await t.key("Escape"); t.check(!await seen("#side") && await on(), "Esc closes only the list");
    await t.click(".top .show"); await t.click(`#list [data-id="${ID.idle}"] a`); await t.settle(400); t.check(t.page.url().includes(ID.idle) && await on() && !await seen("#side"), "the list hides again when you choose a session");
    if (t.wide) { await t.key("Control+."); await t.settle(300); t.check(await kind() === "side" && await on(), "the details open in it"); await t.key("Control+."); await t.settle(300); t.check(await kind() === "", "and close"); }
    t.check(await saved() === choices, `the choices are the same: ${choices}, not ${await saved()}`);
    // The open session does not count itself, and nobody waiting is no number.
    await t.go(session(ID.bash)); await t.settle(400); t.check(await on(), "it stays on after a reload"); t.check(await t.page.locator(".top .show small").innerText() === "5", "the open session is not in the number"); await t.snap("asks");
    t.fx.sessions = t.fx.sessions.map((s) => (s.status === "needs-you" && s.id !== ID.waits ? { ...s, status: "idle" as const } : s)); await t.settle(6000); t.check((await t.page.locator(".top .show").getAttribute("aria-label"))!.endsWith("1 needs you"), "one needs you"); t.fx.sessions = t.fx.sessions.map((s) => (s.status === "needs-you" ? { ...s, status: "idle" as const } : s)); await t.settle(6000); t.check(!await t.page.locator(".top .show small").count(), "no number when nobody waits");
    // A limit that is almost used up shows, the others do not. Without one there is no empty bar.
    t.fx.snapshot[ID.idle] = { meter: data.meter }; await t.go(session(ID.idle)); await t.settle(400); t.check(await seen(".stats > *") === 1 && await seen(".stats .bad") === 1, "only the limit that is almost used up"); await t.snap("limit");
    t.fx.snapshot[ID.idle] = { meter: { ...data.meter, sevenDay: { ...data.meter.sevenDay, used: 20 } } }; await t.page.reload(); await t.settle(500); t.check(await t.page.locator(".stats > *").count() === 4, "the limits are there"); t.check(!await seen(".stats"), "no empty bar"); await t.snap("no-limit");
    // The settings and all sessions look as always.
    await t.go("#/settings/look"); t.check(!await on() && await seen("#side") === 1, "not in the settings"); await t.go(); t.check(!await on() && await seen("#side") === 1, "not on the page with all sessions");
    // The other ways in and out.
    await t.go(session(ID.prs)); await t.settle(400); t.check(await on(), "on in the next session"); await t.page.locator(box).focus(); await t.key("Escape"); await t.settle(300); t.check(!await on() && t.page.url().includes(ID.prs), "Esc leaves it, not the session"); if (t.wide) t.check(await kind() === "side", "a session opened in it gets its right sidebar"); await t.key("Escape"); await t.settle(300); t.check(!t.page.url().includes(ID.prs), "the next Esc leaves the session");
    await t.go(session(ID.idle)); await t.settle(400); await menu(t, "Focus mode"); await t.settle(300); t.check(await on(), "from the menu"); await t.click(".unfocus"); await t.settle(300); t.check(!await on() && await inBox(), "the button leaves it, and the cursor is in the message box");
    await t.key("Control+k"); await t.page.keyboard.type("focus mode"); await t.settle(); await t.key("Enter"); await t.settle(300); t.check(await on(), "from the search of actions"); await toggle();
    if (t.wide) { await open(t, "diff"); await toggle(); t.check(await kind() === "" && await on(), "it closes the changes"); await t.click("#log"); await toggle(); }
  },
  async sideSize(t) {
    if (!t.wide) return;
    const size = (w: number) => t.page.setViewportSize({ width: w, height: t.size.height }), wide = (s: string) => t.page.locator(s).evaluate((e) => (e as HTMLElement).offsetWidth), sep = t.page.locator("#review > .sep"), kind = () => t.page.locator("#review").getAttribute("data-kind");
    const drag = async (by: number) => { const at = (await sep.boundingBox())!; await t.page.mouse.move(at.x + 4, 300); await t.page.mouse.down(); await t.page.mouse.move(at.x + 4 + by, 300, { steps: 6 }); await t.page.mouse.up(); await t.settle(100); };
    t.fx.tickets[ID.prs] = data.mine(); t.fx.results[ID.prs] = data.results; await size(1500); await t.go(session(ID.prs)); await t.settle(400); t.check(await wide("#review") === 320 && await sep.getAttribute("aria-label") === "Details width", "it starts with the normal width");
    await drag(-120); t.check(await wide("#review") === 440 && await wide("#side") === 300, `dragged to 440, not ${await wide("#review")}`); await t.snap("wider");
    await t.page.reload(); await t.settle(500); t.check(await wide("#review") === 440, "after a reload it is the same"); await t.go(session(ID.idle)); await t.settle(400); if (await kind() !== "side") await t.click("#views [data-kind=side]"); await t.settle(200); t.check(await wide("#review") === 440, "in another session too"); await t.go(session(ID.prs)); await t.settle(400);
    await t.click('#review [data-go="ticket"]'); await t.settle(200); t.check(await sep.getAttribute("aria-label") === "Review width" && await wide("#review") > 440, "what you open beside it has its own width"); await sep.focus(); await t.key("ArrowLeft"); await t.key("Escape"); await t.settle(300); t.check(await wide("#review") === 440, "and leaves this one alone");
    await sep.focus(); await t.key("ArrowLeft"); t.check(await wide("#review") === 464, "the arrow keys move it"); await t.key("End"); t.check(await wide("#review") === 600, `the widest is 600, not ${await wide("#review")}`); await t.snap("widest"); await t.key("Home"); t.check(await wide("#review") === 260, "the narrowest is 260"); await t.snap("narrowest"); for (let n = 0; n < 4; n++) { const over = await t.page.locator("#review").evaluate((e) => { const all = [...e.querySelectorAll<HTMLElement>(".sidetools, .sidetools button")]; return all.some((x) => x.scrollWidth > x.clientWidth) || all.at(-1)!.getBoundingClientRect().right > innerWidth; }); t.check(!over, `the tools fit at ${await wide("#review")}`); await t.key("ArrowLeft"); }
    // The widest, on a window that gets small: the conversation keeps its room.
    await t.key("End"); await size(1200); await t.settle(300); if (await kind() !== "side") await t.click("#views [data-kind=side]"); await t.settle(200); t.check(await wide("#main") >= 360 && await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "everything fits at 1200 px"); await t.snap("widest-at-1200"); await size(1500); await t.settle(300);
    await sep.dblclick(); t.check(await wide("#review") === 320, "a double click brings the normal width back"); await drag(260); await t.settle(300); t.check(await kind() === "", "dragged to the edge it closes"); await t.click("#views [data-kind=side]"); await t.settle(300); t.check(await wide("#review") === 320, "and comes back with the width it had");
    await sep.focus(); await t.key("Enter"); await t.settle(300); t.check(await kind() === "", "Enter closes it too");
  },
  /** A ticket of a service desk in Jira: the same view, with its own words. */
  async ticketJira(t) {
    const where = t.wide ? "#review" : "#dialog", text = () => t.page.locator(where).innerText(); if (t.wide) await t.page.setViewportSize({ width: 1360, height: t.size.height }); t.fx.tickets[ID.prs] = data.deskLook(); await t.go(session(ID.prs)); await t.settle(400);
    if (!t.wide) { if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); } await t.click(`${where} [data-go="ticket"]`); await t.settle(200); await t.snap("ticket");
    const all = await text(); t.check(all.includes("Open in Jira") && all.includes("Send to Jira") && all.includes("The customer does not.") && !all.includes("Linear"), "it is from Jira, and a comment is for the team");
    await t.click(`${where} .tstate`); await t.settle(200); await t.click('#dialog .choices button:has(b:text-is("Done"))'); await t.settle(300); t.check(t.fx.log.some((l) => l.includes('"ticket":"HELP-12","status":"31"')) && (await t.page.locator(`${where} .tstate`).innerText()) === "Done", "its status changes"); await quiet(t);
    await t.click(`${where} button:has-text("Give to Claude")`); await t.settle(300); t.check((await t.page.locator(box).inputValue()).startsWith("Work on this Jira ticket: HELP-12"), "Claude gets it as a Jira ticket"); await quiet(t);
  },
  /** What Claude is connected to, in the settings. */
  async ticketLinks(t) {
    t.fx.links.private = [{ ...data.links[0], state: "login", where: ["shop"] }, { ...data.links[1], state: "down", where: ["acme.atlassian.net"], how: "claude" }, { ...data.links[2], state: "on", where: [], how: "claude" }]; t.fx.hold = /tickets\/links.*fresh/; await t.go("#/settings/tickets"); await t.settle(300);
    const place = (n: number) => t.page.locator(".ticketlinks").nth(n), again = place(0).locator("button.btn"); t.check(await again.isDisabled() && (await place(0).innerText()).includes("Looking at the connections"), "it looks by itself, and says so"); t.check((await place(1).innerText()).includes("Log in again"), "what is known comes first"); t.check((await place(1).innerText()).includes("Claude may not read it") && (await place(1).innerText()).includes("How to allow it"), "a login without a workspace of Bitbucket says so"); await t.snap("looks");
    t.fx.release(); await t.settle(300); const first = await place(0).innerText(); t.check(first.includes("Connected to shop") && first.includes("Not connected"), `one is there and one is not: ${first}`); await t.snap("links");
    await place(0).locator("summary").first().click(); await t.settle(100); t.check(await place(0).locator(".command code").first().innerText() === data.links[1].how, "the command to connect it"); await t.snap("how");
    t.fx.links.acme = data.links.map((l) => ({ ...l, state: "on" as const, where: l.service === "Jira" ? ["acme.atlassian.net", "a-very-long-name-of-a-site.atlassian.net"] : l.service === "Bitbucket" ? ["acme", "someone"] : ["shop"] })); await again.click(); await t.settle(300); t.check((await place(0).innerText()).includes("Connected to acme.atlassian.net"), "Look again shows the new one"); await t.snap("both");
    t.fx.fail("GET /api/tickets/links", "The server did not answer."); await again.click(); await t.settle(300); t.check((await place(0).innerText()).includes("The server did not answer.") && (await place(0).innerText()).includes("Connected to shop"), "a failure takes nothing away"); await t.snap("fails"); t.fx.on.clear();
    t.check(!await t.page.locator("input[type=password]").count(), "it never asks for a key");
  },
  /** Hwee leaves one service of one profile alone, and takes it back. */
  async ticketOff(t) {
    t.fx.links.acme = [data.linked.Linear, data.linked.Jira, data.linked.Bitbucket]; await t.go("#/settings/tickets"); await t.settle(400);
    const place = (n: number) => t.page.locator(".ticketlinks").nth(n), row = (n: number, s: string) => place(n).locator("p", { hasText: s }), press = async (n: number, s: string) => { await row(n, s).locator("button").click(); await t.settle(200); };
    t.check(await place(1).locator("p button").count() === 1, "what is not connected has nothing to disconnect"); await t.snap("on");
    await press(0, "Jira"); const text = await row(0, "Jira").innerText(); t.check(text.includes("Disconnected") && text.includes("Connect") && (await row(0, "Linear").innerText()).includes("Connected to shop") && (await row(1, "Linear").innerText()).includes("Connected"), `only this one is off: ${text}`); await t.snap("one-off");
    await press(0, "Linear"); t.check(await place(0).locator(".actions button").count() === 1, "one is still on"); await press(0, "Bitbucket"); t.check(!await place(0).locator(".actions button").count() && await place(1).locator(".actions button").count() === 1, "with all off there is nothing to look at"); await t.snap("all-off");
    t.fx.hold = /tickets\/connect/; await row(0, "Jira").locator("button").click(); await t.settle(200); t.check((await row(0, "Jira").innerText()).includes("Connecting…") && await row(0, "Linear").locator("button").isDisabled(), "it says that it works"); await t.snap("connecting"); t.fx.release(); await t.settle(300); t.check((await row(0, "Jira").innerText()).includes("Connected to acme.atlassian.net"), "it is back");
    t.fx.fail("POST /api/tickets/connect", "The server did not answer."); await press(0, "Jira"); t.check((await place(0).innerText()).includes("The server did not answer.") && (await row(0, "Jira").innerText()).includes("Connected to"), "a failure changes nothing"); t.fx.on.clear();
    // A session that names a ticket of it.
    t.fx.tickets[ID.prs] = data.mine({ set: false, off: true, ticket: null, at: 0 }); if (t.wide) await t.page.setViewportSize({ width: 1360, height: t.size.height }); await t.go(session(ID.prs)); await t.settle(400); const where = t.wide ? "#review" : "#dialog";
    if (!t.wide) { if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); } await t.click(`${where} [data-go="ticket"]`); await t.settle(200); const shown = await t.page.locator(where).innerText(); t.check(shown.includes("You disconnected Linear in this profile") && shown.includes("Open in Linear") && !shown.includes("Reload"), `the ticket says why it is empty: ${shown}`); await t.snap("ticket");
    await t.page.locator(where).getByRole("button", { name: "Connect Linear", exact: true }).click(); await t.settle(300); t.check(await t.page.evaluate(() => location.hash) === "#/settings/tickets", "one click to the settings");
    // There and back: the session shows how it is now, without a reload of the page.
    const back = async () => { await t.go(session(ID.prs)); await t.settle(400); if (!t.wide) { if (t.phone) await menu(t, "Details"); else await t.click("#views [data-kind=side]"); await t.settle(200); } return t.page.locator(where).innerText(); };
    t.fx.tickets[ID.prs] = data.mine(); const on = await back(); t.check(on.includes(data.ticket.title), `connected again, its title is there: ${on}`);
    if (!t.wide) await shut(t); await t.go("#/settings/tickets"); await t.settle(300); t.fx.tickets[ID.prs] = data.mine({ set: false, off: true, ticket: null, at: 0 }); const off = await back(); t.check(off.includes("ENG-123") && !off.includes(data.ticket.title), `disconnected, its title is gone: ${off}`);
  },
  /** The signs in the header: each opens its window, and its name shows under the mouse. */
  async tools(t) {
    if (t.phone) return;
    await t.go(session(ID.prs)); await t.snap("header");
    for (const [sign, name, title] of [["search", "search", "Search"], ["history", "prompts", "Earlier prompts"], ["copy", "copy", "Copy conversation"], ["plug", "mcp", "MCP servers"]]) {
      if (!await t.page.locator(".sidetools:visible").count()) await t.click("#views [data-kind=side]");
      await t.click(`.sidetools [data-tool=${sign}]`); t.check((await t.page.locator("#dialog .panelhead h3").textContent()) === title, `${name} opens its window`); await t.snap(name); await shut(t);
    }
    for (const kind of ["diff", "pull", "side"]) { await t.page.locator(`#views [data-kind=${kind}]`).hover(); await t.page.waitForTimeout(500); await t.snap(`${kind}-name`); }
    await open(t, "page"); await t.settle(400); await t.snap("beside-a-file");
    await t.go(session(ID.terminal)); await t.snap("in-a-terminal");
  },
  /** The number on the icon and the choice for the buttons. What the notification itself does: page-check/pushes.ts. */
  async icon(t) {
    const { page, fx } = t;
    await page.addInitScript(() => {
      const w = window as any, sub = { endpoint: "https://push.example.com/1", toJSON: () => ({ endpoint: "https://push.example.com/1" }), unsubscribe: async () => { w.sub = null; return true; } }; w.sub = sub; w.icon = [];
      Object.defineProperty(Notification, "permission", { get: () => "granted" }); if (location.search === "?iphone") Object.defineProperty(Notification, "maxActions", { value: undefined });
      PushManager.prototype.getSubscription = async () => w.sub; (navigator as any).setAppBadge = async (n: number) => { w.icon.push(n); }; (navigator as any).clearAppBadge = async () => { w.icon.push("none"); };
    });
    const icon = () => page.evaluate(() => (window as any).icon.at(-1)), own = fx.sessions.filter((s) => s.status === "needs-you" || (s.asks && s.status === "idle")).length, saved = () => fx.log.findLast((l) => l.startsWith("POST /api/push/on"))!;
    await t.go(); await t.settle(5100); t.check(own > 0 && await icon() === own + 2, `the shown profile is counted here and the other one by the server: ${await icon()}, not ${own + 2}`);
    fx.waiting = { acme: 9, private: 0 }; await t.settle(5100); t.check(await icon() === own, "the other profile has none now");
    fx.waiting = { acme: 9 }; await t.settle(5100); const was = await page.evaluate(() => (window as any).icon.length); await t.settle(5100); t.check(await page.evaluate(() => (window as any).icon.length) === was, "one that is not known: the number stays"); fx.waiting = { acme: 9, private: 1 }; await t.settle(5100);
    await quiet(t); await t.click("#bell"); const mute = page.locator('#dialog label:has-text("Sessions of Acme") input'); await mute.click(); await t.settle(200); t.check(await icon() === 1, "a profile that is off does not count");
    await page.locator('#dialog label:has-text("Sessions of Private") input').click(); await t.settle(200); t.check(await icon() === 0, "and 0 takes the number away"); await mute.click(); await t.settle(200);
    const choice = page.locator('#dialog label:has-text("Allow and Deny") input'); t.check(!(await choice.isChecked()) && saved().includes('"buttons":false'), "the buttons are off at first, and the server knows it");
    await choice.click(); await t.settle(200); await t.snap("buttons-on"); t.check(saved().includes('"buttons":true'), "the server knows the choice"); t.check((await page.locator("#dialog").innerText()).includes("a short command with its buttons"), "the text says what you see now");
    fx.fail("POST /api/push/on", "Could not save."); await choice.click(); await t.settle(200); t.check(await choice.isChecked(), "it goes back when the server did not save it"); fx.on.clear(); await quiet(t);
    await t.click('#dialog button:text-is("Turn off")'); await t.settle(200); t.check(await icon() === "none", "without notifications the icon has no number");
    await page.goto(`${new URL(page.url()).origin}/?iphone#/`); await t.settle(); await t.click("#bell"); await t.snap("iphone"); t.check(!(await choice.count()) && saved().includes('"buttons":false'), "a device without such buttons has no choice, also when it was on"); t.check((await page.locator("#dialog").innerText()).includes("not the request"), "and its text is the old one");
  },
  async bell(t) {
    await t.page.addInitScript(() => {
      const w = window as any; w.permission = "denied"; w.sub = null;
      Object.defineProperty(Notification, "permission", { get: () => w.permission }); Notification.requestPermission = async () => (w.permission = "granted");
      PushManager.prototype.getSubscription = async () => w.sub;
      PushManager.prototype.subscribe = async () => (w.sub = { endpoint: "https://push.example.com/1", toJSON: () => ({ endpoint: "https://push.example.com/1" }), unsubscribe: async () => { w.sub = null; return true; } }) as any;
    });
    await t.go(); await t.click("#bell"); await t.snap("blocked"); await shut(t);
    await t.page.evaluate(() => { (window as any).permission = "default"; }); await t.click("#bell"); await t.snap("off");
    await t.click('#dialog button:text-is("Turn on")'); await t.page.waitForTimeout(400); await t.snap("on");
    await t.page.locator('#dialog label:has-text("When Claude finishes") input').click(); await t.snap("finish-too");
    await t.page.locator('#dialog label:has-text("Sessions of Private") input').click(); await t.snap("acme-only"); t.check(t.fx.log.at(-1)!.includes('"mute":["private"]'), "the server knows that Private is off");
    t.fx.fail("POST /api/push/on", "Could not save."); await t.page.locator('#dialog label:has-text("5-hour") input').click(); await t.snap("change-fails"); t.fx.on.clear();
    await t.click('#dialog button:text-is("Send a test")'); await t.snap("test-sent"); await t.click('#dialog button:text-is("Turn off")'); await t.snap("off-again"); await shut(t); await quiet(t);
    await t.click("#install"); await t.snap("install");
  },
  async paste(t) {
    const paste = (types: Record<string, string>, file = true) => t.page.evaluate(([types, file]) => { const d = new DataTransfer(); for (const [k, v] of Object.entries(types as object)) d.setData(k, v); if (file) d.items.add(new File(["x"], "a.pdf", { type: "application/pdf" })); document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, [types, file] as const);
    const drag = (kind: string) => t.page.evaluate((kind) => { const d = new DataTransfer(); d.items.add(new File(["x"], "b.pdf", { type: "application/pdf" })); document.body.dispatchEvent(new DragEvent(kind, { dataTransfer: d, bubbles: true, cancelable: true })); }, kind);
    await t.go(); await paste({}); await t.snap("home"); await paste({ "text/plain": "a", "text/html": "<b>a</b>" }); await t.snap("office-text");
    await drag("dragover"); await t.snap("drag"); await drag("dragleave"); await t.snap("drag-left"); await drag("drop"); await t.snap("dropped");
    await t.page.evaluate((s) => (document.querySelector(`${s} button[title=Reply]`) as HTMLElement).click(), row(ID.idle)); await t.settle(); await paste({}); await t.snap("reply");
    await t.go(session(ID.idle)); await paste({}); await t.snap("session"); await t.go(session(ID.seen)); await paste({}); await t.snap("no-box");
  },
  /** The colours of a command, a skill and a file while you write. */
  async paint(t) {
    await t.go(); const clear = async (where: string) => { await t.page.locator(where).fill(""); await t.settle(); };
    await type(t, home, "! git st"); await t.snap("command"); await clear(home);
    await type(t, home, "/revi"); await t.snap("skill-not-finished"); await t.settle(800); await t.snap("skill-not-found"); await clear(home);
    await type(t, home, "/review the @src/total.ts, "); await t.snap("skill-and-file"); await type(t, home, 'and @nothing.ts or @sam or @"a file.txt" end '); await t.settle(800); await t.snap("a-file-is-missing");
    await t.page.locator(home).blur(); await t.snap("left"); await t.page.locator(home).fill("line one @docs/notes.md\n".repeat(12)); await t.settle(); await t.page.evaluate((h) => { document.querySelector(h)!.scrollTop = 60; }, home); await t.snap("long-text-scrolled");
    await clear(home); await t.go(session(ID.idle)); await type(t, box, "/clear now"); await t.settle(800); await t.snap("in-a-session"); await clear(box); await type(t, box, "! ls"); await t.snap("command-in-a-session"); await t.settle(20_100); await type(t, box, " -la"); await t.snap("asks-again-later");
  },
  async liveOutput(t) {
    const pre = t.page.locator(".shell pre").last(), end = () => pre.evaluate((p) => p.scrollHeight - p.scrollTop - p.clientHeight < 2), item = (output = "") => ({ type: "item", item: { kind: "shell", id: "l1", command: "npm test", output, running: true } });
    const lines = (from: number, n: number) => Array.from({ length: n }, (_, i) => `line ${from + i}\n`).join(""), send = async (...e: object[]) => { t.fx.send(ID.idle, ...e); await t.settle(); };
    await t.go(session(ID.idle)); await send(item()); t.check(await pre.innerText() === "Running…", "it runs, without output"); t.check((await t.page.locator(".shell .runs button").allInnerTexts()).join() === "Move to terminal,Stop", "what you can do with it"); await t.snap("starts");
    await send({ type: "output", id: "l1", text: "first\n" }); t.check(await pre.innerText().then((x) => x.trim()) === "first", "the first output takes the place of Running"); await t.snap("first-output");
    await send({ type: "output", id: "l1", text: lines(1, 60) }); t.check(await end(), "you see the newest line"); await t.snap("scrolls-along");
    await pre.evaluate((p) => { p.scrollTop = 0; }); await t.settle(); await send({ type: "output", id: "l1", text: lines(61, 5) }); t.check(await pre.evaluate((p) => p.scrollTop) === 0, "when you scroll up, it stays there"); await t.snap("stays");
    await send({ type: "output", id: "other", text: "NOT HERE" }); t.check(!(await pre.innerText()).includes("NOT HERE"), "another command");
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "Go", uuid: "u1" }, item(`first\n${lines(1, 66)}`).item] }; t.fx.send(ID.idle, { type: "closed" }); await t.settle(); t.check((await pre.innerText()).trim().endsWith("line 66"), "a new connection has the output until now"); await t.snap("again-after-a-new-connection");
    await t.click('.shell .runs button:has-text("Stop")'); t.check(t.fx.log.some((l) => /POST .*stopshell/.test(l)), "Stop is asked for");
    await send({ type: "shell", id: "l1", output: "first\nStopped.", failed: true }); t.check(await pre.innerText() === "first\nStopped." && await t.page.locator(".shell .runs").count() === 0, "the end replaces it"); await t.snap("ended");
  },
  async terminal(t) {
    const frame = () => t.page.frames().find((f) => f.url().includes("/terminal.html"))!, rows = () => frame().evaluate(() => document.querySelector<HTMLElement>(".xterm-rows")!.innerText.replaceAll("\u00a0", " ")), tabs = () => t.page.locator(".termtab").allInnerTexts().then((all) => all.map((x) => x.trim()));
    const show = async () => { if (t.phone) { await menu(t); await t.click(".tiles [data-kind=term]"); } else await t.click("#views [data-kind=term]"); await t.settle(300); }, shows = async (what: string) => { for (let i = 0; i < 40 && !(await rows().catch(() => "")).includes(what); i++) await t.settle(100); t.check((await rows()).includes(what), `the screen has "${what}"`); };
    const box = "#foot textarea", keys = (what: string) => t.click(`.term .keys button:has-text("${what}")`), sent = (what: string) => t.fx.log.filter((l) => l.includes(what)).length;
    await t.go(session(ID.idle)); await show(); await shows("~/dev/shop $"); t.check(sent("POST /api/terminals/open") === 1, "the first look opens one"); t.check((await tabs()).join() === "zsh", "one tab"); t.check(t.fx.typed.some((m) => /^1\{"type":"colours","text":"rgb:/.test(m)), "the shell knows the colours"); await t.snap("first");
    if (t.phone) await t.page.locator(".term iframe").tap(); else t.check(await t.page.evaluate(() => document.activeElement?.tagName) === "IFRAME", "you can type at once");
    await t.page.keyboard.type("ls"); await t.settle(); t.check(t.fx.typed.filter((m) => m[0] === "0").join("") === "0l0s", "the keys go to the shell");
    t.fx.tell("t1", "ls\r\n\x1b[34msrc\x1b[0m  \x1b[31mfailed\x1b[0m\r\n~/dev/shop $ "); await shows("failed"); t.fx.tell("t1", { type: "name", name: "vim", busy: true }); await t.settle(); t.check((await tabs()).join() === "vim", "the tab has the name of the program"); await t.snap("a-program-runs");
    const typed = t.fx.typed.length; t.fx.tell("t1", "\x1b[c\x1b[6n\x1b]11;?\x07\x1b[?25$p"); await t.settle(300); t.check(t.fx.typed.length === typed, "the page answers nothing that a program asks: the server does");
    await t.click('.termtab [aria-label^="Close"]'); t.check(await t.page.locator("#dialog h3").last().innerText().then((x) => x.includes("Close this terminal?")), "it asks first when a program runs"); await t.snap("asks-before-it-closes"); await t.page.locator("#dialog .btn:has-text('Cancel')").click(); await t.settle(300);
    if (!await t.page.locator(".term").isVisible()) await show(); await shows("~/dev/shop $");
    await keys("Copy"); t.check((await t.page.locator("#toast").innerText()).includes("Select some text"), "nothing to copy yet");
    await t.click('.termtabs [aria-label="New terminal"]'); await t.settle(300); t.check((await tabs()).length === 2, "a second tab"); t.fx.terminals = [...t.fx.terminals, { ...t.fx.terminals[0], id: "t9", session: ID.prs, name: "node", busy: true }]; await t.settle(5_100); t.check(await t.page.locator(".termtabs select").count() === 1, "those of other sessions"); await t.snap("two-tabs-and-another-session");
    t.fx.screens.t2 = "after a break $ "; t.fx.hold = /GET \/api\/terminals/; t.fx.cut(); await t.settle(200); t.check(await t.page.locator(".term .soft:has-text('Connection lost')").count() === 1, "it says that the line broke"); await t.snap("connection-lost"); t.fx.release(); await t.settle(2_200); await shows("after a break"); t.check(await t.page.locator(".term .soft").count() === 0, "it comes back by itself");
    t.fx.tell("t2", { type: "exit", code: 0, odd: false }); await t.settle(300); t.check((await tabs()).length === 1, "a shell that ended is gone"); t.fx.terminals = t.fx.terminals.filter((x) => x.id !== "t2");
    await shows("~/dev/shop $"); t.fx.tell("t1", { type: "exit", code: 137, odd: true }); await t.settle(300); t.check((await t.page.locator(".term .lead").innerText()).includes("by force"), "why it ended"); await t.snap("ended-by-force"); t.fx.terminals = t.fx.terminals.filter((x) => x.id !== "t1");
    await t.click(".term .lead .btn"); await t.settle(400); t.check(await t.page.locator(".term").count() === 0, "with the last one the panel closes");
    await show(); await shows("$"); await keys("Ask Claude"); await t.settle(300); t.check(/^From my terminal:\n```text\n[^]*\$\n```\n$/.test(await t.page.locator(box).inputValue()), "it is in the message box, and not sent"); t.check(!t.fx.log.some((l) => /POST .*message/.test(l)), "Claude gets nothing by itself"); await t.snap("in-the-message-box"); await t.page.locator(box).fill("");
    if (!t.phone) {
      if (!await t.page.locator(".term").isVisible()) await show();
      await t.page.locator(".term iframe").click(); await t.settle(); await t.key("Shift+Escape"); await t.settle(400); t.check(await t.page.locator(".term").count() === 0, "Shift+Esc leaves it");
      await t.key("Control+Backquote"); await t.settle(400); t.check(await t.page.locator(".term").count() === 1, "the key opens it"); await shows("$"); await t.key("Control+Backquote"); await t.settle(400); t.check(await t.page.locator(".term").count() === 0, "the same key closes it");
    }
    t.fx.fail("GET /api/terminals", "This is the public address. Turn on Tailscale on this device to use a terminal.", 403); await show(); t.check((await t.page.locator(".term .error").innerText()).includes("public address"), "why there is none"); await t.snap("not-at-the-public-address");
  },
  async toTerminal(t) {
    const send = async (...e: object[]) => { t.fx.send(ID.idle, ...e); await t.settle(); }, opens = () => t.fx.log.filter((l) => l.startsWith("POST /api/terminals/open")), shut = async () => { if (await t.page.locator("dialog[open] .term").count()) await t.click('dialog[open] [aria-label="Close"]'); else if (await t.page.locator("#review .term").count()) await t.click("#review .panelhead .ico"); await t.settle(300); };
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "Go", uuid: "u1" }, { kind: "text", text: "Log in there:\n\n```bash\ngh auth login && sudo apt install jq\n```\n\nOn your Mac:\n\n```bash\nbrew install jq\n```", uuid: "a1" }] };
    await t.go(session(ID.idle)); t.check(await t.page.locator('.code .runs button:has-text("Open in terminal")').count() === 1, "for the one that Run cannot do, and not for a Mac"); await t.snap("the-button");
    await t.click('.code .runs button:has-text("Open in terminal")'); await t.settle(300); t.check(opens().length === 1 && opens()[0].includes("sudo apt install jq"), "the command goes along"); await t.snap("typed-there"); await shut();
    await send({ type: "item", item: { kind: "shell", id: "l1", command: "npm run dev", output: "ready\n", running: true } }); await t.click('.shell .runs button:has-text("Move to terminal")'); await t.snap("asks-before-it-moves"); t.check(!t.fx.log.some((l) => /stopshell/.test(l)), "not before your yes");
    await t.click("#dialog .btn.primary"); await t.settle(300); t.check(t.fx.log.some((l) => /stopshell.*l1/.test(l)) && opens().at(-1)!.includes("npm run dev"), "it stops here, and is typed there"); await shut();
    await send({ type: "shell", id: "l1", output: "ready\nStopped after 2 minutes.", failed: true }); t.check(await t.page.locator('.shell .runs button:has-text("Open in terminal")').count() === 1, "after the limit too"); await t.snap("took-too-long");
  },
  async runs(t) {
    const run = (n: number, what: string) => t.page.locator(".code").nth(n).locator(`.runs button:has(span:text-is("${what}"))`), shell = (id: string, command: string, running = true) => ({ type: "item", item: { kind: "shell", id, command, output: "", running } });
    const press = async (n: number, what: string) => { const b = run(n, what); if (t.phone) await b.tap(); else await b.click(); await t.settle(250); };
    t.fx.snapshot[ID.idle] = { items: [{ kind: "user", text: "/review what @docs/notes.md says, and @sam", uuid: "u1" }, { kind: "text", text: data.commands, uuid: "a1" }] };
    await t.go(session(ID.idle)); await t.snap("buttons"); await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; });
    t.fx.hold = /POST .*run/; await press(0, "Run"); await t.snap("starting"); t.fx.release(); await t.settle(); t.fx.send(ID.idle, shell("s1", "npm test")); await t.snap("running");
    await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); await press(0, "Stop"); await t.snap("stop-asked"); t.fx.send(ID.idle, { type: "shell", id: "s1", output: "Stopped.", failed: true }); await t.snap("failed");
    await press(0, "Failed"); await t.snap("shows-the-output"); await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 0; }); await press(0, "Run again"); t.fx.send(ID.idle, shell("s2", "npm test")); await t.settle(); t.fx.send(ID.idle, { type: "shell", id: "s2", output: "ok", failed: false }); await t.snap("done");
    await press(1, "Run"); await t.snap("asks-first"); await t.click("#dialog .actions .btn"); await t.snap("cancelled"); await press(1, "Run"); await t.click("#dialog .danger"); await t.snap("risky-runs");
    await press(2, "Edit"); await t.snap("edit-marks-the-blank"); await press(0, "Edit"); await t.snap("replace"); await t.click("#dialog .primary"); await t.snap("replaced");
    t.fx.fail(`POST /api/sessions/${ID.idle}/run`, "Too many shells."); await press(5, "Run"); if (await t.page.locator("#dialog[open]").count()) await t.click("#dialog .primary"); await t.snap("run-fails"); t.fx.on.clear(); await quiet(t);
    await t.page.evaluate(() => { document.querySelector("#log")!.scrollTop = 9999; }); await press(8, "Run"); await t.snap("long-line"); if (await t.page.locator("#dialog[open]").count()) { await t.click("#dialog .actions .btn"); }
    t.fx.settings.run = "always"; await t.settle(5100); await press(5, "Run"); await t.snap("always-asks"); await t.click("#dialog .actions .btn");
    t.fx.get(ID.idle).control = "background"; t.fx.send(ID.idle, { type: "closed" }); await t.snap("no-buttons-in-the-background");
    t.fx.snapshot[ID.stopped] = t.fx.snapshot[ID.idle]; await t.go(session(ID.stopped)); await t.snap("a-stopped-session-can-run");
    t.fx.snapshot[ID.seen] = t.fx.snapshot[ID.idle]; await t.go(session(ID.seen)); await t.snap("a-terminal-session-cannot");
  },
  async profiles(t) {
    const li = (name: string) => t.page.locator(`.profiles li:has(b:text-is("${name}"))`), posts = () => t.fx.log.filter((l) => l.startsWith("POST /api/profiles")), names = () => t.page.evaluate(() => [...document.querySelectorAll("#profile option")].map((o) => o.textContent).filter((n) => n !== "Settings…").join());
    await t.go(); await t.go("#/settings/profiles"); await t.snap("list"); t.check((await li("Acme").textContent())!.includes("Logged in as me@example.com (max)"), "says who is logged in");
    t.check((await li("Private").textContent())!.includes("claude auth login") && !(await li("Acme").textContent())!.includes("auth login"), "the command is only there when you are not logged in");
    await t.click('.setbody button:text-is("Add ~/.claude-client")'); await t.snap("found"); t.check(await t.page.locator(".profile input").first().inputValue() === "Client", "the name comes from the folder"); await t.click('#dialog button:text-is("Cancel")');
    await t.click('.setbody button:text-is("Add a profile")'); await t.page.locator(".profile input").first().fill("Work Two"); await t.settle(); t.check(await t.page.locator(".profile input").nth(1).inputValue() === "~/.claude-work-two", "the folder follows the name");
    await t.page.locator(".profile input").nth(1).fill("~/.claude-w"); await t.page.locator(".profile textarea").fill(" ~/dev/w \n\n"); await t.page.locator('.profile label:has(span:text-is("Purple"))').click(); await t.click('.profile [role="switch"]'); await t.snap("form");
    t.fx.fail("POST /api/profiles/save", "This Claude folder is in use."); await t.click('#dialog button:text-is("Add")'); await t.snap("refused"); t.fx.on.clear(); await t.click('#dialog button:text-is("Add")'); await t.snap("added");
    t.check(posts().at(-1) === 'POST /api/profiles/save {"dir":"~/.claude-w","name":"Work Two","folders":["~/dev/w"],"colour":"purple","keys":true,"sendsTo":[]}', `sends what you wrote: ${posts().at(-1)}`); t.check(await names() === "Acme,Private,Work Two", `the picker has it at once: ${await names()}`);
    await t.click('button[aria-label="Edit Private"]'); t.check(await t.page.locator(".profile input").nth(1).isDisabled(), "the Claude folder stays"); await t.page.locator(".profile input").first().fill("Home"); await t.click('#dialog button:text-is("Save")'); t.check(await names() === "Acme,Home,Work Two", "a new name is everywhere");
    await t.click('button[aria-label="Edit Acme"]'); const to = t.page.locator('.profile [role="switch"][data-set="Continue in Home"]'); t.check(await to.getAttribute("aria-checked") === "false", "a direction is off at first"); await to.scrollIntoViewIfNeeded(); await to.click(); await t.snap("may-continue-in");
    await t.click('#dialog button:text-is("Save")'); await t.settle(200); t.check(posts().at(-1)!.includes('"sendsTo":["private"]') && (await li("Acme").textContent())!.includes("Its sessions may continue in Home"), `one direction is on: ${posts().at(-1)}`); await quiet(t);
    t.fx.fail("POST /api/profiles/remove", "Sessions of Acme are open here. Close them first."); await t.click('button[aria-label="Remove Acme"]'); await t.snap("asks"); await t.click("#dialog .primary"); await t.snap("not-removed"); t.fx.on.clear();
    await t.click('.setbody button:text-is("Add a profile")'); await t.page.locator(".profile input").first().fill("Codex"); await t.page.locator(".profile select").selectOption("codex"); await t.snap("codex"); await t.click('#dialog button:text-is("Add")'); t.check(posts().at(-1) === 'POST /api/profiles/save {"dir":"~/.codex","agent":"codex","name":"Codex","folders":[],"keys":false,"sendsTo":[]}', `one of Codex: ${posts().at(-1)}`);
    await t.click('button[aria-label="Remove Codex"]'); await t.click("#dialog .primary"); await quiet(t);
    await t.click('button[aria-label="Remove Acme"]'); await t.click("#dialog .primary"); await t.snap("removed"); t.check(await names() === "Home,Work Two" && await t.page.locator("#profile-name").textContent() === "Home", "the page goes to a profile that is there");
    t.fx.fail("GET /api/profiles", "No answer."); await t.go("#/settings/look"); await t.go("#/settings/profiles"); await t.snap("fails");
  },
  /** A Mac has numbers and a warning of macOS, but no memory limit for a session. */
  async mac(t) {
    const rows = () => t.page.locator(".setbody").textContent();
    await t.go("#/settings/sessions"); t.check((await rows())!.includes("Memory for each session"), "on Linux the limit is there");
    t.fx.limits = false; t.fx.health = data.mac(); t.fx.on.set("GET /api/server/history", { points: data.points("day").map((p) => ({ ...p, windows: null, disk: 120_000 })) }); t.fx.on.set("GET /api/server", { ...data.users, health: t.fx.health, stacks: [], leftovers: [] });
    await t.page.reload(); await t.settle(600); await t.snap("sessions"); const text = (await rows())!;
    t.check(!text.includes("Memory for each session") && text.includes("Protect the server"), `only what works on a Mac: ${text.slice(0, 200)}`);
    await t.go(); await t.click(METER); await t.settle(300); await t.click('.server summary:text-is("Memory and disk over time")'); await t.settle(300); await t.snap("panel"); const panel = (await t.page.locator(".server").textContent())!;
    t.check(!/Windows|Ubuntu|Left over|Tests and dev servers/.test(panel) && await t.page.locator(".server .limits").count() === 1, `one limit, that of the disk: ${panel.slice(0, 200)}`); await shutAny(t);
    t.fx.health = data.mac("warn"); await t.settle(5100); await t.snap("low"); await t.click("#server"); await t.settle(300); t.check((await t.page.locator(".server .state").textContent())!.includes("macOS says that memory is low."), "macOS is named as the one who says it"); await t.snap("low-panel"); await shutAny(t);
  },
  /** A Linux without python3 and without systemd: no numbers and no limits, so nothing on the page speaks of them. */
  async unmeasured(t) {
    t.fx.measures = t.fx.limits = false; t.fx.health = null; await t.go("#/settings/sessions"); await t.page.reload(); await t.settle(600); await t.snap("sessions");
    await t.go("#/server"); await t.settle(300); t.check(!(await t.page.locator("#dialog[open]").count()), "the address of the Server panel opens nothing");
    await t.key("Control+k"); await t.page.keyboard.type("memory"); t.check(!(await t.page.locator("#found").textContent())!.includes("Server"), "no Server in the palette"); await t.snap("palette");
  },
  /** Settings, Look, Width: Full is for the start page too. The other widths keep its own limit, and a phone has no choice. */
  async width(t) {
    t.fx.health = data.health("warn"); const parts = [".bar", ...(t.phone ? [] : ["#server"]), "#list", "#compose"], sizes = () => t.page.evaluate((all) => all.map((x) => Math.round(document.querySelector(x)!.getBoundingClientRect().width)), parts);
    const set = async (value: string) => { await t.page.evaluate((v) => localStorage.setItem("look:width", v), value); await t.page.reload(); await t.settle(400); };
    const whole = t.size.width, usual = Math.min(whole, 1200), all = (n: number) => JSON.stringify(parts.map(() => n));
    await t.go(); await t.settle(400);
    for (const [value, wanted] of [["normal", usual], ["narrow", usual], ["wide", usual], ["full", whole]] as const) { await set(value); const now = JSON.stringify(await sizes()); t.check(now === all(wanted), `${value}: ${parts.join(", ")} are ${now}, not ${wanted}`); }
    t.check(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing goes past the side of the screen"); await t.snap("full");
    if (!t.phone) t.check(await t.page.evaluate(() => { const box = document.querySelector<HTMLElement>("#search")!; box.hidden = false; return Math.round(box.getBoundingClientRect().width); }) === whole - 32, "the search box is as wide as the cards");
  },
  async settings(t) {
    const pick = async (group: string, name: string) => { await t.page.locator(`fieldset:has(legend:text-is("${group}")) label:has(span:text-is("${name}"))`).click(); await t.settle(250); };
    await t.go(session(ID.idle)); await t.go("#/settings"); await t.snap("first"); await t.go("#/settings/look"); await t.snap("look");
    for (const [group, name] of [["Theme", "Paper"], ["Main colour", "Purple"], ["Text font", "Inter"], ["Code font", "JetBrains Mono"], ["Text size", "Large"], ["Spacing", "Relaxed"], ["Added and removed lines", "Blue and orange"], ["Colour mark for each profile", "On"], ["Theme", "Black"]]) await pick(group, name);
    await t.snap("other-look"); await t.page.evaluate(() => { document.querySelector(".setbody")!.scrollTop = 9999; }); await t.snap("other-look-end");
    await t.go(session(ID.idle)); await t.snap("session-in-the-other-look"); await t.go(); await t.snap("list-in-the-other-look"); await t.go("#/settings/look"); await pick("Theme", "Dracula"); t.check((await t.page.locator('fieldset:has(legend:text-is("Light or dark"))').textContent())!.includes("The Dracula theme is always dark."), "Dracula has no light side"); await t.snap("dracula"); await t.go(session(ID.idle)); await t.snap("session-in-dracula"); await t.go("#/settings/look");
    await t.click('.setbody button:text-is("Reset look")'); await t.snap("reset"); await quiet(t);
    await t.go("#/settings/start"); await t.snap("start"); await t.page.locator(".setbody select").nth(1).selectOption("opus"); await t.settle(); await t.page.locator(".setbody select").nth(3).selectOption("plan"); await t.settle(); await t.click(".setbody .choices button"); await t.snap("start-changed");
    await t.page.locator(".setbody select").nth(0).selectOption("+"); await t.settle(); await t.snap("another-folder"); await t.page.locator("#dialog input").fill("~/dev/new/"); await t.click("#dialog .primary"); await t.snap("folder-saved"); await pick("Profile", "Private"); await t.snap("other-profile");
    await t.page.locator(".setbody select").nth(0).selectOption("+"); await t.settle(); await t.page.locator("#dialog input").fill("~/dev/"); await t.settle(200); await t.snap("folders-of-private"); await t.page.locator("#dialog input").fill("~/dev/acme"); await t.settle(200); await t.snap("folder-of-another-profile"); t.check(await t.page.locator("#dialog .primary").isDisabled(), "a folder of another profile is refused"); await t.click('#dialog button:text-is("Cancel")');
    await t.go("#/settings/messages"); await t.snap("messages"); await pick("Speech to text", "Fast"); await pick("Tool steps", "Open"); await pick("The Run button asks first", "Always"); if (!t.phone) { await pick("Enter key", "Makes a new line"); } await t.snap("messages-changed"); await t.click('.setbody button:text-is("Edit for Private")'); await t.snap("prompts-of-private"); await shut(t);
    await t.go("#/settings/notifications"); await t.snap("notifications"); await pick("Warn when this much of the 5-hour limit is used", "Never"); await t.click(".setbody .choices button"); await t.snap("quiet-hours"); await t.page.locator("input[type=time]").first().fill("07:00"); await t.settle(); await t.snap("same-times"); await quiet(t); await t.page.locator("input[type=time]").first().fill("21:30"); await t.settle(); await t.snap("other-times");
    await t.go("#/settings/sessions"); await t.snap("sessions"); await t.click(".setbody .choices button"); await pick("Close a session that did nothing for", "6 hours"); t.fx.fail("POST /api/settings", "This value is not allowed.", 400); await pick("Show stopped sessions of the last", "3 days"); await t.snap("not-saved"); t.fx.on.clear(); await quiet(t);
    await t.go("#/settings/security"); await t.snap("security"); await t.page.locator(".setbody input").nth(0).fill("old password"); await t.page.locator(".setbody input").nth(1).fill("new password"); await t.click(".setbody form .primary"); await t.snap("password-changed"); await quiet(t); await t.click('.setbody button:text-is("Log out all other devices")'); await t.snap("log-out-others"); await t.click("#dialog .primary"); await t.snap("others-logged-out"); await quiet(t);
    await t.click('.setbody button[aria-label="Log out iPhone, app"]'); await t.snap("log-out-one"); await t.click("#dialog .primary"); await t.settle(); await t.snap("only-this-device"); t.check((await t.page.locator(".setbody").innerText()).includes("Only this device is logged in."), "the other device is gone from the list"); await quiet(t);
    await t.click('.setbody button[aria-label="Remove the passkey of Mac, Chrome"]'); await t.snap("remove-a-passkey"); await t.click("#dialog .primary"); await t.settle(); t.check(await t.page.locator('.setbody button[aria-label^="Remove the passkey"]').count() === 1, "the passkey is gone from the list"); await quiet(t);
    t.fx.access = { ...t.fx.access, open: true, can: false }; await t.go("#/settings/sessions"); await t.go("#/settings/security"); await t.snap("security-in-public"); t.check(!(await t.page.locator(".setbody input").count()), "the password cannot be changed at the public address");
    t.fx.settings.days = 7; await t.settle(5100); await t.go("#/settings/sessions"); await t.snap("changed-on-another-device"); if (!t.phone) await t.key("Escape"); await t.snap("left");
    t.fx.snapshot[ID.idle] = { items: [...data.items(), { kind: "tool", id: "t9", name: "Bash", summary: "ls", detail: "ls" }], meter: { ...data.meter, fiveHour: { used: 91, resets: "2026-12-23T12:00:00Z" } } }; await t.go(session(ID.idle)); await t.snap("steps-open"); if (!t.phone) { await type(t, box, "a"); await t.key("Enter"); await type(t, box, "b"); await t.snap("enter-makes-a-line"); await t.key("Control+Enter"); await t.snap("control-enter-sends"); }
    await t.go(); await t.snap("home-with-the-settings"); await t.page.locator("#compose textarea").fill("Go"); await t.settle(); await t.click("#compose [type=submit]"); await t.snap("started-with-the-settings");
    if (t.phone) { await t.page.locator("#profile").selectOption("settings"); await t.snap("from-the-profile-list"); await t.click(".setnav a:nth-child(3)"); await t.snap("a-section"); await t.click(".top .back"); await t.snap("back-to-all"); await t.click(".top .back"); await t.snap("back-to-the-list"); } else { await t.click("#gear"); await t.snap("gear"); await t.click(".top .shut"); await t.snap("closed"); }
  },  async server(t) {
    const full = (text: string, status: number) => t.fx.on.set("POST /api/sessions", () => { throw Object.assign(new Error(text), { status, full: true }); }), again = async () => { await t.page.locator("#compose textarea").fill("Go"); await t.settle(); await t.click("#compose [type=submit]"); await t.settle(); };
    const inside = async (selector: string) => { await t.page.locator(selector).first().scrollIntoViewIfNeeded(); await t.settle(); }, seen = (selector: string) => t.page.locator(selector).first().evaluate((e) => { const r = e.getBoundingClientRect(), p = document.querySelector(".panel")!.getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom; });
    t.fx.health = data.health(); await t.go(); await t.snap("meter"); await t.click(METER); await t.settle(300); await t.snap("panel"); t.check(await seen(".server .uses li"), "the first session is there without scrolling");
    const own = t.page.locator('.server .uses li:has-text("Hwee\'s own, for tickets and pull requests")'); t.check(await own.count() === 1 && !(await own.locator("button, input, a").count()), "Hwee's own Claude Code has a name in the memory list, and nothing to press");
    t.check(!t.fx.log.some((l) => l.includes("/api/server/history")), "folded, so the history is not loaded"); await t.click('.server summary:text-is("Memory and disk over time")'); await inside(".chart svg"); await t.snap("over-time");
    if (!t.phone) { const b = (await t.page.locator(".chart svg").first().boundingBox())!; await t.page.mouse.move(b.x + b.width / 2, b.y + 30); await t.snap("chart-point"); }
    await t.click(".server .chips label:nth-child(2)"); await t.settle(300); await t.snap("two-weeks"); await t.click('.server summary:text-is("Show as a table")'); await t.snap("table"); await t.click('.server summary:text-is("Swap and Windows memory")'); await t.click('.server summary:text-is("Windows memory over time")'); await t.snap("all-numbers");
    await t.click(".server details:has(code) summary"); await inside('.server button:has-text("End 2")'); await t.snap("left-over"); await t.click('.server button:has-text("End 2")'); await t.settle(600); await t.snap("end-asks");
    t.fx.fail("POST /api/server/end", "It did not end."); await t.click(".asked .primary"); await t.settle(300); t.check(await t.page.locator('.server .error:text-is("It did not end.")').count() === 1, "an error is in the panel"); t.fx.on.clear();
    await t.click('.server button:has-text("End 2")'); await t.settle(600); await t.click(".asked .primary"); await t.settle(300); t.check(t.fx.log.at(-2)?.includes('/api/server/end {"pids":[900,901]}') || t.fx.log.some((l) => l.includes('/api/server/end {"pids":[900,901]}')), "both end, and not the one beside a session");
    await t.click('.server button:has-text("Measure")'); await t.settle(300); await t.page.evaluate(() => { document.querySelector(".panel")!.scrollTop = 9999; }); await t.snap("disk"); await t.click('.server button:text-is("Empty") >> nth=0'); await t.settle(600); await t.snap("empty-asks"); await t.click(".asked .primary"); await t.settle(300); t.check(await t.page.locator('.server small:text-is("Emptied")').count() === 1 && t.fx.log.some((l) => l.includes('/api/server/clean {"id":"npm"}')), "emptied, and the panel is still there"); await shutAny(t);
    t.fx.health = data.health("warn"); await t.settle(5100); await t.snap("low"); full("Ubuntu has 5.1 GB of 23 GB memory free.", 428); await again(); await t.snap("asks-first"); await t.key("Escape"); await t.snap("said-no");
    await again(); t.fx.on.clear(); await t.click("#dialog .primary"); await t.settle(300); await t.snap("opened-anyway");
    t.fx.health = data.health("critical"); full("The server has almost no memory left, so nothing new starts now.", 503); await t.settle(5100); await again(); await t.snap("refused"); await t.click("#dialog .primary"); await t.settle(300); await t.snap("what-to-close"); t.check(await seen(".server .uses li"), "what you can close is there without scrolling"); await shutAny(t); t.fx.on.clear();
    t.fx.health = data.health("ok", { stale: 720 }); await t.settle(5100); await t.snap("recorder-stopped"); await t.go(session(ID.idle)); await t.snap("in-the-narrow-list");
    t.fx.health = { ...data.health("critical"), waits: 3 }; await t.settle(5100); await t.snap("sessions-wait"); t.fx.health = null; await t.settle(5100); await t.snap("not-measured"); t.fx.health = data.health(); await t.go("#/server"); await t.settle(300); await t.snap("from-a-notification");
  },
  /** Several sessions in a row, in the Server panel: it stays open and in its place. 20 works, 21 and 26 are in other programs, 22 runs in the background, 23 is idle for hours, 25 waits, 28 and 29 are idle since a moment. */
  async serverClose(t) {
    const one = (pid: number) => `.server li:has(a[href$="${String(pid).padStart(12, "0")}"])`, press = async (pid: number) => { await t.settle(600); await t.click(`${one(pid)} .mini`); await t.settle(200); }, yes = async () => { await t.settle(600); await t.click(".asked .primary"); await t.settle(300); };
    const text = (pid: number) => t.page.locator(one(pid)).innerText(), posts = () => t.fx.log.filter((l) => l.startsWith("POST /api/sessions/")).map((l) => `${Number(l.split("/")[3]!.slice(-12))} ${l.split("/")[4]!.split(" ")[0]}`), asks = () => t.page.locator(".asked").count(), isOpen = async () => (await t.page.locator("#dialog[open] .server").count()) === 1;
    const place = () => t.page.evaluate(() => ({ top: Math.round(document.querySelector(".panel")!.scrollTop), range: document.querySelector<HTMLInputElement>(".server input[name=range]:checked")?.parentElement?.textContent, names: [...document.querySelectorAll(".server section:first-of-type li b")].map((b) => b.textContent).join() })), same = async (was: Awaited<ReturnType<typeof place>>, what: string) => { const now = await place(); t.check(await isOpen() && JSON.stringify(now) === JSON.stringify(was), `${what}: the panel stays as it was. ${JSON.stringify(was)} ${JSON.stringify(now)}`); };
    const open = async (more: () => void = () => {}) => { t.fx.users = structuredClone(data.users); const idle = t.fx.users.users.find((u: any) => u.pid === 23); for (const [pid, title] of [[28, "Fix the login"], [29, "Read the logs"]] as const) t.fx.users.users.push({ ...structuredClone(idle), pid, mb: 212, idle: 900, session: { ...idle.session, id: idle.session.id.replace(/23$/, String(pid)), title } }); more(); if (await asks()) await t.key("Escape"); /* the question goes first */ await shutAny(t); t.fx.log.length = 0; await t.go(); await t.click(METER); await t.settle(300); };
    const clear = async (what: string) => { const r = await t.page.evaluate(() => { const at = (q: string) => document.querySelector(q)!.getBoundingClientRect(); return { ask: at(".asked").bottom, bar: at(".pickbar").top }; }); t.check(r.ask <= r.bar + 1, `${what}: nothing covers the question. ${JSON.stringify(r)}`); };
    t.fx.health = data.health(); await open(); const gap = await t.page.evaluate(() => document.querySelector(".panel")!.getBoundingClientRect().bottom - document.querySelector(".pickbar")!.getBoundingClientRect().bottom); t.check(Math.abs(gap) <= 1, `no row shows under the bar: ${gap}`); await t.click('.server summary:text-is("Memory and disk over time")'); await t.click(".server .chips label:nth-child(2)"); await t.page.locator(one(28)).scrollIntoViewIfNeeded(); await t.settle(); await t.snap("before");
    const was = await place(); await press(28); await same(was, "first"); await press(29); await same(was, "second"); t.check(posts().join() === "28 closeidle,29 closeidle" && await asks() === 0, `two presses close two: ${posts()}`); t.check((await text(28)).includes("Closed, about 212 MB back") && !(await t.page.locator(`${one(28)} button`).count()), "it says so in its place"); await t.snap("closed-two");
    await t.settle(15_500); await same(was, "after the next measurement");
    // What works, waits, or is somewhere else asks in its row.
    await press(20); t.check((await text(20)).includes("Claude is working now, and that work stops.") && posts().length === 2, "one that works asks"); await t.snap("asks"); await t.key("Escape"); await t.settle(300); t.check(await asks() === 0 && await isOpen(), "Esc takes away the question only"); t.check(await t.page.evaluate(() => document.activeElement?.matches("li")), "the focus is on the row"); await press(20); await press(25); t.check(await asks() === 1 && (await text(25)).includes("Claude waits for your answer."), "one question at a time"); await yes(); t.check(posts().at(-1) === "25 close" && (await text(25)).includes("Closed"), "your yes closes it");
    await press(21); t.check((await text(21)).includes("Text that you typed there and did not send is lost."), "a terminal says what is lost"); await clear("a terminal"); await t.snap("asks-terminal"); await t.settle(600); await t.click('.asked button:text-is("Keep it open")'); t.check(await isOpen() && posts().at(-1) === "25 close", "No keeps the panel and the terminal"); await press(21); await yes(); t.check(posts().at(-1) === "21 end" && await isOpen() && (await text(21)).includes("Closed"), "Yes closes it there, and the panel stays");
    // A fast second press is for nothing else.
    await open(); await t.page.locator(one(28)).scrollIntoViewIfNeeded(); await t.settle(600); await t.page.locator(`${one(28)} .mini`).dblclick(); await t.settle(300); t.check(posts().join() === "28 closeidle", `a double click closes one: ${posts()}`); await press(20); const b = (await t.page.locator(".asked .primary").boundingBox())!; await t.settle(600); await t.page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2); await t.settle(300); t.check(posts().slice(1).join() === "20 close", `also on the question: ${posts()}`);
    // Something still runs in it, an older session service, and an error.
    await open(() => { t.fx.stops[ID_OF(28)] = { status: "idle", work: ["npm run dev"] }; }); await press(28); t.check((await text(28)).includes('"npm run dev" still runs, and it stops.') && await asks() === 1, "it names what still runs"); await clear("a command"); await t.snap("asks-work"); await yes(); t.check(posts().join() === "28 closeidle,28 close", `then your yes counts: ${posts()}`); t.fx.stops = {};
    t.fx.fail(`POST /api/sessions/${ID_OF(29)}/closeidle`, "Not found.", 404); await press(29); t.check(await asks() === 1, "an older session service: it asks"); await t.key("Escape"); t.fx.fail(`POST /api/sessions/${ID_OF(29)}/closeidle`, "The session service is not running.", 503); await press(29); t.check((await text(29)).includes("The session service is not running.") && await t.page.locator(`${one(29)} .mini:not(.none)`).count() === 1, "an error is in the row, and you can press again"); await t.snap("failed"); t.fx.on.clear();
    // Several at once: 22 stops, 23 got work, 28 has a command, 29 fails.
    await open(() => { t.fx.users.users.find((u: any) => u.pid === 29).idle = t.fx.users.users.find((u: any) => u.pid === 28).idle = 20_000; t.fx.stops[ID_OF(28)] = { status: "idle", work: ["npm run dev"] }; t.fx.fail(`POST /api/sessions/${ID_OF(29)}/closeidle`, "It did not close."); });
    const box = (pid: number) => t.page.locator(`${one(pid)} input`); t.check(await box(22).isChecked() && await box(23).isChecked() && !(await box(20).count()) && !(await box(21).count()) && !(await box(25).count()), "only idle ones of Hwee have a box, and it is ticked"); const bar = t.page.locator(".pickbar"); t.check((await bar.innerText()).includes("Close 4 selected (1.4 GB)") && (await bar.innerText()).includes("Automatic close: off"), `the bar: ${await bar.innerText()}`); await t.snap("ticked");
    t.fx.users.users.find((u: any) => u.pid === 23).session.status = "busy"; await t.settle(600); await t.click(".pickbar .primary"); await t.settle(400);
    t.check(posts().join() === "22 stop,28 closeidle,29 closeidle", `one with new work is left alone, and one error does not stop the rest: ${posts()}`); t.check((await text(23)).includes("It has new work, so it stays open.") && (await text(29)).includes("It did not close.") && (await text(28)).includes('"npm run dev" still runs') && (await bar.innerText()).includes("Closed 1 session, about 520 MB back. 3 still open."), `each row says why: ${await bar.innerText()}`); await clear("after several"); await t.snap("closed-ticked"); t.fx.on.clear(); t.fx.stops = {}; await t.key("Escape");
    // A background session has no look-then-close, so the page looks again itself: also when it is only one.
    await open(); t.fx.users.users.find((u: any) => u.pid === 22).session.status = "busy"; await press(22); t.check(posts().length === 0 && (await text(22)).includes("Claude is working now, and that work stops."), `it got work since the last measurement, so it asks: ${posts()}`); await yes(); t.check(posts().join() === "22 stop", "then your yes stops it");
    // Two with a command: one asks, the other says why it is open.
    const idle = () => { for (const pid of [28, 29]) t.fx.users.users.find((u: any) => u.pid === pid).idle = 20_000; };
    await open(() => { idle(); for (const pid of [28, 29]) t.fx.stops[ID_OF(pid)] = { status: "idle", work: ["npm run dev"] }; }); await t.settle(600); await t.click(".pickbar .primary"); await t.settle(400); t.check(await asks() === 1 && (await text(28)).includes('"npm run dev" still runs') && (await text(29)).includes("Something still runs in it, so it stays open."), `the second one: ${await text(29)}`); t.fx.stops = {};
    // An older session service cannot look: one question for all of them.
    await open(() => { idle(); for (const pid of [23, 28, 29]) t.fx.fail(`POST /api/sessions/${ID_OF(pid)}/closeidle`, "Not found.", 404); }); await t.settle(600); await t.click(".pickbar .primary"); await t.settle(400); t.check(await asks() === 1 && (await t.page.locator(".asked").innerText()).includes("in these 3 sessions"), "one question for all"); await clear("an older service"); await t.snap("asks-for-all"); await yes(); t.check(posts().filter((p) => p.endsWith(" close")).join() === "23 close,28 close,29 close" && (await bar.innerText()).includes("Closed 3 sessions"), `your yes closes them all: ${posts()}`); t.fx.on.clear();
    // The names and the setting are links, and Esc closes the panel when there is no question.
    await t.key("Escape"); t.check(!(await isOpen()), "Esc closes the panel"); await open(); await t.click(".pickbar a"); await t.settle(300); t.check(t.page.url().endsWith("#/settings/sessions") && !(await isOpen()), "to the setting");
  },
  /** A Linux without Windows and without swap: nothing on the page speaks of them, or of a distribution. */
  async plain(t) {
    t.fx.health = data.plain(); t.fx.on.set("GET /api/server/history", { points: data.plainPoints() }); await t.go(); await t.snap("meter"); await t.click(METER); await t.settle(300); await t.snap("panel"); await t.click('.server summary:text-is("Memory and disk over time")'); await t.settle(300);
    await t.click('.server summary:text-is("Show as a table")'); const text = (await t.page.locator(".server").textContent())!; await t.snap("table");
    t.check(!/Windows|Swap|Ubuntu|Debian/.test(text) && text.includes("Warning under 3.8 GB"), `only what this computer has: ${text.slice(0, 200)}`); await shutAny(t);
    t.fx.limits = false; await t.go("#/settings/sessions"); await t.page.reload(); await t.settle(600); const rows = (await t.page.locator(".setbody").textContent())!; await t.snap("without-systemd");
    t.check(!rows.includes("Memory for each session") && rows.includes("Protect the server"), "without systemd there is no limit, but there are numbers");
  },
  /** Settings, Help: the guide itself, and how you find it. */
  async help(t) {
    const guide = t.page.locator(".guide"), text = () => guide.innerText();
    await t.go("#/settings/help"); await t.snap("english"); t.check((await text()).includes("choose the folder of your project"), "a browser that is not Vietnamese begins in English, with the first part open");
    await t.click('.setbody label:has-text("Tiếng Việt")'); await t.snap("vietnamese"); t.check((await text()).includes("chọn thư mục dự án") && !(await text()).includes("npm install"), "the guide in Vietnamese, without the install");
    for (const n of [1, 2, 3, 4]) { await t.click(".guide summary >> nth=0"); await t.click(`.guide summary >> nth=${n}`); await t.snap(`part-${n + 1}`); t.check(!(await text()).includes("[!"), "nothing that only GitHub knows"); await t.click(`.guide summary >> nth=${n}`); await t.click(".guide summary >> nth=0"); }
    await t.page.reload(); await t.settle(600); t.check((await text()).includes("chọn thư mục dự án"), "this device remembers the language");
    await t.click(".guide summary >> nth=4"); await t.click(".guide .code button"); t.check(await t.page.evaluate(() => navigator.clipboard.readText()) === "hwee doctor", "Copy takes the command");
    t.check(await guide.locator('a[href$="template=problem.yml"]').getAttribute("target") === "_blank", "the report form opens in a new tab");
    const tabs = t.page.context().pages().length; await t.click('.guide a[href="#/settings/updates"]'); await t.settle(300); t.check(t.page.url().endsWith("#/settings/updates") && t.page.context().pages().length === tabs, "a part of the settings opens here");
    if (t.phone) return;
    await t.go(); await t.key("Control+k"); await t.page.keyboard.type("huong dan"); await t.settle(); await t.snap("found-in-vietnamese"); await t.key("Enter"); t.check(t.page.url().endsWith("#/settings/help"), "the search opens it, also with Vietnamese words");
  },
  /** The two hints for somebody new: before the first session, and at the first request. Each comes once. */
  async first(t) {
    const hint = t.page.locator("#starthint"), asks = t.page.locator(".askhint"), all = t.fx.sessions, kept = () => t.page.evaluate(() => localStorage.getItem("firststeps"));
    await t.go(); t.check(!(await hint.count()) && !(await asks.count()), "sessions are open here, so nobody is new");
    t.fx.snapshot[ID.bash] = { pending: [data.question, data.bash, data.edit] };
    const requests = async () => {
      await t.go(); await t.settle(5100); t.check(await asks.count() === 1 && (await asks.innerText()).includes("Allow: cho phép lần này"), `on the first card only: ${await asks.allInnerTexts()}`); await asks.scrollIntoViewIfNeeded(); await t.snap("request-in-the-list");
      await t.go(session(ID.bash)); await t.settle(300); const seen = t.page.locator(".askhint:visible"); t.check(await seen.count() === 1 && (await seen.innerText()).includes("Allow once: cho phép lần này"), `once, with the name of the button there: ${await seen.allInnerTexts()}`); await t.snap("request-in-the-session");
      await t.page.locator('.ask button:text-is("Deny")').first().click(); await t.settle(300); t.check(await kept() === "no", "the first answer ends it"); await t.go(); t.check(!(await asks.count()), "it does not come again");
    };
    t.fx.sessions = []; await t.go("#/settings/look"); await t.page.reload(); await t.settle(600); t.check(!(await hint.count()), "not beside the settings"); await t.go();
    if (t.size.width <= 800) { t.check(!(await hint.count()), "a phone comes later, so it has no hint"); t.fx.sessions = all; await t.page.evaluate(() => { localStorage.setItem("firststeps", "ask"); localStorage.setItem("helplang", "vi"); }); await t.page.reload(); await t.settle(600); await requests(); return; }
    t.check(await hint.count() === 1 && !(await t.page.locator("#phoneoffer").count()), "one thing at a time: the offer for the phone waits"); await t.snap("start");
    await t.click('#starthint button:text-is("Tiếng Việt")'); await t.snap("start-in-vietnamese"); t.check((await hint.innerText()).includes("Bắt đầu từ đây"), "in Vietnamese with one click");
    await t.click('#starthint a'); await t.settle(300); t.check((await t.page.locator(".guide").innerText()).includes("chọn thư mục dự án"), "the guide is in the same language"); await t.go(); t.check(await hint.count() === 1, "it stays until the first session");
    await t.page.locator("#compose textarea").fill("Go"); await t.settle(); await t.click("#compose [type=submit]"); await t.settle(300); t.check(await kept() === "ask" && !(await hint.count()), "the first session ends it");
    t.fx.sessions = all; await requests();
    await t.page.evaluate(() => { localStorage.removeItem("firststeps"); }); t.fx.sessions = []; await t.page.reload(); await t.settle(600); t.check(!(await hint.count()), "who started a session on this device before needs no hint");
    await t.page.evaluate(() => localStorage.clear()); await t.page.reload(); await t.settle(600); await t.click('#starthint button:text-is("I know this")'); await t.page.reload(); await t.settle(600); t.check(!(await hint.count()) && await kept() === "no", "I know this ends both"); t.fx.sessions = all;
  },
  /** New versions of Hwee: the line above the list, and each state of the settings part. */
  async updates(t) {
    const at = data.NOW - 2 * 3_600_000, next = { version: "1.3.0", date: "2026-12-20T09:00:00Z", notes: "- **Updates**: a button for a new version.\n- The list is faster.\n\nSee the [README](https://example.com).", stops: true, terminals: 0, open: 3, working: 1, node: null as number | null, url: "https://github.com/huy-jack/hwee/releases/download/v1.3.0/hwee-1.3.0.tgz" };
    const base = { version: "1.2.2", way: "service", checked: at, problem: "", skipped: false, job: null as any, next: null as any }, job = (step: string, text = "", bad = false) => ({ version: "1.3.0", from: "1.2.2", step, text, bad, at: data.NOW });
    const show = async (name: string, more: object, row: object = {}) => { t.fx.updates = { ...base, ...more }; t.fx.update = { id: t.fx.updates.version, next: t.fx.updates.next && !t.fx.updates.skipped ? "1.3.0" : "", busy: false, failed: false, ...row }; await t.go("#/settings/look"); await t.settle(5100); await t.go("#/settings/updates"); await t.settle(300); await t.snap(name); };
    const text = async () => (await t.page.locator(".setbody").textContent())!, row = () => t.page.locator("#news");
    t.fx.updates = { ...base, checked: 0 }; t.fx.update = { id: "1.2.2", next: "", busy: false, failed: false };
    await t.go(); t.check(await row().count() === 0, "nothing new: no line above the list"); await t.go("#/settings/updates"); await t.snap("not-looked-yet");
    await show("newest", {}); t.check((await text()).includes("You have the newest version."), "says that it is the newest");
    await show("no-network", { problem: "GitHub does not answer." }); t.check(!(await text()).includes("You have the newest version."), "after a failed look it does not say that this is the newest");
    await show("new-version", { next }); t.check((await text()).includes("3 open sessions restart. One that works waits for your Continue."), "says what happens to the sessions"); await t.page.evaluate(() => { for (const x of document.querySelectorAll(".setbody, .settings")) x.scrollTop = 9999; }); await t.snap("new-version-end");
    await t.go(); await t.snap("line-above-the-list"); await t.click("#news"); await t.settle(300); t.check(t.page.url().endsWith("#/settings/updates"), "the line opens the settings"); await t.go(session(ID.idle)); await t.snap("line-in-a-session");
    await t.go("#/settings/updates"); await t.settle(300); await t.click('.newer button:text-is("Update now")'); await t.snap("asks-first"); await t.key("Escape"); t.check(!t.fx.log.some((l) => l.includes("/api/update/start")), "Esc starts nothing");
    t.fx.fail("POST /api/update/start", "An update runs already."); await t.click('.newer button:text-is("Update now")'); await t.click("#dialog .primary"); await t.snap("refused"); t.fx.on.clear(); await quiet(t);
    t.fx.updates = { ...base, next, job: job("download") }; t.fx.update = { ...t.fx.update, busy: true }; await t.click('.newer button:text-is("Update now")'); await t.click("#dialog .primary"); await t.settle(300); await t.snap("loads"); t.check(t.fx.log.some((l) => l.includes('/api/update/start {"version":"1.3.0","sessions":true}')), "sends the version you saw, and your yes");
    t.fx.updates = { ...base, next, job: job("switch") }; await t.settle(1600); await t.snap("switches"); t.fx.fail("GET /api/update", "gone", 502); await t.settle(1600); t.check((await text()).includes("Start it, and see if it answers"), "keeps the steps while the server restarts"); t.fx.on.clear();
    t.fx.updates = { ...base, version: "1.3.0", job: job("done") }; t.fx.update = { id: "1.3.0", next: "", busy: false, failed: false }; await t.settle(5100); await t.snap("live"); t.check(await t.page.locator(".newer button").textContent() === "Reload the page", "offers to load the new page"); await t.go(); await t.settle(300); await t.snap("line-to-reload");
    t.check(t.phone || (await row().textContent())!.includes("Hwee 1.3.0 is live."), "the line says that the new version is live"); await row().click(); await t.settle(600); t.check(await row().count() === 0, "after the reload the line is gone"); await t.go("#/settings/updates"); await t.settle(300); await t.snap("after-the-update");
    await show("done-with-a-rest", { version: "1.3.0", job: job("done", "The command hwee is still the old one. To change that: npm install -g https://github.com/huy-jack/hwee/releases/download/v1.3.0/hwee-1.3.0.tgz") });
    await t.page.reload(); await t.settle(600); await show("went-back", { version: "1.3.0", next: { ...next, version: "1.3.1" }, job: { ...job("failed", "Hwee 1.3.1 did not answer. Went back to 1.3.0. It answers.", true), version: "1.3.1", from: "1.3.0" } }, { next: "1.3.1", failed: true }); t.check((await text()).includes("You are still on 1.3.0."), "says what runs now"); await t.go(); await t.snap("line-failed");
    await show("sessions-go-on", { version: "1.3.0", next: { ...next, version: "1.3.1", stops: false } }, { next: "1.3.1" }); t.check((await text()).includes("Your 3 open sessions go on."), "says that nothing stops"); await t.click('.newer button:text-is("Skip this version")'); await t.settle(300); await t.snap("skipped"); t.check(await row().count() === 0, "a skipped version has no line");
    await show("terminals-close", { version: "1.3.0", way: "start", next: { ...next, version: "1.3.1", open: 0, terminals: 2 } }, { next: "1.3.1" }); t.check((await text()).includes("2 open terminals close, with what runs in them."), "says that terminals close"); await t.click('.newer button:text-is("Update now")'); t.check(await t.page.locator("#dialog[open]").count() === 1, "and asks first"); await t.key("Escape"); await t.settle(300);
    await show("by-hand", { version: "1.3.0", way: "hand", next: { ...next, version: "1.3.1" } }, { next: "1.3.1" }); t.check(await t.page.locator('.newer button:text-is("Update now")').count() === 0, "no button where it cannot work");
    await show("needs-node", { version: "1.3.0", next: { ...next, version: "1.3.1", node: 26 } }, { next: "1.3.1" }); await show("project-folder", { version: "", way: "source" }, { id: "1.3.0" });
    t.fx.settings.updates = "auto"; await show("automatic", { version: "1.3.0" }); t.fx.settings.updates = "off"; await show("off", { version: "1.3.0" });
  },
  /** A diagram that Claude wrote is a picture. A worker draws it, in real time and not in the time of the test, so each step waits for it. */
  async diagram(t) {
    const say = (uuid: string, text: string): Item => ({ kind: "text", uuid, text }), send = async (...e: object[]) => { t.fx.send(ID.idle, ...e); await t.settle(); };
    const drawn = (n: number) => t.page.waitForFunction((n) => document.querySelectorAll("#log .drawn img").length === n && !document.querySelector("#log .drawing"), n, { timeout: 15_000, polling: 50 });
    const atEnd = () => t.page.evaluate(() => { const l = document.querySelector("#log")!; return l.scrollHeight - l.scrollTop - l.clientHeight < 2; });
    t.fx.snapshot[ID.idle] = { items: [say("d1", `The page service sits in the middle.\n\n${data.flow}\n\nThe socket is the last step.`)] };
    await t.go(session(ID.idle)); await drawn(1); await t.snap("one"); t.check(await atEnd(), "you stay at the end when the picture comes in");
    const box = await t.page.locator(".diagram").evaluate((x) => [x.scrollWidth, x.clientWidth]); t.check(box[0] <= box[1], "the picture fits its block");
    // The text is shorter, so the page moves. These presses come from the page: a press of the test would first scroll to the button.
    const swap = async (to: string) => { await t.page.locator(`.diagram .copy:has-text("${to}")`).first().evaluate((b) => (b as HTMLElement).click()); await t.settle(); };
    await swap("Show text"); await swap("Show picture"); t.check(await atEnd(), "you are at the end again when the picture is back");
    await t.click('.diagram .copy:has-text("Show text")'); await t.snap("as-text"); await t.click('.diagram .copy:has-text("Show picture")');
    await t.click('.diagram .copy:has-text("Copy")'); t.check((await t.page.evaluate(() => navigator.clipboard.readText())).startsWith("flowchart TB"), "Copy gives the text");
    const [file] = await Promise.all([t.phone ? null : t.page.waitForEvent("download"), t.phone ? null : t.click('.diagram .copy:has-text("Save")')]);
    if (file) { const png = PNG.sync.read(readFileSync(await file.path())); t.check(file.suggestedFilename() === "diagram.png" && png.width > 800, `Save gives a sharp picture, not ${png.width} px`); }
    // Large: all of it at first, then nearer, and Esc closes it.
    await t.click(".drawn"); await t.snap("large"); const size = () => t.page.locator(".area img").evaluate((x) => x.getBoundingClientRect().width), percent = () => t.page.locator(".big small.nearer").textContent(), first = await size(), all = await percent();
    await t.click('.big [aria-label="Larger"]'); await t.click('.big [aria-label="Larger"]'); await t.click('.big [aria-label="Larger"]'); t.check(await size() > first * 1.8, "Larger makes it larger"); await t.snap("nearer");
    if (!t.phone) {
      const area = t.page.locator(".big .area"), at = () => area.evaluate((x) => [x.scrollLeft, x.scrollTop, x.clientWidth]), box = (await area.boundingBox())!, [x, y] = [box.x + box.width / 2, box.y + box.height / 2], [left, top, wide] = await at();
      await t.page.mouse.move(x, y); await t.page.mouse.down(); await t.page.mouse.move(x - 20, y - 60); const now = await at(); await t.page.mouse.up();
      t.check(now[1] === top + 60 && now[0] >= left && now[2] === wide, `a drag moves the picture and changes nothing else: ${[left, top, wide]} to ${now}`);
    }
    await t.key("0"); t.check(await percent() === all, "0 shows all of it"); await t.key("Escape"); await t.settle(300); t.check(await t.page.locator("dialog[open]").count() === 0, "Esc closes it");
    await t.page.evaluate(() => { const l = document.querySelector("#log")!; l.scrollTop = l.scrollHeight; }); await t.settle(); // on a low screen the button was above the end, so the test scrolled up to it
    // While Claude writes: no picture before the block is complete, and no other picture after it.
    const [start, rest] = [data.wideFlow.slice(0, 60), data.wideFlow.slice(60)];
    await send({ type: "session", session: { ...t.fx.get(ID.idle), status: "busy" } }, { type: "delta", text: `The two servers:\n\n${start}` }); await t.snap("writing"); t.check(await t.page.locator("#partial .drawing").count() === 1 && !(await t.page.locator("#partial").innerText()).includes("flowchart"), "an unfinished diagram is no text");
    await send({ type: "delta", text: `${rest}\n\nBoth read` }); await drawn(2); const src = () => t.page.locator(".drawn img").nth(1).getAttribute("src"), was = await src(); await t.snap("written");
    await send({ type: "item", item: say("d2", `The two servers:\n\n${data.wideFlow}\n\nBoth read the cache.`) }); await drawn(2); t.check(await src() === was, "the finished message keeps the picture"); t.check(await atEnd(), "you stay at the end");
    await send({ type: "item", item: say("d3", `A mistake:\n\n${data.brokenFlow}`) }); await t.page.waitForSelector(".diagram pre"); await t.snap("mistake"); t.check((await t.page.locator(".diagram").nth(2).innerText()).includes("never closed"), "a diagram with a mistake shows its text");
    // A new look draws them again.
    await t.page.evaluate(() => { document.documentElement.dataset.theme = "paper"; document.documentElement.dataset.scheme = document.documentElement.dataset.scheme === "dark" ? "light" : "dark"; });
    await t.page.waitForFunction((was) => document.querySelectorAll<HTMLImageElement>(".drawn img")[1].src !== was, was, { polling: 50 }); await t.snap("other-look");
  },
  /** A plan to approve is Markdown with diagrams too, in the session and in the window over the list. */
  async diagramPlan(t) {
    const drawn = (where: string) => t.page.waitForSelector(`${where} .drawn img`, { timeout: 15_000 });
    t.fx.snapshot[ID.plan] = { pending: [data.plan] }; t.fx.on.set(`GET /api/sessions/${ID.plan}/pending`, { pending: [data.plan] });
    await t.go(session(ID.plan)); await drawn("#foot"); await t.snap("in-session"); t.check(!(await t.page.locator("#foot .ask").innerText()).includes("flowchart"), "a plan shows no diagram text");
    await t.go("#/"); await t.settle(800); await t.page.locator(`${row(ID.plan)} button:text-is("Review")`).click(); await drawn("#dialog"); await t.snap("in-window");
    await t.click("#dialog .drawn"); await t.settle(300); await t.snap("large"); await t.key("Escape"); await drawn("#dialog"); t.check(await t.page.locator('#dialog button:text-is("Allow once")').count() === 1, "Esc goes back to the plan");
  },
  /** The other kinds of diagram, and one with colours of its own. */
  async diagramKinds(t) {
    for (const [name, text] of Object.entries(data.kinds)) {
      t.fx.snapshot[ID.idle] = { items: [{ kind: "text", uuid: name, text }] };
      await t.go("#/"); await t.go(session(ID.idle)); await t.page.waitForSelector(".drawn img, .diagram pre", { timeout: 15_000 }); t.check(await t.page.locator(".drawn img").count() === 1, `${name} is drawn`); await t.snap(name);
    }
  },
  /** A long request on a low screen: the buttons stay in view, and Allow goes on to the part they cover before it allows. */
  async longAsk(t) {
    const plan = Array.from({ length: 24 }, (_, i) => `## Part ${i + 1}\n\nDo the step ${i + 1}.`).join("\n\n"), answers = () => t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${ID.bash}/answer`)).length;
    t.fx.snapshot[ID.bash] = { pending: [{ requestId: "long", tool: "ExitPlanMode", input: { plan }, always: [] }] };
    if (t.phone) await t.page.setViewportSize({ width: 390, height: 430 }); // the keyboard is up
    await t.go(session(ID.bash)); await t.settle(800); await t.snap("start");
    const allow = '#foot button:text-is("Allow once")', low = await t.page.locator(allow).boundingBox(); t.check(low && low.y + low.height <= t.page.viewportSize()!.height, `Allow is on the screen: ${JSON.stringify(low)}`);
    await t.click(allow); await t.settle(200); t.check(!answers(), "the first press goes on to the next part, and allows nothing"); await t.snap("next-part");
    for (let i = 0; i < 25 && !answers(); i++) { await t.settle(800); await t.click(allow); await t.settle(200); }
    t.check(answers() === 1, "at the end it allows");
  },
  /** One pull request has its number in the button, and no answer about its checks is not "0". */
  async onePull(t) {
    const s = t.fx.get(ID.idle); s.prs = [41]; await t.go(session(ID.idle));
    if (t.phone) await menu(t); t.check((await t.page.locator(t.phone ? ".tiles [data-kind=pull]" : "#views [data-kind=pull]").evaluate((b) => `${b.textContent} ${b.getAttribute("title")} ${b.getAttribute("aria-label")}`)).includes("41") && !(await t.page.content()).includes("[object"), "the number of the pull request is there"); await t.snap("one"); if (t.phone) await shutAny(t);
    t.fx.on.set(`GET /api/sessions/${ID.idle}/prs`, { prs: [{ ...data.bitbucketPrs()[0], checks: [], unread: true as const }], more: 0 }); await open(t, "pull"); await t.settle(200);
    const tab = await t.page.locator('button:has-text("Checks"), [role=tab]:has-text("Checks")').first().innerText(); t.check(!/\d/.test(tab), `no number when nobody knows it: ${tab}`); await t.snap("checks-not-known");
  },
  /** A slow or broken connection: a message goes out once, and what you write in the meantime stays. */
  async safeSend(t) {
    const text = (where = box) => t.page.locator(where).inputValue(), posts = (what: RegExp) => t.fx.log.filter((l) => what.test(l)), saved = (id: string) => t.page.evaluate((k) => localStorage.getItem(k), `draft:${id}`);
    const enter = async (where: string) => { if (t.phone) await t.page.locator(where).evaluate((b: HTMLTextAreaElement) => b.form!.requestSubmit()); else await t.page.locator(where).press("Enter"); await t.settle(100); };
    const message = new RegExp(`^POST /api/sessions/${ID.idle}/message`), start = /^POST \/api\/sessions /;
    await t.go(session(ID.idle)); t.fx.hold = /POST .*\/message/; await t.page.locator(box).fill("The first one."); await enter(box); await enter(box); await enter(box); t.check(await text() === "The first one.", "the text stays until it is out");
    await t.page.locator(box).focus(); await t.page.keyboard.press("End"); await t.page.keyboard.type(" And one more thing"); await t.snap("writes-on"); t.fx.release(); await t.settle(300);
    t.check(posts(message).length === 1, `three times Enter sends once: ${posts(message).length}`); t.check(await text() === "And one more thing" && await saved(ID.idle) === "And one more thing", `what you wrote since then stays: "${await text()}"`); await t.snap("rest");
    // You leave while it goes out: the sent text is no draft any more.
    t.fx.hold = /POST .*\/message/; await enter(box); await t.go(session(ID.prs)); t.fx.release(); await t.settle(300); t.check(await saved(ID.idle) === "", `nothing is left as a draft: "${await saved(ID.idle)}"`);
    t.fx.hold = /POST .*\/message/; await t.go(session(ID.idle)); await t.page.locator(box).fill("Back soon."); await enter(box); await t.go(session(ID.prs)); await t.go(session(ID.idle)); t.check(await text() === "Back soon.", "still on its way"); t.fx.release(); await t.settle(300); t.check(await text() === "", `it leaves the box that you opened again: "${await text()}"`);
    // The answer gets lost: the same key goes with it again. Other words have another key.
    t.fx.keys.length = 0; let n = 0; await t.page.route("**/message", async (r) => { if (n++) return r.continue(); await r.fetch(); await r.abort("connectionreset"); });
    await t.page.locator(box).fill("Deploy it."); await enter(box); await t.settle(300); t.check(await text() === "Deploy it.", "a lost answer keeps the text"); await t.snap("lost-answer"); await quiet(t);
    await t.page.reload(); await t.settle(300); t.check(await text() === "Deploy it.", "also after a reload"); await enter(box); await t.settle(300); t.check(t.fx.keys.length === 2 && t.fx.keys[0] === t.fx.keys[1], `it goes again with the same key: ${t.fx.keys}`); t.check(await text() === "", "and then the box is empty");
    await t.page.locator(box).fill("Deploy it."); await enter(box); await t.settle(300); t.check(t.fx.keys.length === 3 && t.fx.keys[2] !== t.fx.keys[1], "the same words later are a new message");
    // A new session, and a reply from the list.
    await t.go("#/"); await quiet(t); t.fx.hold = /POST \/api\/sessions/; if (t.phone) await t.page.locator(home).focus(); await t.page.locator(home).fill("Start this."); await enter(home); await enter(home); t.fx.release(); await t.settle(300); t.check(posts(start).length === 1 && await text(home) === "", `one new session: ${posts(start).length}`);
    if (t.phone) return;
    const before = posts(message).length; await t.key("Escape"); await t.page.locator(`${row(ID.idle)} button[title="Reply"]`).click({ force: true }); const reply = ".reply textarea"; t.fx.hold = /POST .*\/message/; await t.page.locator(reply).fill("Yes."); await enter(reply); await enter(reply);
    await t.page.locator(reply).focus(); await t.page.keyboard.press("End"); await t.page.keyboard.type(" Go on"); t.fx.release(); await t.settle(400); t.check(posts(message).length === before + 1, "one reply"); t.check(await text(reply) === "Go on", `the reply box stays with the rest: "${await text(reply)}"`); await t.snap("reply-rest");
  },
  /** Files in a message box stay as its text does: when you leave, when the page loads again, and in each box. */
  async filesStay(t) {
    const tray = (where = "#foot") => t.page.locator(`${where} .photos button`), names = async (where?: string) => JSON.stringify(await tray(where).evaluateAll((all) => all.map((b) => b.getAttribute("title"))));
    const photo = { name: "p.png", mimeType: "image/png", buffer: data.PNG }, note = { name: "a file.txt", mimeType: "text/plain", buffer: Buffer.from("x") }, add = async (where: string, ...files: typeof photo[]) => { await t.page.locator(`${where} input[type=file]`).setInputFiles(files); await t.page.locator(`${where} .photos button`).nth(files.length - 1).waitFor(); await t.settle(300); };
    const reload = async () => { await t.page.reload(); await t.settle(400); }, send = async () => { await t.page.locator(box).evaluate((b: HTMLTextAreaElement) => b.form!.requestSubmit()); await t.settle(300); };
    t.fx.on.set("GET /api/exists", { found: true });
    await t.go(session(ID.idle)); await t.page.locator(box).fill("Look at these"); await add("#foot", photo, note); t.check(await names() === '["p.png","a file.txt"]', `both are there: ${await names()}`);
    await reload(); t.check(await names() === '["p.png","a file.txt"]', `after a reload: ${await names()}`); await t.snap("after-reload");
    await t.go(session(ID.prs)); t.check(await tray().count() === 0, "another session has its own box"); await t.go(session(ID.idle)); t.check(await tray().count() === 2, "you come back to them");
    await send(); const out = t.fx.log.filter((l) => l.startsWith(`POST /api/sessions/${ID.idle}/message`)); t.check(out.length === 1 && out[0].includes("a file.txt") && out[0].includes('"photos":[{"data":"'), "they go out with the message"); await reload(); t.check(await tray().count() === 0 && await t.page.locator(box).inputValue() === "", "and are gone after it");
    // One was deleted on the server in the meantime. An edit has files of its own.
    await add("#foot", photo, note); t.fx.on.set("GET /api/exists", { found: false }); await reload(); t.check(await names() === '["p.png"]', `a deleted file goes, a photo stays: ${await names()}`); await t.snap("one-deleted"); await quiet(t);
    await tray().first().click(); await t.settle(300) /* the browser saves the removal a moment later */; await reload(); t.check(await tray().count() === 0, "a file you removed does not come back"); await quiet(t);
    await t.go("#/"); await add("#compose", photo); await reload(); t.check(await names("#compose") === '["p.png"]', "also for a new session"); await t.snap("home");
  },
  /** The number in the name of the tab goes on while you look at another tab, with fewer questions. */
  async hiddenTab(t) {
    const hide = (on: boolean) => t.page.evaluate((on) => { Object.defineProperty(document, "hidden", { get: () => on, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, on), looks = () => t.fx.log.filter((l) => l.startsWith("GET /api/sessions?")).length, count = async () => Number((await t.page.title()).match(/\d+/)?.[0] ?? 0);
    await t.go("#/"); await t.settle(300); const was = await count(); await hide(true); const n = looks(); t.fx.get(ID.idle).status = "needs-you";
    await t.settle(36_000); t.check(await count() === was + 1, `the tab says ${await count()}, and it was ${was}`); await t.settle(60_000); t.check(looks() - n <= 4, `not more than one question in 30 seconds: ${looks() - n} in 96`);
    await hide(false); await t.settle(300); await t.snap("back");
  },
  /** Close: one step when nothing runs, a question when something would stop. A closed one is under Earlier, and a message opens it again. */
  async closing(t) {
    const shows = async (id: string) => (await t.page.locator(row(id)).count()) === 1, posts = () => t.fx.log.filter((l) => /^POST .*\/close(idle)?\b/.test(l)).map((l) => l.split("/")[4].split(" ")[0]), group = '#list h2 button:has-text("Earlier")', asks = () => t.page.locator("#dialog[open]").count();
    const back = async () => { const s = t.fx.get(ID.idle); s.control = "full"; s.status = "idle"; await t.settle(5100); };
    await t.go("#/"); t.check(!(await shows(ID.stopped)) && /^Earlier\d+$/.test((await t.page.locator(group).textContent())!), "Earlier is folded at first, and says how many it has");
    /** A finger on a row. */
    const push = async (id: string, by: number) => {
      await t.page.locator(row(id)).scrollIntoViewIfNeeded(); await quiet(t); const at = (await t.page.locator(row(id)).boundingBox())!, x = at.x + at.width * 0.8, y = at.y + at.height / 2, cdp = await t.page.context().newCDPSession(t.page), send = (type: string, n: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchMove", touchPoints: type === "touchEnd" ? [] : [{ x: x - by * n, y }] });
      await send("touchStart", 0); for (let i = 1; i <= 6; i++) await send("touchMove", i / 6); return async () => { await new Promise((r) => setTimeout(r, 200)); await send("touchMove", 1); await send("touchEnd", 1); /* it rests before it lifts: after a throw, Chrome can take the next tap as the end of the throw, and gives no click */ await new Promise((r) => setTimeout(r, 500)); }; // real time: a tap a few milliseconds after a push gets no click from Chrome, and no person is that fast
    };
    const press = async (id: string) => { if (t.phone) { await (await push(id, 150))(); await t.settle(400); } else { await t.page.locator(row(id)).hover(); await t.click(`${row(id)} button[title="Close"]`); await t.settle(300); } };
    if (t.phone) {
      let end = await push(ID.idle, 50); await t.snap("pushed-a-little"); await end(); await t.settle(400); t.check(posts().length === 0 && await shows(ID.idle) && !t.page.url().includes(ID.idle), "a short push does nothing");
      end = await push(ID.idle, 150); await t.snap("pushed-far"); await end(); await t.settle(400);
    } else { await t.page.locator(row(ID.idle)).hover(); await t.snap("buttons"); await press(ID.idle); }
    t.check(posts().join() === "closeidle" && await asks() === 0 && !(await shows(ID.idle)), `it closes without a question: ${posts()}`); await t.snap("closed"); await quiet(t);
    await t.click(group); t.check(await shows(ID.idle) && await t.page.locator(`${row(ID.idle)} button[title="Close"]`).count() === 0, "Earlier shows it, and it has nothing to close"); await t.page.locator(row(ID.idle)).scrollIntoViewIfNeeded(); await t.snap("earlier"); await t.click(group);
    // A command in the background: only the session service knows, so it says no and the page asks.
    await back(); t.fx.stops[ID.idle] = { status: "idle", work: ["npm run dev"] }; await press(ID.idle);
    t.check(await asks() === 1 && (await t.page.locator("#dialog").innerText()).includes('"npm run dev" still runs') && await shows(ID.idle), "it asks when something still runs"); await t.snap("asks");
    await t.click('#dialog button:text-is("Cancel")'); t.check(posts().at(-1) === "closeidle" && await shows(ID.idle), "Cancel leaves it open");
    await press(ID.idle); await t.click('#dialog button:text-is("Close session")'); await t.settle(300); t.check(posts().at(-1) === "close" && !(await shows(ID.idle)), "your yes closes it"); await quiet(t);
    // An older session service goes on through an update, and does not know the new request.
    await back(); t.fx.stops = {}; t.fx.fail(`POST /api/sessions/${ID.idle}/closeidle`, "Not found.", 404); await press(ID.idle); t.check(await asks() === 1, "an older session service: it asks, as before"); await t.click('#dialog button:text-is("Cancel")');
    t.fx.fail(`POST /api/sessions/${ID.idle}/closeidle`, "The session service is not running.", 503); await press(ID.idle); t.check(await asks() === 0 && await shows(ID.idle), "not closed: it stays"); await t.snap("not-closed"); await quiet(t); t.fx.on.clear();
    await press(ID.pinned); t.check(await shows(ID.pinned) && (await t.page.locator("#toast").innerText()).includes("still pinned at the top"), "a pinned one stays at the top"); await quiet(t);
    const n = posts().length; await press(ID.busy); t.check(await asks() === 1 && posts().length === n, "one that works asks first"); await t.click('#dialog button:text-is("Cancel")');
    await t.go(session(ID.idle)); await menu(t, "Close session"); await t.settle(300); t.check(posts().at(-1) === "closeidle" && await asks() === 0, "the same in the menu of the session"); await t.snap("in-the-session");
    if (t.phone) return;
    await back(); await t.go("#/"); await t.page.locator("body").click({ position: { x: 5, y: 5 } }); await t.page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    for (let i = 0; i < 25 && !(await t.page.locator(`${row(ID.idle)}.picked`).count()); i++) await t.key("ArrowDown");
    const was = posts().length; await t.key("Control+x"); await t.settle(300); t.check(posts().length === was + 1 && !(await shows(ID.idle)), "Ctrl X does the same");
  },
  /** /clear starts a new conversation. The part from before it is out of the way, and one press away from the new one. */
  async cleared(t) {
    const group = '#list h2 button:has-text("Before /clear")', at = data.NOW;
    t.fx.cleared = { [ID.old]: { to: ID.stopped, at }, [ID.stopped]: { to: ID.idle, at } };
    await t.go("#/"); t.check(await t.page.locator(row(ID.old)).count() === 0 && await t.page.locator(row(ID.stopped)).count() === 0, "both old parts are folded"); await t.click(group); t.check(await t.page.locator(row(ID.old)).count() === 1 && await t.page.locator(row(ID.stopped)).count() === 1, "and there when you open the group"); await t.page.locator(row(ID.old)).scrollIntoViewIfNeeded(); await t.snap("group");
    await t.go(session(ID.idle)); const link = t.page.locator(".earlier a"); t.check(await link.count() === 1, "the new part has a link to it"); await link.scrollIntoViewIfNeeded(); await t.snap("link"); await link.click(); await t.settle(300); t.check(t.page.url().includes(ID.stopped), "it opens the part before");
    t.fx.sessions = t.fx.sessions.filter((x) => x.id !== ID.idle); await t.go("#/"); await t.settle(5100); await unfold(t); t.check(await t.page.locator(row(ID.stopped)).count() === 1, "without the new part, the last one is a normal row");
  },
  /** Keep awake: one switch, and under it what is true now. */
  async awake(t) {
    const box = t.page.locator(".setbody .awake"), flip = '.setbody [role="switch"]', says = async (what: string) => t.check((await box.innerText()).includes(what), `"${what}": ${await box.innerText()}`), now = (state: string, more: object = {}) => ({ state, why: "", system: "windows", partly: false, ...more });
    const posts = () => t.fx.log.filter((l) => l.startsWith("POST /api/settings")), come = async (awake: object) => { t.fx.awake = awake; await t.page.reload(); await t.settle(600); };
    await t.go("#/settings"); await t.snap("in-the-list"); await t.go("#/settings/awake"); await t.settle(300); await says("Off"); t.check(await t.page.locator(flip).getAttribute("aria-checked") === "false", "off at first"); await t.snap("off");
    t.check((await t.page.locator(flip).boundingBox())!.height >= 44 || !t.phone, "a finger can hit the switch"); t.check(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the screen");
    await t.click(flip); await t.settle(300); t.check(posts().length === 1 && posts()[0].endsWith('{"key":"awake","value":true}'), `one tap saves it: ${posts()}`); await says("Awake"); t.check(await t.page.locator(flip).getAttribute("aria-checked") === "true", "on"); await t.snap("on");
    await come(now("starting")); await says("Turning on"); await t.snap("starting"); await come(now("battery")); await says("Plug the computer in"); await t.snap("battery");
    await come(now("failed", { why: "Windows did not answer." })); await says("Windows did not answer. The computer can go to sleep."); await t.snap("failed");
    await come(now("on", { system: "linux", partly: true })); await says("Awake, but check one thing"); t.check(!(await t.page.locator(".facts").innerText()).includes("WSL"), "only what is about this system"); await t.snap("partly");
    // The page about the phone says it too, with the way to the switch.
    const row = t.page.locator(".health li").filter({ has: t.page.locator("b", { hasText: /computer/ }) }); await come(now("on")); await t.go("#/settings/phone"); await t.settle(300); t.check((await row.innerText()).includes("The computer stays awake") && !await row.locator("a").count(), "the phone page says that it stays awake");
    t.fx.settings.awake = false; t.fx.awake = undefined; await t.page.reload(); await t.settle(600); t.check((await row.innerText()).includes("The computer can go to sleep"), "or that it can sleep"); await t.snap("phone-page"); await row.locator('a:text-is("Keep awake")').click(); await t.settle(200); t.check(await t.page.evaluate(() => location.hash) === "#/settings/awake", "one tap to the switch");
    await t.click(flip); await t.settle(200); await t.click(flip); await t.settle(200); await says("Off"); t.check(posts().at(-1)!.endsWith('{"key":"awake","value":false}'), "and off again");
    // What is new leads here too.
    t.fx.news = { ...data.news(), items: [{ id: "keep-awake", title: "Keep your computer awake", text: "One switch in the settings.", target: "awake" }] }; await t.go(); await t.page.reload(); await t.settle(600); await t.click('#whatsnew button:text-is("Show me")'); await t.settle(300);
    t.check(await t.page.evaluate(() => location.hash) === "#/settings/awake" && t.fx.log.some((l) => l.startsWith("POST /api/news/seen") && l.endsWith('{"ids":["keep-awake"]}')), "the card of what is new opens the switch, and does not come again");
  },
  /** What is new after an update: one card on the start page, which you see once. */
  async news(t) {
    const card = t.page.locator("#whatsnew"), list = t.page.locator(".taskstop"), posts = () => t.fx.log.filter((l) => l.startsWith("POST /api/news/seen")), again = async () => { await t.page.reload(); await t.settle(600); };
    const button = (name: string) => t.page.locator(`#whatsnew .actions :text-is("${name}")`), fresh = async () => { t.fx.news = data.news(); await t.page.evaluate(() => localStorage.setItem("homeview", "sessions")); await again(); };
    t.fx.agenda = data.agenda(); await t.go(); t.check(await card.count() === 0, "nothing new, or a server from before it: no card");
    t.fx.news = data.news(); await t.settle(5100); t.check(await card.count() === 0, "never in the middle of your work: only a page that starts with it shows it");
    await again(); t.check(await card.count() === 1 && (await card.innerText()).includes("New in Hwee 1.40.0") && (await card.innerText()).includes("A to-do list on your start page"), `the card, with the version: ${await card.allInnerTexts()}`); t.check(!(await t.page.locator("#phoneoffer").count()), "one thing at a time: the offer for the phone waits");
    t.check(await t.page.evaluate(() => document.activeElement === document.body || !document.querySelector("#whatsnew")!.contains(document.activeElement)), "it takes no focus"); t.check(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the screen"); await t.snap("card");
    if (t.phone) for (const b of await card.locator(".btn").all()) { const box = (await b.boundingBox())!; t.check(box.height >= 44, `a finger can hit "${await b.innerText()}": ${box.height}`); }
    const all = button("All changes"); t.check(await all.getAttribute("href") === "https://github.com/huy-jack/hwee/releases" && await all.getAttribute("target") === "_blank", "all changes: the page of all releases, in a new tab");
    await t.go(session(ID.idle)); t.check(await card.count() === 0, "not inside a conversation"); await t.go("#/settings/look"); t.check(await card.count() === 0, "not beside the settings"); await t.go(); t.check(await card.count() === 1 && !posts().length, "back on the start page it is still there: looking is not an answer");
    // "Show me" goes to the list, and the card does not come again.
    await t.click('#whatsnew .actions button:text-is("Show me")'); await t.settle(300); t.check(posts().length === 1 && posts()[0].endsWith('{"ids":["to-do"]}'), `it says which item you saw: ${posts()}`); t.check(await card.count() === 0 && await list.isVisible(), "the card leaves and the tasks show, also where you chose the sessions");
    const inAdd = await t.page.evaluate(() => document.activeElement?.matches(".taskstop .addrow input") === true); t.check(inAdd === !t.phone, t.phone ? "on a phone no keyboard opens" : "the cursor is in the field to add"); await t.snap("shown");
    await again(); t.check(await card.count() === 0, "seen once, on every device: the server keeps it");
    // "Got it" ends it where you are.
    await fresh(); t.check(await card.count() === 1, "a next time"); await t.click('#whatsnew .actions button:text-is("Got it")'); t.check(await card.count() === 0 && posts().length === 2 && posts()[1].endsWith('{"ids":["to-do"]}'), `got it: ${posts()}`); t.check(!(await list.isVisible()) && await t.page.locator("#list").isVisible(), "and the view you chose stays");
    await t.settle(5100); t.check(await card.count() === 0, "a later look of the page does not bring it back");
    // Several at once, and one that this page has no place for.
    t.fx.news = data.news(true); await again(); t.check(await card.locator("h4").count() === 2 && await card.locator('button:text-is("Show me")').count() === 1 && await button("Show me").count() === 0, "two items: each with its own way there, and only where the page knows one"); await t.snap("two"); t.check(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "two items fit too");
    await t.click('#whatsnew button:text-is("Show me")'); await t.settle(300); t.check(await card.locator("h4").count() === 1 && posts().at(-1)!.endsWith('{"ids":["to-do"]}'), "one of two: the other stays"); await t.click('#whatsnew .actions button:text-is("Got it")'); t.check(await card.count() === 0 && posts().at(-1)!.endsWith('{"ids":["later"]}'), `and leaves with its own answer: ${posts().at(-1)}`);
    // A profile without the list has nothing to be shown, and somebody new has the first steps.
    t.fx.agenda = { ...data.agenda(), on: false, rows: [] }; await fresh(); t.check(await card.count() === 0, "the list is off in this profile: no card about it");
    t.fx.agenda = data.agenda(); t.fx.sessions = []; await t.page.evaluate(() => localStorage.removeItem("firststeps")); await fresh(); t.check(await card.count() === 0, "somebody new sees the first steps, not what changed");
  },
  /** The start page as tasks: each task is one line, and a press opens it with its reason, its sessions and its buttons. Then the sessions of no task. */
  async agenda(t) {
    const top = t.page.locator(".taskstop"), views = t.page.locator(".homeview:visible"), line = (key: string) => t.page.locator(`.todo[data-key="${key}"]`), posts = (what: string) => t.fx.log.filter((l) => l.startsWith(`POST /api/agenda/${what}`)), last = (what: string) => posts(what).at(-1) ?? "";
    const inside = () => t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), under = (id: string) => t.page.locator(`#list .in [data-id="${id}"]`), once = () => t.page.evaluate(() => { const ids = [...document.querySelectorAll("#list [data-id]")].map((n) => n.getAttribute("data-id")); return ids.length === new Set(ids).size; });
    /** Each heading with the keys of the tasks under it. */
    const groups = () => t.page.evaluate(() => { const out: string[] = []; for (const n of document.querySelectorAll("#list > *")) { if (n.matches("h2")) out.push(`${n.textContent!.replace(/\s+/g, " ").replace(/\d+/g, "").trim()}:`); else if (n.matches(".task")) out[out.length - 1] += ` ${n.getAttribute("data-key")}`; } return out.join("|"); });
    const names = async (group: string) => (await groups()).split("|").find((g) => g.startsWith(`${group}:`)) ?? "";
    const isOpen = async (key: string) => (await line(key).locator(".open").getAttribute("aria-expanded")) === "true";
    const flip = async (key: string, open = true) => { if (await isOpen(key) !== open) await t.click(`.todo[data-key="${key}"] .open`); await t.settle(200); };
    /** The menu of a task: the ⋯ at its end, on a phone and with the mouse. */
    const act = async (key: string, choice: string) => { if (!t.phone) await line(key).hover(); await t.click(`.todo[data-key="${key}"] .more`); await t.click(`#dialog .choices button:has-text("${choice}")`); await t.settle(300); };
    const menu = async (id: string, choice: string) => { await t.page.locator(`#list [data-id="${id}"]`).hover(); await t.click(`#list [data-id="${id}"] .more`); await t.click(`#dialog .choices button:has-text("${choice}")`); await t.settle(300); };
    const pill = async (key: string) => (await line(key).locator(".taskstate").innerText()).trim();
    await t.go(); t.check(await top.count() === 0 && await t.page.locator(".homeview").count() === 0, "a server from before the list: nothing of it is drawn");
    // A server from before 1.41 names one session for a row. The page shows it under its task all the same.
    const asks = t.fx.get(ID.question); asks.ask = { ...asks.ask!, options: [{ label: "Blue", description: "" }, { label: "Green", description: "" }] };
    t.fx.agenda = data.agenda(); await t.page.reload(); await t.settle(600);
    t.check(await top.isVisible() && await views.count() === 1 && await t.page.locator("#agenda").count() === 0, "Tasks is the start view, with its switch, and no second column"); t.check(await inside(), "nothing goes past the side of the screen"); await t.snap("tasks");
    const all = await groups(); t.check(all.startsWith("Needs you: own:asks|Your move: own:first pr:github:acme/shop#41 pr:github:acme/shop#42 pr:github:acme/shop#45|In progress: own:works|Waiting: pr:github:acme/shop#44|Later: own:paused issue:acme/shop#12 own:new|Sessions without a task:"), `the groups, and the task of a question first: ${all}`);
    t.check(await t.page.locator("#list .prio").count() === 0, "no task has a priority: no place is kept for one");
    // One line each: the state in Hwee's words, the same for every service. Under Your move it says why.
    t.check(await pill("own:asks") === "Claude asks" && await pill("pr:github:acme/shop#41") === "Ready to merge" && await pill("pr:github:acme/shop#42") === "Checks failed" && await pill("own:new") === "Not started", "each task says its state in a few words");
    t.check(await pill("own:first") === "Up next", `a task that you put first says it is up next, not only "Not started": ${await pill("own:first")}`);
    const right = await t.page.locator("#list .task .taskcount").evaluateAll((all) => [...new Set(all.map((n) => Math.round(n.getBoundingClientRect().right)))]); if (!t.phone) t.check(right.length === 1, `the counts of sessions end at one place on every line: ${right}`);
    // Shut, a task shows only a session that asks you. Open, it shows all of them.
    t.check(await under(ID.question).count() === 1 && await under(ID.busy).count() === 0 && await under(ID.prs).count() === 0, "a shut task shows only the session that asks you");
    t.check(await under(ID.question).evaluate((n) => n.classList.contains("card")) && await t.page.locator(`#list .in [data-id="${ID.question}"] .options`).count() === 1, "a question under its task keeps its answers");
    await flip("own:asks"); t.check((await t.page.locator("#list .taskwhy").first().innerText()).includes("Claude asks you: Shall I add an index"), "open, a task says why it is there"); await flip("own:asks", false);
    await flip("own:works"); t.check(await under(ID.busy).count() === 1 && await once(), "a press opens a task with its session, and each session is once in the list");
    await flip("own:paused"); t.check(await pill("own:paused") === "Paused" && await under(ID.stopped).count() === 1, "a task with a closed session shows it when open"); await t.snap("open");
    t.check(await t.page.locator('.todo[data-key="own:paused"] + .taskwhy, .todo[data-key="own:paused"] ~ .taskbtns').count() >= 1, "and its buttons");
    await t.page.reload(); await t.settle(600); t.check(await isOpen("own:works") && await isOpen("own:paused") && !(await isOpen("own:new")), "open tasks stay open after a reload");
    await flip("own:paused", false); await t.page.reload(); await t.settle(600); t.check(!(await isOpen("own:paused")) && await isOpen("own:works"), "and a shut one stays shut");
    if (t.phone) for (const b of [line("own:new").locator(".open"), line("own:new").locator(".more")]) t.check((await b.boundingBox())!.height >= 44, "room for a finger on a task");
    if (t.phone) { const gaps = await t.page.locator("#list .task:has(.ref)").evaluateAll((all) => [...new Set(all.map((n) => Math.round(n.querySelector(".taskstate")!.getBoundingClientRect().left - n.querySelector(".ref")!.getBoundingClientRect().right)))]); t.check(gaps.length === 1 && gaps[0] >= 0 && gaps[0] <= 16, `on a phone the state comes right after the number, the same on every task: ${gaps}`); }
    // Your own rows: add, put first, remove, and take the removal back.
    await t.page.locator(".addrow input").fill("Call the bank"); await t.key("Enter"); await t.settle(300); t.check(last("add").endsWith('{"profile":"acme","text":"Call the bank"}'), `Enter adds it: ${last("add")}`); t.check((await names("Later")).includes("own:n10") && await t.page.locator(".addrow input").inputValue() === "", `it is in Later, and the field is empty again: ${await names("Later")}`);
    await t.page.locator(".addrow input").fill("   "); await t.key("Enter"); await t.settle(300); t.check(posts("add").length === 1, "spaces alone add nothing");
    await act("own:new", "Put first"); t.check(last("first").endsWith('{"profile":"acme","key":"own:new","on":true}'), `put first: ${last("first")}`); await t.settle(5100); t.check((await names("Your move")).includes("own:new") && await pill("own:new") === "Up next", "a task that is first is your move, and up next"); await t.snap("first");
    await act("own:new", "No longer first"); t.check(last("first").endsWith('"on":false}'), "and off again"); await t.settle(5100);
    await act("own:new", "Remove from the list"); t.check(last("remove").endsWith('{"profile":"acme","id":"new"}') && await line("own:new").count() === 0, `Remove takes your own row away: ${last("remove")}`); t.check((await t.page.locator("#toast").innerText()).includes("Removed from the list."), "and says so");
    await t.click('#toast button:text-is("Undo")'); await t.settle(300); t.check(posts("undo").length === 1 && await line("own:new").count() === 1, "Undo brings it back");
    if (!t.phone) await line("pr:github:acme/shop#42").hover(); await t.click('.todo[data-key="pr:github:acme/shop#42"] .more'); t.check(await t.page.locator('#dialog .choices button:has-text("Remove from the list")').count() === 0 && await t.page.locator('#dialog .choices button:has-text("Open in GitHub")').count() === 1, "a pull request cannot be removed, it leaves when it is merged, and it opens in GitHub"); await t.key("Escape"); await t.settle(300);
    // Priority: yours on any row, and without it again the one of the service.
    await act("own:new", "Priority"); await t.snap("priority"); await t.click('#dialog .choices button:has-text("High")'); await t.settle(300);
    t.check(last("level").endsWith('{"profile":"acme","key":"own:new","level":3}'), `one press saves it: ${last("level")}`); t.check((await line("own:new").locator(".prio.p3").innerText()) === "High", "the task shows it as a word"); t.check(await t.page.locator("#list .task .prio").count() === await t.page.locator("#list .task").count(), "now every task keeps a place for one, so the names start at one place");
    await act("own:new", "Priority"); await t.click('#dialog .choices button:has-text("Remove yours")'); await t.settle(300); t.check(last("level").endsWith('"level":null}'), `Remove yours: ${last("level")}`); await t.settle(5100); t.check(await t.page.locator("#list .prio").count() === 0, "and the row has none again");
    // Start: the row goes into the message box, and the new session belongs to it. A task with sessions starts one more.
    await flip("own:new"); await t.click('.taskbtns button:has-text("Start a session")'); const chip = t.page.locator("#compose .for .file"); t.check(await chip.count() === 1 && (await chip.innerText()).includes("Ask the bank"), "Start puts the row in the message box"); t.check(await t.page.locator(home).getAttribute("placeholder") === "Say what to do, or send it as it is", "and the box says what to do"); await t.snap("start");
    await t.click("#compose .for .file"); t.check(await chip.count() === 0, "the cross on it takes it out again"); await flip("own:new", false);
    await act("own:works", "Start another session for it"); t.check(await chip.count() === 1 && (await chip.innerText()).includes("Move the basket"), "a task with a session starts another one");
    t.fx.on.set("POST /api/sessions", { id: "made-1" }); await t.page.locator(home).fill("Look at the second page"); await t.settle(); await t.click("#compose [type=submit]"); await t.settle(600);
    const made = t.fx.log.find((l) => l.startsWith("POST /api/sessions ")) ?? ""; t.check(made.includes("Move the basket to the new design") && made.includes("Look at the second page"), `the session gets the row and your words: ${made}`); t.check(last("link").includes('"key":"own:works"') && last("link").includes('"session":"'), `and the row gets the session: ${last("link")}`); t.fx.on.clear();
    if (!t.phone) { await t.page.locator('#compose select[aria-label="Task"]').selectOption("own:new"); t.check((await chip.innerText()).includes("Ask the bank"), "the task pick of the box does what Start does"); await t.page.locator('#compose select[aria-label="Task"]').selectOption(""); t.check(await chip.count() === 0, "and No task takes it out"); }
    // A session of no task goes under one, moves, and goes out again. With the new form of the server each row names all its sessions.
    const three = (r: any) => (r.key === "own:works" ? [{ id: ID.busy, profile: "acme", closed: false }, { id: ID.background, profile: "acme", closed: false }, { id: ID.old, profile: "acme", closed: true }] : r.session ? [{ id: r.session.id, profile: "acme", closed: r.session.closed }] : []);
    t.fx.agenda = { ...data.agenda(), rows: data.agenda().rows.map((r) => ({ ...r, sessions: three(r) })) }; await t.page.reload(); await t.settle(600);
    const works = t.page.locator('#list .task[data-key="own:works"]'); await flip("own:works");
    t.check((await line("own:works").locator(".taskcount").innerText()) === "3 sessions", "the line says how many sessions work on it");
    const order = await t.page.evaluate((ids) => ids.map((id) => [...document.querySelectorAll("#list > *")].findIndex((n) => n.querySelector(`[data-id="${id}"]`))), [ID.busy, ID.background, ID.old]);
    t.check(order.every((n) => n > 0) && order[2] > order[0] && order[2] > order[1], `open, a task shows each of its sessions, the open ones first: ${order}`); t.check(await once(), "and each session is still once in the list"); await t.snap("three");
    const find = async (words: string) => { if (!(await t.page.locator("#search").isVisible())) await t.click("#find"); await t.page.locator("#search").fill(words); await t.settle(300); };
    await flip("own:works", false); await find("move the basket"); t.check(await works.count() === 1 && await t.page.locator("#list .task").count() === 1 && await under(ID.busy).count() === 1 && await under(ID.old).count() === 1, "a search by the words of a task opens it with all its sessions");
    await find("background check"); t.check(await works.count() === 1 && await under(ID.background).count() === 1 && await under(ID.busy).count() === 0, "a search by the words of a session shows it under its task"); await t.snap("search");
    await t.page.locator("#search").fill(""); await t.key("Escape"); await t.settle(300);
    await t.click('#list h2 button:has-text("In progress")'); t.check(await works.count() === 0 && await under(ID.busy).count() === 0, "a folded group hides its tasks and their sessions");
    await t.page.reload(); await t.settle(600); t.check(await works.count() === 0, "and stays folded after a reload"); await t.click('#list h2 button:has-text("In progress")'); t.check(await works.count() === 1, "a press opens it again");
    await menu(ID.idle, "Add to a task"); await t.snap("pick"); await t.page.locator(".taskfind").fill("bank"); t.check(await t.page.locator('.tasklist > button:not(:has-text("Make a task"))').count() === 1, "the field finds a task by its words"); await t.click('.tasklist > button:has-text("Ask the bank")'); await t.settle(300);
    t.check(last("attach").endsWith(`{"profile":"acme","session":"${ID.idle}","key":"own:new"}`) && await isOpen("own:new") && await under(ID.idle).count() === 1, `the task opens, and the session is under it at once: ${last("attach")}`); await t.snap("attached");
    await menu(ID.idle, "Move to another task"); await t.click('.tasklist > button:has-text("Look at the slow test")'); await t.settle(300); t.check(last("attach").endsWith('"key":"own:paused"}') && (await names("Later")).includes("own:paused") && await under(ID.idle).count() === 1, "and moves to another");
    await menu(ID.idle, "Remove from this task"); t.check(last("attach").endsWith('"key":""}') && await under(ID.idle).count() === 0 && await t.page.locator(`#list [data-id="${ID.idle}"]`).count() === 1, "out of its task, it is with the sessions of no task");
    await menu(ID.idle, "Add to a task"); await t.click('#dialog button:has-text("Make a task from this session")'); await t.settle(300); t.check(last("add").includes(`"session":"${ID.idle}"`) && await under(ID.idle).count() === 1, `a new task for the session, open with it: ${last("add")}`);
    // Sessions, on this device: the sessions alone at every width. The tasks are in the Tasks view.
    const tasksTab = t.page.locator(".homeview:visible [role=tab]:nth-child(1) small"), moves = await t.page.locator('#list h2 button:has-text("Your move") small').innerText();
    t.check(await tasksTab.count() === 0, "in the Tasks view its tab has no count: the list says it");
    await t.click(".homeview:visible [role=tab]:nth-child(2)"); await t.settle(300); t.check(await top.count() === 0 && await t.page.locator("#list .task, #list .todo, #agenda").count() === 0, "the view of sessions has the sessions alone, also on a wide screen"); t.check(await inside(), "and fits");
    t.check(await tasksTab.count() === 1 && await tasksTab.innerText() === moves && await tasksTab.getAttribute("title") === `${moves} tasks are your move`, `the Tasks tab counts the tasks of Your move, as its heading does: ${await tasksTab.allInnerTexts()} and ${moves}`);
    const asking = t.page.locator(".homeview:visible [role=tab]:nth-child(2) small.need"); t.check(await asking.count() === 1 && /^\d+$/.test(await asking.innerText()), `and the Sessions tab the sessions that ask, in their own colour: ${await asking.allInnerTexts()}`); await t.snap("tab-counts");
    await t.page.reload(); await t.settle(600); t.check(await top.count() === 0, "the choice stays after a reload"); await t.snap("sessions");
    await t.click(".homeview:visible [role=tab]:nth-child(1)"); await t.settle(300); t.check(await top.isVisible(), "and back to the tasks");
    await t.go(session(ID.idle)); await t.settle(300); t.check(await t.page.locator("#list .task").count() === 0, "beside a conversation the list is the one of sessions"); if (await t.page.locator("#home").isVisible()) t.check((await t.page.locator("#home small").innerText()) === "5", "the button to the start page has the count");
    // The owners on GitHub: each shows in the profile that works most for it, and you can choose.
    t.fx.agenda.owners = [{ name: "acme", here: true, picked: false }, { name: "shop-two", here: false, picked: false }];
    await t.go(); await t.page.reload(); await t.settle(600); await t.click('.taskstop [aria-label="More: To do"]'); await t.snap("menu");
    t.check(await t.page.locator('#dialog :text("Show shop-two on GitHub here")').count() === 1, "the menu has a switch for each owner"); await t.click('#dialog :text("Show shop-two on GitHub here")'); await t.settle(300);
    t.check(last("owner").endsWith('{"profile":"acme","owner":"shop-two","here":true}'), `one press shows it here: ${last("owner")}`); await t.key("Escape"); await t.settle(300);
    // Off, for this profile on every device.
    await t.click('.taskstop [aria-label="Look again"]'); t.check(posts("look").length === 1, "Look again asks the server to read now");
    await t.click('.taskstop [aria-label="More: To do"]'); await t.click('#dialog .choices button:has-text("Hide the to-do list")'); await t.settle(300);
    t.check(last("show").endsWith('{"profile":"acme","on":false}') && await top.count() === 0 && await t.page.locator(".homeview").count() === 0, `hidden: neither the tasks nor the switch: ${last("show")}`); t.check(await t.page.locator("#list").isVisible() && await inside(), "the sessions have the whole page again"); await t.snap("off");
    await t.go("#/settings/sessions"); await t.settle(300); const on = t.page.locator('[data-set="To-do list"]'); t.check(await on.count() === 1 && await on.getAttribute("aria-checked") === "false", "the settings have the switch, and it is off"); await t.snap("setting");
    await on.click(); await t.settle(300); t.check(last("show").endsWith('"on":true}'), "on again from there"); await t.go(); await t.settle(300); t.check(await top.isVisible(), "and the tasks are back");
    // Nothing on it yet: it says how to fill it, and where the rows of the services come from.
    t.fx.agenda = { on: true, rows: [], sources: [], undo: false }; await t.page.reload(); await t.settle(600);
    t.check(await t.page.locator('.taskstop [aria-label="Look again"]').isVisible() && await t.page.locator("#list .task").count() === 0, "an empty list has the field and Look again: that press reads Linear and Jira the first time"); t.check((await t.page.locator(".tasksempty").innerText()).includes("Type what you have to do") && await t.page.locator(".tasksempty small").count() === 1, "and says how to fill it"); await t.snap("empty");
    // With Linear and Jira: the priority as a word, a word Hwee does not know as it is, and the status of the service inside.
    t.fx.agenda = data.agendaTickets(); await t.page.reload(); await t.settle(600);
    if (!t.phone) t.check((await t.page.locator(".taskstop .from").innerText()).includes("Linear"), "the line of the sources names Linear");
    t.check((await line("ticket:OPS-7").locator(".prio.p4").innerText()) === "Urgent" && (await line("ticket:ENG-1").locator(".prio.p3").innerText()) === "High", "a ticket shows its priority as a word");
    t.check((await line("ticket:SHOP-5").locator(".prio.p0").innerText()) === "Hoch", "a word of the service that Hwee does not know is shown as it is");
    t.check((await names("Your move")).includes("ticket:OPS-7") && await pill("ticket:OPS-7") === "Up next", "an urgent ticket that nobody started is your move, and up next");
    t.check(await pill("ticket:ENG-1") === "Started", "a ticket in progress says Started, whatever its team calls that"); await flip("ticket:ENG-1"); t.check((await t.page.locator("#list .taskwhy").first().innerText()).includes("In Progress"), "open, it says the status in the words of its team");
    const more = t.page.locator("#list .showmore"); t.check(await more.count() === 1 && /^Show \d+ more$/.test((await more.innerText()).trim()), "a long Later shows the first tasks, and a button for the rest"); if (t.phone) t.check((await more.boundingBox())!.height >= 44, "room for a finger");
    const before = await t.page.locator("#list .task").count(); await t.click("#list .showmore"); t.check(await t.page.locator("#list .task").count() > before && await more.count() === 0, "a press shows them all"); t.check(await line("ticket:OPS-4").locator(".prio.none").count() === 1, "one without a priority keeps an empty place, so the names start at one place");
    t.check(await inside(), "nothing goes past the side of the screen"); await t.snap("tickets");
    t.fx.agenda = { ...data.agenda(), sources: [{ name: "GitHub", at: data.NOW - 3_600_000, problem: "GitHub does not answer." }] }; await t.page.reload(); await t.settle(600); t.check((await t.page.locator(".taskstop .from").innerText()).includes("GitHub does not answer.") && await line("pr:github:acme/shop#42").count() === 1, "when GitHub fails, the line says so, also on a phone, and the last rows stay"); await t.snap("problem");
  },
  /** After your answer: one button to the next session that needs you. */
  async next(t) {
    const link = t.page.locator("#strip .onward"), there = async () => (await link.count()) === 1 && await link.isVisible(), end = () => t.page.locator("#log").evaluate((l) => l.scrollHeight - l.scrollTop - l.clientHeight), at = () => new URL(t.page.url()).hash;
    t.fx.snapshot[ID.bash] = { pending: [data.bash, data.edit] }; await t.go(session(ID.bash)); await t.page.locator("#foot .ask").first().waitFor(); await t.settle(800); t.check(!(await there()), "not before you answer");
    const allow = t.page.locator("#foot .ask .btn.primary").first(), press = async () => { for (let i = 0; i < 8 && t.fx.log.filter((l) => l.includes("/answer")).length === was; i++) { await allow.click(); await t.settle(800); } };
    let was = 0; await press(); t.fx.send(ID.bash, { type: "pending", pending: [data.edit] }); await t.settle(800); t.check(!(await there()), "not while this session still asks something");
    was = 1; await press(); t.fx.get(ID.bash).status = "busy"; t.fx.send(ID.bash, { type: "pending", pending: [] }); await link.waitFor(); const first = await link.innerText();
    await link.dispatchEvent("click"); t.check(at().includes(ID.bash), "the second tap of two does not take you away"); await t.settle(800); t.check(await end() < 2, `the end of the conversation stays on the screen: ${await end()}`); await t.snap("next");
    // The same order as in the list. The one in a terminal is the oldest, but you cannot answer it here.
    const waits = t.fx.sessions.filter((s) => s.status === "needs-you").sort((a, b) => a.updatedAt - b.updatedAt), to = waits.find((s) => s.control !== "view")!; t.check(first === `Next: ${to.title}`, `it says where: ${first}`);
    await link.click(); await t.settle(300); t.check(at().includes(to.id), `it goes there: ${at()}`); t.check(!(await there()), "and there it waits for your answer");
    // A message is an answer too. A long name is cut off, and the way goes when nobody waits any more.
    for (const s of t.fx.sessions) if (s.status === "needs-you" && s.id !== ID.plan) s.status = "idle";
    await t.go(session(ID.idle)); await t.page.locator(box).fill("Go on."); await t.page.locator(box).evaluate((b: HTMLTextAreaElement) => b.form!.requestSubmit()); await t.settle(900); t.check(await there() && (await link.innerText()).includes("Plan the search page"), "after a message"); t.check(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page is not wider than the screen"); await t.snap("long-name");
    await t.page.locator(box).focus(); await t.click("#strip .onward"); t.check(at().includes(ID.plan), `a tap while the message box is open: ${at()}`); await t.go(session(ID.idle)); await t.page.locator(box).fill("And this."); await t.page.locator(box).evaluate((b: HTMLTextAreaElement) => b.form!.requestSubmit()); await t.settle(900); t.check(await there(), "again after a message");
    t.fx.get(ID.plan).status = "busy"; await t.settle(5100); t.check(!(await there()), "nobody waits: no button"); await t.snap("nobody");
    t.fx.get(ID.plan).status = "needs-you"; await t.settle(5100); if (!t.phone) { await t.key("Control+k"); await type(t, "#dialog .find input", "next session"); await t.snap("palette"); await t.key("Enter"); await t.settle(300); t.check(at().includes(ID.plan), "also in the window of Ctrl K"); }
  },
  /** Your labels: without one the list is as it always was. With one, every row has a place for it. */
  async labels(t) {
    const tile = (id: string) => t.page.locator(`${row(id)} .tag`), dialog = "#dialog form.label", posts = () => t.fx.log.filter((l) => l.includes("/label")), left = (id: string) => t.page.locator(`${row(id)} .t`).evaluate((n) => { const r = document.createRange(); r.selectNodeContents(n); return Math.round(r.getBoundingClientRect().left); });
    await t.go("#/"); t.check(await t.page.locator(".tag, #list.tagged").count() === 0, "no label: nothing in the list says so"); if (!t.phone) { await t.page.hover(row(ID.idle)); t.check(!(await t.page.locator(`${row(ID.idle)} .addtag`).isVisible()), "and no empty tile"); }
    // The header of the open session. On a phone its menu.
    await t.go(session(ID.idle)); if (t.phone) { t.check(!(await t.page.locator(".toptag").isVisible()), "a phone has no room for an empty one"); await menu(t, "Add a label"); } else await t.click(".toptag");
    await t.page.locator(dialog).waitFor(); await t.click(`${dialog} [aria-label="Blue"]`); await t.snap("window"); await t.click(`${dialog} [aria-label="🚀"]`); await t.settle(300);
    t.check(posts().length === 1 && posts()[0].includes('{"text":"🚀","colour":"blue"}'), `one press saves both: ${posts()}`); t.check(!(await t.page.locator(dialog).isVisible()), "the window closes"); t.check(await t.page.locator(".toptag .tag").innerText() === "🚀", "the header has it"); await t.snap("header");
    // Your own text, and what does not fit.
    t.fx.labels[ID.prs] = { text: "PR", colour: "green" }; t.fx.labels[ID.bash] = { text: "782", colour: "orange" }; t.fx.labels[ID.busy] = { text: "Ẩn", colour: "" };
    await t.go("#/"); await t.settle(5100); t.check(await tile(ID.idle).innerText() === "🚀", "the row has it"); t.check(await left(ID.idle) === await left(ID.seen), `names start at the same place: ${await left(ID.idle)} ${await left(ID.seen)}`); t.check(await t.page.locator(`${row(ID.bash)} > a .tag`).innerText() === "782", "a card has it"); await t.snap("list");
    if (t.phone) { await t.click(`${row(ID.seen)} .more`); await t.settle(300); t.check((await t.page.locator("#dialog .recall").innerText()).includes("SHOP-41"), "More says what it was about"); await t.snap("more"); await t.click('#dialog .choices button:has(b:text-is("Add a label"))'); }
    else { await t.page.hover(row(ID.seen)); await t.click(`${row(ID.seen)} .addtag`); }
    const own = t.page.locator(`${dialog} input[autocomplete]`), save = t.page.locator(`${dialog} button[type=submit]`);
    await own.fill("LONG"); t.check(await save.isDisabled(), "four letters do not fit"); await own.fill("PR"); await t.settle(); t.check((await t.page.locator(`${dialog} .note`).innerText()).startsWith("Already on: "), "it says who has it"); await t.snap("own"); t.check(await save.isEnabled(), "the same one twice is allowed"); await save.click(); await t.settle(300); t.check(await tile(ID.seen).innerText() === "PR", "saved");
    // It fails: the old one comes back, and the window stays.
    await t.go(session(ID.idle)); t.fx.fail(`POST /api/sessions/${ID.idle}/label`, "Not saved.", 500); await t.click(".toptag"); await t.click(`${dialog} .bad`); await t.settle(300); t.check(await t.page.locator(".toptag .tag").innerText() === "🚀" && await t.page.locator(dialog).isVisible(), "not saved: it is still there"); t.fx.on.clear(); await t.settle(5100);
    await t.click(`${dialog} .bad`); await t.settle(300); t.check(await t.page.locator(".toptag .tag").count() === 0, "removed");
    // The widest letters fit in the tile too.
    t.fx.labels[ID.prs] = { text: "WWW", colour: "green" }; t.fx.labels[ID.busy] = { text: "WM", colour: "" }; await t.go("#/"); await t.settle(5100);
    const cut = await t.page.locator(".tag").evaluateAll((all) => all.flatMap((n) => { const r = document.createRange(); r.selectNodeContents(n); const text = r.getBoundingClientRect(), box = n.getBoundingClientRect(); return text.left < box.left + 1 || text.right > box.right - 1 ? [`${n.textContent} ${text.width} in ${box.width}`] : []; }));
    t.check(!cut.length, `cut off: ${cut}`);
    if (!t.phone) { await t.key("Control+k"); await type(t, "#dialog .find input", "782"); t.check((await t.page.locator("#found [aria-selected=true]").innerText()).includes("782"), "found by its label"); await t.snap("palette"); await t.key("Escape"); }
  },
  /** What a session was about, beside its row. */
  async recall(t) {
    if (t.phone) return; // there it is in "More": see labels
    const card = t.page.locator(".recallcard"), box = (s: string) => t.page.locator(s).boundingBox().then((b) => b!), apart = async () => { const a = await box(".recallcard"), b = await box(row(ID.idle)); return a.x >= b.x + b.width || a.y >= b.y + b.height || a.y + a.height <= b.y; }, away = async () => { await t.page.mouse.move(640, 5); await t.settle(100); };
    await t.go("#/"); await t.page.hover(`${row(ID.idle)} .t`); await t.settle(200); t.check(await card.count() === 0, "not at once"); await t.settle(500); t.check((await card.innerText()).includes("You began with"), "after a moment"); t.check(await apart(), "it is not on its row"); await t.snap("start"); await away(); t.check(await card.count() === 0, "gone with the mouse");
    await t.go(session(ID.prs)); await t.page.hover(`${row(ID.idle)} .t`); await t.settle(700); t.check(await apart(), "beside the list"); await t.snap("beside"); await t.key("Escape"); t.check(await card.count() === 0 && new URL(t.page.url()).hash.includes(ID.prs), "Esc closes only the card"); await away();
    t.fx.fail(`GET /api/sessions/${ID.seen}/recall`, "No.", 500); await t.page.hover(`${row(ID.seen)} .t`); await t.settle(700); t.check((await card.innerText()).includes("Where"), "without an answer it says what the list knows"); await t.page.locator("#foot textarea[name=text]").focus(); await t.page.keyboard.type("a"); await t.settle(100); t.check(await card.count() === 0, "you write: it goes");
  },
};
