import { existsSync } from "node:fs";
import { makeBrief } from "./brief.ts";
import type { Leaves } from "./link.ts";
import { HttpError, standingFolder } from "./http.ts";
import { dirOf, isCodex, maySend, nameOf, profileIds, wrongFolder, type Profile } from "./profile.ts";
import { checkProfile, type LoginCheck } from "./profiles.ts";
import { heldBy } from "./moved.ts";
import { linkOf, sameProjects } from "./project.ts";
import { NOTHING, roomOf, type Model, type Room, type Window } from "./room.ts";
import { describe } from "./sessions.ts";
import { findTranscript, readTail } from "./transcript.ts";

/** Where a session can go on. The session service checks the same again at the move: this is to show it before. */
export type Block = "" | "off" | "folder" | "link" | "login" | "limit";
export type Target = {
  profile: Profile; name: string;
  /** Empty: it can take the work. */ block: Block; why: string; /** The folder in the other profile that a link leads to. */ link?: string;
  /** You can go there, but look first. */ warn: string; /** It costs money, so it is never chosen by itself. */ paid: boolean;
  windows: Window[]; known: boolean;
  /** The model of the session, as this account names it. Empty: it does not have it, so you choose one. */ model: string; models: Model[];
};
export type Targets = { title: string; cwd: string; /** Null: not known. */ tokens: { whole: number | null; brief: number }; targets: Target[]; /** Not there when it is closed. */ open?: Leaves };
type Look = { room: (p: Profile) => Promise<Room>; login: (p: Profile) => Promise<LoginCheck> };

const NONE = { why: "", warn: "", paid: false, windows: [], known: false, model: "", models: [] };
const time = (at: string | null) => (at ? `, until ${new Date(at).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "");
const lower = (w: Window) => w.name.toLowerCase();

async function one(id: string, from: Profile, to: Profile, cwd: string, path: string, wanted: string, look: Look): Promise<Target> {
  const base = { profile: to, name: nameOf(to), ...NONE }, no = (block: Block, why: string, more: Partial<Target> = {}): Target => ({ ...base, block, why, ...more });
  if (!maySend(from, to)) return no("off", "Not turned on");
  const first = heldBy(id, to);
  if (first) return no("off", `Not turned on for ${nameOf(first)}, where this conversation came from.`);
  const wrong = wrongFolder(to, cwd);
  if (wrong) return no("folder", wrong);
  if (!existsSync(dirOf(to))) return no("login", "Not logged in yet.");
  if (sameProjects(from, to)) return no("folder", "Both profiles share one folder of conversations, by a link.");
  const link = linkOf(to, cwd, path);
  if (link) return no("link", `It saves the sessions of this project in another profile, by a link.`, { link });
  const [login, room] = await Promise.all([look.login(to), look.room(to).catch(() => NOTHING)]);
  if (!login.ok) return no("login", login.text);
  const { windows, known, models, extra } = room, all = windows.filter((w) => !w.model), out = all.find((w) => w.used >= 100), most = all.toSorted((a, b) => b.used - a.used)[0];
  if (out && !extra) return no("limit", `The ${lower(out)} limit is used up${time(out.resets)}.`, { windows, known });
  const found = models.find((m) => m.value === wanted) ?? models.find((m) => m.value !== "default" && m.resolvedModel === wanted), spent = found && windows.find((w) => w.model && w.used >= 100 && `${found.displayName} ${found.resolvedModel ?? ""}`.toLowerCase().includes(w.model.toLowerCase()));
  const warn = [
    out ? `The ${lower(out)} limit is used up. This uses paid extra usage.` : most && most.used >= 90 ? `${Math.round(most.used)}% of the ${lower(most)} limit is used.` : !known ? "Its usage is not known, so Hwee cannot say if it answers." : "",
    spent && !extra ? `Its limit for ${spent.model} is used up${time(spent.resets)}. Choose another model.` : "",
  ].filter(Boolean).join(" ");
  return { ...base, block: "", warn, paid: Boolean(out), windows, known, models, model: found && (!spent || extra) ? found.value : "" };
}

/** For several sessions at once: each account is asked one time. */
export function onceFor(): Look {
  const logins = new Map<Profile, Promise<LoginCheck>>();
  return { room: roomOf, login: (p) => { let is = logins.get(p); if (!is) logins.set(p, (is = checkProfile(p))); return is; } };
}
/** `model`: what you chose for the open session. Else the one of its last answer counts. */
export async function targetsOf(profile: Profile, id: string, { model }: { model?: string }, look: Look = { room: roomOf, login: checkProfile }): Promise<Targets> {
  const path = await findTranscript(profile, id);
  if (!path) throw new HttpError(409, "This session has saved nothing yet. Try again in a few seconds.");
  const [{ title, cwd }, { lines }, brief] = await Promise.all([describe(path), readTail(path), makeBrief(profile, id, path)]);
  const last = lines.findLast((l) => l?.type === "assistant" && !l.isSidechain && l.message?.usage && l.message.model !== "<synthetic>")?.message, u = last?.usage;
  const whole = u ? ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].reduce((n, k) => n + (Number(u[k]) || 0), 0) : null, here = standingFolder(cwd);
  const targets = await Promise.all(profileIds().filter((p) => p !== profile && !isCodex(p)).map((p) => one(id, profile, p, here, path, model || last?.model || "default", look)));
  return { title: title || id.slice(0, 8), cwd: here, tokens: { whole, brief: Math.ceil(brief.length / 4) }, targets };
}
