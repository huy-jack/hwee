import { fork, type ChildProcess } from "node:child_process";
import { join } from "./path.ts";
import { HttpError } from "./http.ts";
import { EXT } from "./paths.ts";
import { SHERPA_ARGS } from "./sherpa.ts";

/** A model that listens or speaks. It stays in memory while you use it, in its own process, and leaves after some minutes without use. */

export type ToModel<In> = { id: number; data: In };
export type FromModel<Out> = { id: number; data: Out };
type Kind<Key> = { /** The file of its process, without the ending. */ worker: string; isHere: (key: Key) => boolean; /** What to say when it is not. */ missing: string; stopped: string; busy: string };

const IDLE_MS = Number(process.env.DASHBOARD_VOICE_IDLE_MS ?? 10 * 60_000), SLOW_MS = 60_000, MAX_WAITS = 4;

/** One model of a kind runs at a time: another key takes the place of the one before. */
export function keepModel<Key extends string, In, Out>({ worker, isHere, missing, stopped, busy }: Kind<Key>) {
  type Waits = { done: (data: Out) => void; fail: (e: Error) => void };
  type Running = { key: Key; child: ChildProcess; waits: Map<number, Waits>; idle?: NodeJS.Timeout };
  let running: Running | null = null, last = 0;

  function start(key: Key): Running {
    if (running?.key === key) return running;
    if (!isHere(key)) throw new HttpError(409, missing);
    if (running) leave(running);
    const env = Object.fromEntries(["PATH", "HOME", "LANG", "DASHBOARD_VOICE_DIR", "SystemRoot", "USERPROFILE", "TEMP"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
    const child = fork(join(import.meta.dirname, `${worker}${EXT}`), [key], { env, execArgv: SHERPA_ARGS, serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"] });
    const r: Running = running = { key, child, waits: new Map() };
    const end = () => {
      clearTimeout(r.idle);
      if (running === r) running = null;
      for (const w of r.waits.values()) w.fail(new HttpError(502, stopped));
      r.waits.clear();
    };
    child.on("error", end); child.on("exit", end);
    child.on("message", ({ id, data }: FromModel<Out>) => { r.waits.get(id)?.done(data); r.waits.delete(id); if (running === r) rest(r); else leave(r); });
    return r;
  }
  /** Without use for some time, the memory is free again. */
  function rest(r: Running): void {
    clearTimeout(r.idle);
    r.idle = setTimeout(() => { if (running === r) running = null; leave(r); }, IDLE_MS);
    r.idle.unref();
  }
  /** What it still works on is finished first. */
  function leave(r: Running): void { clearTimeout(r.idle); if (!r.waits.size && r.child.connected) r.child.disconnect(); }

  return {
    isAwake: (key: Key) => running?.key === key,
    /** The process of the model, for the tests. */
    pid: () => running?.child.pid,
    /** Loads the model, when it is not there yet. It does not wait for it. */
    wake(key: Key): void { rest(start(key)); },
    async ask(key: Key, data: In): Promise<Out> {
      const r = start(key), id = ++last;
      if (r.waits.size >= MAX_WAITS) throw new HttpError(429, busy);
      clearTimeout(r.idle);
      const slow = setTimeout(() => r.child.kill("SIGKILL"), SLOW_MS);
      try {
        return await new Promise<Out>((done, fail) => {
          r.waits.set(id, { done, fail });
          r.child.send({ id, data } satisfies ToModel<In>, (e) => { if (e && r.waits.delete(id)) fail(new HttpError(502, stopped)); });
        });
      } finally { clearTimeout(slow); }
    },
  };
}
