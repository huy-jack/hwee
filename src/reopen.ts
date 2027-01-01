import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { isWaiting, room } from "./contain.ts";
import { live, type LiveSession } from "./live.ts";
import type { Mode } from "./modes.ts";
import type { Profile } from "./profile.ts";
import { readState, writeState } from "./state.ts";

/** What it takes to open a session again after a restart. */
export type Open = { id: string; profile: Profile; mode: Mode; model: string; effort: EffortLevel | ""; /** Claude was in the middle of something. */ busy: boolean; /** Messages Claude had not read yet. */ unsent: string[] };
type Saved = { starts: number[]; sessions: Open[] };
// One list for each port: a second copy of this app must never open the sessions of the first one.
const FILE = `open-${process.env.DASHBOARD_PORT ?? 5197}.json`;
const LOOP_MS = 120_000;

/** Three starts in two minutes, with no normal stop between them, mean that something here crashes the app, so then nothing opens by itself. */
export const isLoop = (starts: number[], now: number) => starts.filter((t) => now - t < LOOP_MS).length >= 3;

let waiting: Open[] = [], starts: number[] = [], last = "", stopped = false;
/** How many sessions do not open yet, because almost no memory is free. */
export const waits = () => (isWaiting() ? waiting.length : 0);
/** A normal stop is not a crash, so it clears the count. It is the last one: after it the sessions close, and they must open again at the next start. */
export function saveOpen(stopping = false): void {
  if (stopped) return;
  if (stopping) { starts = []; stopped = true; }
  const sessions = [...waiting.filter((o) => !live.has(o.id)), ...[...live.values()].map((s) => s.saved())], now = JSON.stringify({ starts, sessions });
  if (now === last) return;
  writeState(FILE, { starts, sessions } satisfies Saved);
  last = now;
}
/** One after the other, so that twenty sessions do not start in the same second. Nothing is sent to Claude. With `on` false they stay closed, and are not kept for the next start. `before` runs once the list is loaded: it can take sessions out that went on in another profile, or that came from a move that did not work. The list stays on the disk all the time, also when this service stops in the middle. */
export async function reopenAll(open: (o: Open) => Promise<LiveSession>, on = true, before?: (skip: (id: string) => void) => Promise<void>): Promise<void> {
  const saved = readState<Saved>(FILE, { starts: [], sessions: [] });
  starts = [...saved.starts, Date.now()].slice(-3);
  if (isLoop(starts, Date.now())) console.error(`Started 3 times in 2 minutes. ${saved.sessions.length} sessions stay closed; continue them from the list.`);
  else if (on) waiting = saved.sessions;
  saveOpen();
  setInterval(() => saveOpen(), 1_000);
  await before?.((id) => { waiting = waiting.filter((o) => o.id !== id); saveOpen(); }).catch((e) => console.error(`The moves were not looked at: ${(e as Error).message}`));
  const tries = new Map<string, number>();
  while (waiting.length) {
    const [o] = waiting, tried = tries.get(o.id) ?? 0;
    let again = false;
    if (tried) await new Promise((r) => setTimeout(r, 2_000));
    await room();
    try { if (!live.has(o.id)) await (await open(o)).ready(); } catch (e) {
      // Refused: its old process may still be closing. The others go first, then it gets 3 more tries.
      again = (e as { status?: number }).status === 409 && tried < 3;
      if (!again) console.error(`Session ${o.id.slice(0, 8)} was not opened again: ${(e as Error).message}`);
    }
    tries.set(o.id, tried + 1);
    waiting = [...waiting.slice(1), ...(again ? [o] : [])];
  }
}
