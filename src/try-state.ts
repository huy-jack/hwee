import { writeState } from "./state.ts";

/** For what must go on with a full disk: the caller keeps it in memory, and the next time that works saves it too. In a file of its own: a change in state.ts restarts the open sessions. */
export function tryState(name: string, value: object): void {
  try { writeState(name, value); } catch (e) { console.error(`${name} is not saved: ${(e as Error).message}`); }
}
