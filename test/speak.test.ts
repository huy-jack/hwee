import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DASHBOARD_VOICE_IDLE_MS = "600";
const { MAX_SENTENCE, speakerFiles } = await import("../src/speaker.ts"), { isSpeakerAwake, sayable, speak, speakPid, wakeSpeaker } = await import("../src/speak.ts");
const { countWords, isSpoken, sentences, summarize } = await import("../src/summary.ts"), { askedVoices } = await import("../src/voice-get.ts");
const never = new AbortController().signal, LONG = "The upload is fixed.\n\n| Size | After |\n|---|---|\n| 150 MB | ok |\n";

test("a short answer in the right language is its own summary, any other needs one", () => {
  assert.ok(isSpoken("Done. All 12 tests pass.", "en"));
  assert.ok(isSpoken("Xong rồi. Mọi bài kiểm tra đều đạt.", "vi"));
  assert.ok(!isSpoken("Done. All 12 tests pass.", "vi"));
  assert.ok(!isSpoken("Xong rồi. Mọi bài kiểm tra đều đạt.", "en"));
  assert.ok(!isSpoken("C'est fait, tout est réparé.", "en"));
  for (const text of ["I changed `a.ts`.", "- one\n- two", "1. one", "See src/a.ts now.", "One.\n\nTwo.", LONG, "word ".repeat(31)]) assert.ok(!isSpoken(text, "en"), text);
});

test("sentences: a number keeps its point, a very short one goes with another, a very long one is cut between words", () => {
  assert.deepEqual(sentences("The new version is 1.5 times faster. Every test passes now.\nDo you want to ship it?", "en"), ["The new version is 1.5 times faster.", "Every test passes now.", "Do you want to ship it?"]);
  assert.deepEqual(sentences("Done. The login works again. OK?", "en"), ["Done. The login works again. OK?"]);
  assert.deepEqual(sentences("Lỗi đăng nhập đã được sửa. Bạn có muốn tôi mở pull request không?", "vi"), ["Lỗi đăng nhập đã được sửa.", "Bạn có muốn tôi mở pull request không?"]);
  const long = sentences(`${"word ".repeat(400)}end.`, "en");
  assert.ok(long.length > 3 && long.every((s) => s.length <= MAX_SENTENCE)); assert.equal(countWords(long.join(" ")), 401);
  assert.equal(sentences("x".repeat(1_500), "en").join("").length, 1_500);
});

test("what a voice reads wrong is gone", () => {
  assert.equal(sayable("**Hwee** is `ready` | now", "en"), "Hwee is ready now");
  assert.equal(sayable("hwee đã sẵn sàng", "vi"), "Huy đã sẵn sàng");
});

test("the summary: one question to Claude, a second one when it is too long, and the question for you is never cut", async () => {
  const asked: string[] = [], says = (...all: string[]) => async (_p: string, _s: string, text: string) => { asked.push(text); return all.shift()!; };
  assert.deepEqual(await summarize("x", "Done. It works.", "en", never, says()), ["Done. It works."]); assert.equal(asked.length, 0);
  assert.deepEqual(await summarize("x", LONG, "en", never, says("The upload is fixed. Do you want to ship it?")), ["The upload is fixed.", "Do you want to ship it?"]); assert.equal(asked.length, 1);
  const much = `The upload is fixed now. ${"This sentence says a lot of things that nobody needs. ".repeat(20)}Do you want to ship it?`;
  asked.length = 0; assert.deepEqual(await summarize("x", LONG, "en", never, says(much, "The upload is fixed. Do you want to ship it?")), ["The upload is fixed.", "Do you want to ship it?"]); assert.match(asked[1], /too long to listen to/);
  const cut = await summarize("x", LONG, "en", never, says(much, much));
  assert.ok(countWords(cut.join(" ")) <= 96); assert.equal(cut[0], "The upload is fixed now."); assert.equal(cut.at(-1), "Do you want to ship it?");
  await assert.rejects(summarize("x", LONG, "en", never, says("  ")), { status: 502 });
});

test("a very long answer keeps its start and its end, and only 3 are written at once", async () => {
  let text = "";
  await summarize("x", `FIRST ${"a ".repeat(50_000)} LAST`, "en", never, async (_p, _s, t) => { text = t; return "Done, and it works."; });
  assert.ok(text.length < 61_000 && text.includes("FIRST") && text.includes("LAST"));
  let go = () => {}; const wait = new Promise<void>((r) => { go = r; }), slow = async () => { await wait; return "Done, and it works."; }, all = [1, 2, 3].map(() => summarize("x", LONG, "en", never, slow));
  await assert.rejects(summarize("x", LONG, "en", never, slow), { status: 429 });
  go(); await Promise.all(all); await summarize("x", LONG, "en", never, slow);
});

test("the models to load", () => {
  assert.deepEqual(askedVoices([]), ["v3", "small", "vi", "speak"]); assert.deepEqual(askedVoices(["speak"]), ["speak"]); assert.equal(askedVoices(["other"]), null);
});

test("without the voice it says what to run", { skip: speakerFiles() !== null && "the voice is installed" }, () => assert.throws(() => wakeSpeaker(), /node scripts\/voice\.ts speak/));

test("the voice: both languages have sound, a crash is told, the next one works, and it leaves by itself", { skip: !speakerFiles() && "the voice is not installed: node scripts/voice.ts speak" }, async () => {
  const seconds = async (text: string, lang: "en" | "vi") => { const s = (await speak({ text, lang }))!, all = new Int16Array(s.samples); assert.ok(all.some((n) => Math.abs(n) > 1_000), "it is not silent"); return all.length / s.rate; };
  const en = await seconds("The login works again.", "en"), vi = await seconds("Bạn có thể đăng nhập lại.", "vi");
  assert.ok(en > 0.8 && en < 5, `${en} s`); assert.ok(vi > 0.8 && vi < 5, `${vi} s`);
  assert.equal(await speak({ text: "** … **", lang: "en" }), null);
  const pid = speakPid()!, long = speak({ text: "This is a long sentence that takes some time to make. ".repeat(8), lang: "en" });
  process.kill(pid, "SIGKILL");
  await assert.rejects(long, { status: 502 });
  await seconds("It speaks again.", "en"); assert.notEqual(speakPid(), pid);
  for (let n = 0; n < 100 && isSpeakerAwake(); n++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!isSpeakerAwake());
});
