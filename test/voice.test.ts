import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "../src/path.ts";
import { Readable } from "node:stream";
import { test } from "node:test";
import { spoken } from "../web/src/text.ts";

process.env.DASHBOARD_VOICE_IDLE_MS = "600";
const { VOICE_DIR } = await import("../src/paths.ts"), real = await import("../src/voices.ts"), { hear, isAwake, readSound, voicePid, wake } = await import("../src/voice.ts"), { change, settings } = await import("../src/settings.ts"), { speak } = await import("../src/speak.ts"), { speakerFiles } = await import("../src/speaker.ts");
const until = async (ok: () => boolean) => { for (let n = 0; n < 100 && !ok(); n++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok()); };

test("what you say goes at the cursor, with the spaces it needs", () => {
  const put = (text: string, at: number, end = at) => text.slice(0, at) + spoken(text, at, end, "new words") + text.slice(end);
  assert.equal(put("", 0), "new words");
  assert.equal(put("Fix it", 6), "Fix it new words");
  assert.equal(put("Fix it ", 7), "Fix it new words");
  assert.equal(put("Fix it\n", 7), "Fix it\nnew words");
  assert.equal(put("Fix it", 3), "Fix new words it");
  assert.equal(put("Fix.", 3), "Fix new words.");
  assert.equal(put("Fix old now", 4, 7), "Fix new words now");
});

test("a recording: whole numbers only, and not too long", async () => {
  const read = (...parts: Buffer[]) => readSound(Readable.from(parts) as IncomingMessage);
  assert.deepEqual([...new Int16Array(await read(Buffer.from([1]), Buffer.from([0, 255, 255])))], [1, -1]); // a number can be split over two chunks
  await assert.rejects(read(), { status: 400 });
  await assert.rejects(read(Buffer.alloc(3)), { status: 400 });
  await assert.rejects(read(Buffer.alloc((real.MAX_SPEECH + 6) * real.RATE * 2)), { status: 413 });
});

test("the setting takes only a model that exists", () => {
  assert.equal(settings().voice, "v3");
  assert.equal(change("voice", "other"), null);
  assert.equal(change("voice", "small")?.voice, "small");
});

test("Vietnamese: silence has no words, the words of the model come back, and it leaves by itself", { skip: !(real.voiceFiles("vi") && speakerFiles()) && "two models are not installed: node scripts/voice.ts vi speak" }, async () => {
  assert.equal(await hear("vi", new Int16Array(real.RATE).buffer), "");
  const said = (await speak({ text: "Hôm nay trời rất đẹp.", lang: "vi" }))!, samples = new Int16Array(said.samples), step = said.rate / real.RATE;
  assert.match(await hear("vi", Int16Array.from({ length: Math.floor(samples.length / step) }, (_, i) => samples[Math.floor(i * step)]).buffer), /hôm nay trời rất đẹp/i);
  const last = voicePid()!; // the helpers of the other cores must not keep the process
  await until(() => !isAwake("vi"));
  await until(() => { try { process.kill(last, 0); return false; } catch { return true; } });
});

test("without the model it says what to run", { skip: real.voiceFiles("small") !== null && "the model is installed" }, () => assert.throws(() => wake("small"), /node scripts\/voice\.ts/));

test("the model: silence has no words, a crash is told, the next one works, and it leaves by itself", { skip: !real.voiceFiles("small") && "the model is not installed: node scripts/voice.ts small" }, async () => {
  const silence = () => new Int16Array(real.RATE).buffer;
  assert.equal(await hear("small", silence()), "");
  const wav = readFileSync(join(VOICE_DIR, real.VOICES.small.name, "test_wavs/0.wav")), from = wav.indexOf("data") + 8; // comes with the model
  assert.match(await hear("small", new Uint8Array(wav.subarray(from, wav.length - ((wav.length - from) % 2))).buffer), /very like the old portrait/i);
  const pid = voicePid()!, long = hear("small", new Int16Array(real.RATE * 60).buffer);
  process.kill(pid, "SIGKILL");
  await assert.rejects(long, { status: 502 });
  assert.deepEqual(await Promise.all([hear("small", silence()), hear("small", silence())]), ["", ""]);
  assert.notEqual(voicePid(), pid);
  const last = voicePid()!;
  await until(() => !isAwake("small"));
  await until(() => { try { process.kill(last, 0); return false; } catch { return true; } });
});
