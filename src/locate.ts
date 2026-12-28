import { existsSync, statSync } from "node:fs";
import { HttpError, parseFolder } from "./http.ts";
import { live } from "./live.ts";
import type { Profile } from "./profile.ts";
import { describe, listRunning, runningToSession, savedOf, type Session } from "./sessions.ts";
import { findTranscript } from "./transcript.ts";

/** The folder of a session. A worktree can be removed later; then Claude Code goes on in the main checkout, and so does this. */
export const folderOf = (cwd: string) => parseFolder(existsSync(cwd) ? cwd : cwd.replace(/\/\.claude\/worktrees\/.*$/, ""));

/** Fresh look at who holds a session. Every write goes through this, never through a cached list. */
export async function locate(profile: Profile, id: string, maxAge = 0): Promise<{ session: Session; jobId?: string; path: string | null }> {
  const owned = live.get(id);
  if (owned) return { session: owned.summary(), path: null };
  const running = (await listRunning(profile, maxAge)).find((s) => s.sessionId === id);
  const path = await findTranscript(profile, id);
  if (running) return { session: runningToSession(profile, running, await savedOf(profile, id)), jobId: running.id, path };
  if (!path) throw new HttpError(404, "Session not found.");
  const { name, made, ...saved } = await describe(path);
  return { session: { ...saved, id, profile, title: saved.title || id.slice(0, 8), control: "resume", status: "stopped", updatedAt: statSync(path).mtimeMs }, path };
}
