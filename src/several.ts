import type { Move } from "./moved.ts";
import { nameOf, type Profile } from "./profile.ts";
import { HttpError } from "./http.ts";

/*
 * Several sessions go on in another profile, one after the other: a limit stops all sessions of an account at once. The next one starts after
 * the first answer of the one before. So when the other account refuses too, only one session has tried it.
 * This is only in memory. After a restart the one that is on its way still ends well, and the ones that waited stay where they are.
 */
export type Row = { id: string; title: string; state: "waits" | "starts" | "done" | "failed" | "skipped"; /** Why it did not go. */ why: string; /** The new session. */ to?: string };
export type Several = { to: Profile; kind: Move["kind"]; rows: Row[]; /** Not at its end yet. */ on: boolean; stop: boolean };
/** `go` starts one and gives the new id. `look` reads how that one is now, by its new id. */
export type Hands = { go(id: string): Promise<string>; look(id: string): Move | undefined; /** In ms, for a test. */ every?: number };

const groups = new Map<Profile, Several>();
export const severalOf = (from: Profile): Several | null => groups.get(from) ?? null;
/** The one that is on its way goes on: it can be cancelled in its own page. */
export function stopSeveral(from: Profile): void { const g = groups.get(from); if (g) g.stop = true; }

export function startSeveral({ profile, to, kind, rows }: { profile: Profile; to: Profile; kind: Move["kind"]; rows: Pick<Row, "id" | "title">[] }, hands: Hands): Several {
  if (groups.get(profile)?.on) throw new HttpError(409, "Other sessions of this profile are on their way already. Wait until they are there.");
  const group: Several = { to, kind, rows: rows.map(({ id, title }) => ({ id, title, state: "waits", why: "" })), on: true, stop: false };
  groups.set(profile, group);
  void run(group, hands);
  return group;
}
async function run(g: Several, { go, look, every = 500 }: Hands): Promise<void> {
  let refused = "";
  for (const row of g.rows) {
    if (g.stop || refused) { row.state = "skipped"; row.why = refused || "You stopped it before this one."; continue; }
    row.state = "starts";
    try {
      const id = await go(row.id);
      let note = look(id);
      while (note?.state === "starting") { await new Promise((r) => setTimeout(r, every)); note = look(id); }
      if (note?.state === "done") { row.state = "done"; row.to = id; continue; }
      row.state = "failed"; row.why = note?.cancelled ? "You cancelled it." : note?.why ?? "";
      // The account itself says no, so it would say the same to the others. A model can be another one there.
      if (note?.stop && note.stop.why !== "model") refused = `Not tried, because ${nameOf(g.to)} refused the one before.`;
    } catch (e) { row.state = "failed"; row.why = (e as Error).message; }
  }
  g.on = false;
}
