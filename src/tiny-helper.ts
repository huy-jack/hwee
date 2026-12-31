import { parentPort, workerData } from "node:worker_threads";

/** What the first core and its helpers share: the number of the step, how many tasks it has, the next task, how many helpers are done, and two numbers for the library. */
export const STEP = 0, TASKS = 1, NEXT = 2, DONE = 3, TASK = 4, CONTEXT = 5;
/** So often it looks before it sleeps: the next step mostly comes within microseconds. */
export const LOOKS = 2000;
export type Help = { library: WebAssembly.Module; memory: WebAssembly.Memory; shared: Int32Array; stack: number; own: number };
/** Takes the tasks of a step one by one, together with the other cores, until none is left. */
export function work(shared: Int32Array, run: (task: number, context: number, n: number) => void): void {
  const tasks = shared[TASKS], task = shared[TASK], context = shared[CONTEXT];
  for (let n; (n = Atomics.add(shared, NEXT, 1)) < tasks; ) run(task, context, n);
}

/* One more core for `tiny.ts`, as the page of TinyASR does it: the same library on the same memory, with a stack of its own. Between two recordings it sleeps. */
if (parentPort && workerData?.library) {
  const { library, memory, shared, stack, own } = workerData as Help;
  const { exports } = new WebAssembly.Instance(library, { env: { memory, now: () => performance.now() / 1000, parallel_for: () => { throw new Error("A step inside of a step."); } } });
  const x = exports as unknown as { __stack_pointer: WebAssembly.Global; __wasm_init_tls(at: number): void; tinyasr_web_task(task: number, context: number, n: number): void };
  x.__stack_pointer.value = stack; x.__wasm_init_tls(own);
  parentPort.postMessage("up");
  // The first core waits for every helper, so without this one it would wait for ever: end the process, and the page says that the model stopped.
  try {
    for (let seen = 0; ; ) {
      for (let n = 0; Atomics.load(shared, STEP) === seen; n++) if (n > LOOKS) Atomics.wait(shared, STEP, seen);
      seen = Atomics.load(shared, STEP);
      work(shared, x.tinyasr_web_task);
      Atomics.add(shared, DONE, 1); Atomics.notify(shared, DONE);
    }
  } catch (e) { console.error(e); process.kill(process.pid, "SIGKILL"); }
}
