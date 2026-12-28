import type { Stop } from "./stop.ts";

/** Why a session cannot go on, in words: for the page and for a notification. The sessions do not load this file, so new words restart none. */
const NAMES = { fiveHour: "5-hour limit", week: "weekly limit", limit: "limit" };
const nameOf = (s: Stop) => (s.why === "model" ? `limit of ${s.model ?? "this model"}` : NAMES[s.why as keyof typeof NAMES]);
/** "14:00", and with the day when it is not today. */
export function when(at: number, now = Date.now()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString(), far = at - now > 6 * 86_400_000;
  return new Date(at).toLocaleString([], { ...(today ? {} : far ? { day: "numeric", month: "short" } : { weekday: "short" }), hour: "numeric", minute: "2-digit" });
}
/** The limit was the only reason, and it is over. */
export const isReset = (s: Stop, now = Date.now()) => s.resets !== null && s.resets <= now;
export function stopSays(s: Stop, now = Date.now()): { title: string; text: string } {
  if (s.why === "plan") return { title: "The plan or seat was refused", text: s.text };
  if (s.why === "login") return { title: "The login has ended", text: s.text };
  if (isReset(s, now) && !s.waits) return { title: "The limit has reset", text: "Send a message to go on." };
  const title = s.why === "limit" ? "Stopped by a limit" : `The ${nameOf(s)} is used up`;
  if (s.resets === null) return { title, text: "The reset time is not known." };
  return { title, text: s.waits ? `Claude Code tries again by itself at ${when(s.resets, now)}.` : `It resets at ${when(s.resets, now)}.` };
}
/** For a row of the list. */
export function stopLine(s: Stop, now = Date.now()): string {
  if (s.why === "plan") return "Stopped: the plan or seat was refused";
  if (s.why === "login") return "Stopped: the login has ended";
  if (isReset(s, now) && !s.waits) return "The limit has reset";
  return `${s.waits ? "Waits" : "Stopped"}: ${nameOf(s)}${s.resets === null ? "" : `, resets ${when(s.resets, now)}`}`;
}
/** On a phone, where a row has only its name. */
export function stopSign(s: Stop, now = Date.now()): string {
  if (s.why === "plan") return "Refused";
  if (s.why === "login") return "Login ended";
  return isReset(s, now) && !s.waits ? "Limit has reset" : s.resets === null ? "Limit" : `Limit until ${when(s.resets, now)}`;
}
