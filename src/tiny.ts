import { once } from "node:events";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "./path.ts";
import { Worker } from "node:worker_threads";
import { gunzipSync } from "node:zlib";
import { EXT } from "./paths.ts";
import { CONTEXT, DONE, LOOKS, NEXT, STEP, TASK, TASKS, work, type Help } from "./tiny-helper.ts";
import { RATE } from "./voices.ts";

/** What the library offers, of its C interface (include/tinyasr.h there). A pointer is a number. */
type Tiny = {
  __tls_size: WebAssembly.Global; tinyasr_web_task(task: number, context: number, n: number): void; tinyasr_web_parallel_for(): number;
  tinyasr_set_parallel_for(models: number, how: number, data: number, cores: number): void;
  tinyasr_alloc(size: number): number; tinyasr_dealloc(at: number, size: number): void;
  tinyasr_load(model: number, size: number, silence: number, silenceSize: number, why: number, whySize: number): number;
  tinyasr_file_new(models: number, lang: number, beam: number, why: number, whySize: number): number;
  tinyasr_file_push(file: number, sound: number, count: number): void; tinyasr_file_finish(file: number): void; tinyasr_file_next(file: number): number; tinyasr_file_free(file: number): void;
};
const WHY = 512, /** 0: the width that the library chose, 4. */ BEAM = 0;
/** Without some silence at the start it can lose the first words (their issue 107), and you can speak before the microphone is on. */
const QUIET = RATE / 2;
/** With 6 cores it was not faster than with 4 (measured here). The page of TinyASR takes at most 4 too. */
const CORES = Math.min(4, availableParallelism()), STACK = 1 << 20;

/** The library on more than one core. It gives each step of its work to all of them, and goes on when all are done. */
async function onCores(file: string): Promise<{ x: Tiny; memory: WebAssembly.Memory }> {
  // The library was built for these limits: 64 MB at the start, at most 1 GB.
  const library = new WebAssembly.Module(readFileSync(file)), memory = new WebAssembly.Memory({ initial: 1024, maximum: 16_384, shared: true }), shared = new Int32Array(new SharedArrayBuffer(64));
  const step = (tasks: number, task: number, context: number) => {
    shared[TASKS] = tasks; shared[TASK] = task; shared[CONTEXT] = context;
    Atomics.store(shared, NEXT, 0); Atomics.store(shared, DONE, 0);
    Atomics.add(shared, STEP, 1); Atomics.notify(shared, STEP);
    work(shared, x.tinyasr_web_task);
    for (let n = 0, done; (done = Atomics.load(shared, DONE)) < CORES - 1; n++) if (n > LOOKS) Atomics.wait(shared, DONE, done, 1);
  };
  const x = new WebAssembly.Instance(library, { env: { memory, now: () => performance.now() / 1000, parallel_for: step } }).exports as unknown as Tiny;
  await Promise.all(Array.from({ length: CORES - 1 }, () => once(new Worker(join(import.meta.dirname, `tiny-helper${EXT}`), {
    workerData: { library, memory, shared, stack: x.tinyasr_alloc(STACK) + STACK, own: x.tinyasr_alloc(x.__tls_size.value) } satisfies Help,
  }), "message"))); // it throws when one cannot start
  return { x, memory };
}

/** TinyASR of Telegram, for one language. It is WebAssembly, so it needs no native library and is the same on Linux and a Mac. */
export async function tiny([library, model, silence]: string[], lang: string): Promise<(sound: Int16Array) => string> {
  const { x, memory } = await onCores(library);
  // The memory can grow with each call, and then an older view of it is empty: always a new one.
  const put = (bytes: Uint8Array): [number, number] => { const at = x.tinyasr_alloc(bytes.length); new Uint8Array(memory.buffer).set(bytes, at); return [at, bytes.length]; };
  // A copy: Node does not read text from memory that is shared.
  const text = (at: number) => { const all = new Uint8Array(memory.buffer); return new TextDecoder().decode(all.slice(at, all.indexOf(0, at))); };
  const why = x.tinyasr_alloc(WHY), parts = [model, silence].map((f) => put(gunzipSync(readFileSync(f)))), models = x.tinyasr_load(...parts[0], ...parts[1], why, WHY);
  if (!models) throw new Error(text(why));
  for (const p of parts) x.tinyasr_dealloc(...p); // the library has its own copy
  if (CORES > 1) x.tinyasr_set_parallel_for(models, x.tinyasr_web_parallel_for(), 0, CORES);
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
