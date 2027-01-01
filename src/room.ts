import { mkdirSync } from "node:fs";
import { query, type ModelInfo, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { codexUsage } from "./codex.ts";
import { claudeEnv, dirOf, isCodex, nameOf, profileIds, sessionEnv, type Profile } from "./profile.ts";
import { DIR } from "./state.ts";

/*
 * What each account has left, also for a profile with no open session. Claude Code answers this without a message, so it uses no tokens.
 * It is asked only when you look at it.
 */
export type Window = { name: string; /** In percent. 100: nothing goes any more, or only for money. */ used: number; resets: string | null; /** Only for this model. */ model?: string };
export type Model = Pick<ModelInfo, "value" | "resolvedModel" | "displayName">;
export type Room = { /** False: an API key, or an account that does not say it. */ known: boolean; windows: Window[]; /** It can go on for money after a limit. */ extra: boolean; models: Model[] };
export const NOTHING: Room = { known: false, windows: [], extra: false, models: [] };
type Part = { utilization?: number | null; resets_at?: string | null; display_name?: string } | null | undefined;

/** The type of the SDK can change, so nothing in it is sure. */
export function toRoom(usage: any, models: ModelInfo[]): Room {
  const limits = usage?.rate_limits ?? {}, one = (name: string, p: Part, model?: string): Window[] => (typeof p?.utilization === "number" ? [{ name, used: p.utilization, resets: p.resets_at ?? null, ...(model ? { model } : {}) }] : []);
  const scoped: Window[] = (Array.isArray(limits.model_scoped) ? limits.model_scoped : []).flatMap((p: Part) => (p?.display_name ? one(`Weekly ${p.display_name}`, p, p.display_name) : []));
  const old = [["Opus", limits.seven_day_opus], ["Sonnet", limits.seven_day_sonnet]].flatMap(([name, p]) => (scoped.some((w) => w.model!.includes(name)) ? [] : one(`Weekly ${name}`, p, name)));
  const windows = [...one("5-hour", limits.five_hour), ...one("Weekly", limits.seven_day), ...scoped, ...old];
  return { known: windows.some((w) => !w.model), windows, extra: limits.extra_usage?.is_enabled === true, models: models.map(({ value, resolvedModel, displayName }) => ({ value, resolvedModel, displayName })) };
}

const KEEP = 5 * 60_000, SLOW = 15_000;
const kept = new Map<Profile, { at: number; room: Promise<Room> }>();
export function roomOf(p: Profile, fresh = false): Promise<Room> {
  const key = JSON.stringify([p, dirOf(p), isCodex(p)]), was = kept.get(key);
  if (was && !fresh && Date.now() - was.at < KEEP) return was.room;
  const one = { at: Date.now(), room: ask(p) };
  kept.set(key, one);
  one.room.then((r) => { if (!r.known) one.at -= KEEP - 30_000; }, () => kept.delete(key)); // a short trouble must not last 5 minutes
  return one.room;
}
async function ask(p: Profile): Promise<Room> {
  mkdirSync(DIR, { recursive: true, mode: 0o700 }); // it starts there, so it is not in the list of sessions (yours.ts)
  if (isCodex(p)) return toRoom(await codexUsage(DIR, claudeEnv(p)), []);
  let finish = () => {};
  const idle = new Promise<void>((r) => { finish = r; });
  const q = query({ prompt: (async function* (): AsyncGenerator<SDKUserMessage> { await idle; })(), options: { cwd: DIR, env: sessionEnv(p), persistSession: false, settingSources: ["user"], strictMcpConfig: true } });
  const late = setTimeout(() => q.close(), SLOW);
  try {
    const { models } = await q.initializationResult();
    return toRoom(await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }).catch(() => null), models);
  } finally { clearTimeout(late); finish(); q.close(); }
}
/** For Settings, Usage. */
export const rooms = (fresh: boolean): Promise<{ profile: Profile; name: string; room: Room }[]> => Promise.all(profileIds().map(async (profile) => ({ profile, name: nameOf(profile), room: await roomOf(profile, fresh).catch(() => NOTHING) })));
