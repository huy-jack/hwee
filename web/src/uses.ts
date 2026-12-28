import type { User } from "./types.ts";

/* The sessions in the Server panel. Each new measurement goes into the rows that are there, so none moves away under your pointer. */
export type Row = { user: User; /** You want to close it. Set for the long idle ones when the panel opens, and never later: "Close selected" asks nothing. */ tick: boolean; /** "ended": it left, and not from here. */ step?: "closing" | "closed" | "ended"; /** Why it is still open. */ note?: string };
export const HOURS = 4;
/** Hwee runs it, so Hwee can close it. A terminal is closed one at a time, and never with others: you may have typed something there. */
export const isOurs = (u: User) => u.session?.control === "full" || u.session?.control === "background";
export const isIdle = (u: User) => isOurs(u) && u.session!.status === "idle" && (u.idle ?? 0) >= HOURS * 3600;
export const canTick = ({ user, step }: Row) => !step && isOurs(user) && user.session!.status === "idle";
export function merge(rows: Row[], users: User[]): Row[] {
  const now = new Map(users.map((u) => [u.pid, u])), known = new Set(rows.map((r) => r.user.pid));
  return [...rows.flatMap((r): Row[] => {
    if (r.step === "closing" || r.step === "closed") return [r]; // its process can need some seconds to end, and then has no name any more
    const user = now.get(r.user.pid);
    if (!user) return r.user.session ? [{ ...r, tick: false, step: "ended" }] : [];
    const next = { ...r, user, step: undefined };
    return [{ ...next, tick: r.tick && canTick(next) }];
  }), ...users.filter((u) => !known.has(u.pid)).map((user) => ({ user, tick: !rows.length && isIdle(user) }))];
}
export const change = (rows: Row[], pid: number, part: Partial<Row>): Row[] => rows.map((r) => (r.user.pid === pid ? { ...r, ...part } : r));
