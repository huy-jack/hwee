import { OTHER } from "./holder.ts";
import { realpathSync } from "./path.ts";
import { DIR } from "./paths.ts";
import { profileIds, type Profile } from "./profile.ts";
import { listRunning, type Running } from "./sessions.ts";
import { findTranscript } from "./transcript.ts";

/* The running sessions without Hwee's own. Only the page service uses this: a change in sessions.ts would restart the open sessions at the next update. */

/** The folder where Hwee runs its own Claude Code, the one that lends its connections (connect.ts). A program names its folder without links. */
export const isOwnFolder = (cwd: string): boolean => { try { return cwd === DIR || cwd === realpathSync(DIR); } catch { return false; } };
/** Hwee's own never saves a conversation. One that is saved always stays in the list: hidden, it would look stopped, and you could open it a second time. */
const isOwn = async (s: Running) => s.held?.app === OTHER && isOwnFolder(s.cwd) && !(await Promise.all(profileIds().map((p) => findTranscript(p, s.sessionId)))).some(Boolean);

export async function listYours(profile: Profile): Promise<Running[]> {
  const all = await listRunning(profile), own = await Promise.all(all.map(isOwn));
  return all.filter((_, i) => !own[i]);
}
