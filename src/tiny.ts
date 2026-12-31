import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { RATE } from "./voices.ts";

/** What the library offers, of its C interface (include/tinyasr.h there). A pointer is a number. */
type Tiny = {
  memory: WebAssembly.Memory; tinyasr_alloc(size: number): number; tinyasr_dealloc(at: number, size: number): void;
  tinyasr_load(model: number, size: number, silence: number, silenceSize: number, why: number, whySize: number): number;
  tinyasr_file_new(models: number, lang: number, beam: number, why: number, whySize: number): number;
  tinyasr_file_push(file: number, sound: number, count: number): void; tinyasr_file_finish(file: number): void; tinyasr_file_next(file: number): number; tinyasr_file_free(file: number): void;
};
const WHY = 512, /** 0: the width that the library chose, 4. */ BEAM = 0;
/** Without some silence at the start it can lose the first words (their issue 107), and you can speak before the microphone is on. */
const QUIET = RATE / 2;

/** TinyASR of Telegram, for one language. It is WebAssembly, so it needs no native library and is the same on Linux and a Mac. */
export function tiny([library, model, silence]: string[], lang: string): (sound: Int16Array) => string {
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(library)), { env: { now: () => performance.now() / 1000 } }), x = exports as unknown as Tiny;
  // The memory can grow with each call, and then an older view of it is empty: always a new one.
  const put = (bytes: Uint8Array): [number, number] => { const at = x.tinyasr_alloc(bytes.length); new Uint8Array(x.memory.buffer).set(bytes, at); return [at, bytes.length]; };
  const text = (at: number) => { const all = new Uint8Array(x.memory.buffer); return new TextDecoder().decode(all.subarray(at, all.indexOf(0, at))); };
  const why = x.tinyasr_alloc(WHY), parts = [model, silence].map((f) => put(gunzipSync(readFileSync(f)))), models = x.tinyasr_load(...parts[0], ...parts[1], why, WHY);
  if (!models) throw new Error(text(why));
  for (const p of parts) x.tinyasr_dealloc(...p); // the library has its own copy
  const [code] = put(new TextEncoder().encode(`${lang}\0`));
  return (sound) => {
    const file = x.tinyasr_file_new(models, code, BEAM, why, WHY), words: string[] = [];
    if (!file) throw new Error(text(why));
    const samples = new Float32Array(sound.length + 2 * QUIET);
    for (let i = 0; i < sound.length; i++) samples[QUIET + i] = sound[i] / 32_768;
    const at = put(new Uint8Array(samples.buffer));
    x.tinyasr_file_push(file, at[0], samples.length); x.tinyasr_dealloc(...at); x.tinyasr_file_finish(file);
    for (let some; (some = x.tinyasr_file_next(file)); ) for (const w of JSON.parse(text(some)) as { text: string }[]) words.push(w.text);
    x.tinyasr_file_free(file);
    return words.join(" ");
  };
}
