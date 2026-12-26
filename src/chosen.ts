import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { EFFORTS } from "./modes.ts";
import { readState, writeState } from "./state.ts";

/*
 * The model and the effort that you chose for a session, kept after it closes. When it opens again, Claude Code goes back to
 * the model of its last answer by itself, but not to the effort, and not to a choice that no answer has used yet.
 */
export type Chosen = { model?: string; /** Empty: the usual one of the model, after "/effort auto". */ effort?: EffortLevel | "" };
// One list for each port: two copies of this app would write over each other.
const FILE = `chosen-${process.env.DASHBOARD_PORT ?? 5197}.json`, KEEP_MS = 60 * 86_400_000;
let known: Record<string, Chosen & { at: number }> | null = null;
const all = () => (known ??= readState<{ of: Record<string, Chosen & { at: number }> }>(FILE, { of: {} }).of);
/** The level in a typed "/effort", or null when that is not what it is. */
export function typedEffort(text: string): EffortLevel | "" | null {
  const word = /^\/effort\s+(\w+)\s*$/.exec(text)?.[1];
  return word === "auto" ? "" : (EFFORTS.find((e) => e === word) ?? null);
}
/** Ready for a new process: what you did not choose is left out, and "default" too, because that is no model. */
export function chosenFor(id: string): { model?: string; effort?: EffortLevel } {
  const c = Object.hasOwn(all(), id) ? all()[id] : undefined, effort = EFFORTS.find((e) => e === c?.effort);
  return { ...(typeof c?.model === "string" && c.model !== "default" ? { model: c.model } : {}), ...(effort ? { effort } : {}) };
}
/** Adds to what is known, so a new effort keeps the model. */
export function rememberChosen(id: string, { model, effort }: Chosen, now = Date.now()): void {
  if (!model && effort === undefined) return;
  const before = Object.hasOwn(all(), id) ? all()[id] : {};
  known = Object.fromEntries(Object.entries({ ...all(), [id]: { ...before, ...(model ? { model } : {}), ...(effort === undefined ? {} : { effort }), at: now } }).filter(([, c]) => now - c.at < KEEP_MS));
  try { writeState(FILE, { of: known }); } catch (e) { console.error(`The model of a session was not noted: ${(e as Error).message}`); } // a full disk must not stop the session
}
