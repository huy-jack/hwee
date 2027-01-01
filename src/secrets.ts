import { isOdd, join, resolve, slash } from "./path.ts";
import { PROFILES } from "./own.ts";
import { DIR } from "./paths.ts";
import { NORMAL_DIR, profiles, real } from "./profile.ts";

/* Which files can hold keys, by their path. Nothing looks into a file, and no such list is complete. When in doubt, a name is on it. */

/** Files that hold keys by their name. Their text never goes to the page. This short list is the one of the Changes view and of pull requests. */
export const isSecret = (path: string) => isOdd(path) || /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|id_(rsa|ed25519|ecdsa)|[^/]*\.(pem|key|p12|pfx|keystore))$/i.test(slash(path));

export const KEYS_SAY = "This file can hold keys, so Hwee does not show it.";
/** Written to be copied, with no real key in it. */
const SAMPLE = /\.(example|sample|template)$/i;
// The longer list is for the file routes only: in a review a hidden .npmrc or .tfvars would be missing.
const NAMES = new RegExp(`^(${[
  "\\.envrc", ".*\\.env", "secrets\\..*", "id_(rsa|ed25519|ecdsa)(?!.*\\.pub$).*", "\\.claude\\.json(\\..*)?", "\\.mcp\\.json", "\\.netrc", "\\.npmrc", "\\.pypirc", "\\.pgpass", "\\.git-credentials", "\\.htpasswd",
  "credentials(\\.json)?", "\\.credentials\\.json", "auth\\.json", ".*\\.(jks|ppk|p8|kdbx|tfvars)", ".*\\.tfstate(\\..*)?", ".*service[-_]account.*\\.json", "\\..*_history",
].join("|")})$`, "is");
/** What a tool fetched for you stays open: you asked to see it, and it holds no text of the conversation. */
const FETCHED = "([^/]+/)+tool-results/.*\\.(png|jpe?g|gif|webp|mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac|pdf|docx?|xlsx?|pptx?)$";
/**
 * In a folder of Claude Code: its settings, what you typed, its copies of the files that it edited, of your shell and of what you pasted, what
 * it writes for your editor and about its errors, and the saved conversations with all that they keep. Its memory is no conversation.
 */
const CLAUDE_KEEPS = `(settings(\\.local)?\\.json$|history\\.jsonl$|(file-history|shell-snapshots|session-env|paste-cache|ide|debug)/|projects/(?![^/]+/memory/|${FETCHED}))`;
const IN_CLAUDE = new RegExp(`^${CLAUDE_KEEPS}`, "i");
/** The same in a folder of Codex: its settings with their copies, what you typed, its databases, and the saved conversations. Pictures that it made stay open. */
const CODEX_KEEPS = "((([^/]+\\.)?config\\.toml|hooks\\.json)[^/]*$|(history|session_index)\\.jsonl$|([^/]+/)*[^/]*\\.sqlite[^/]*$|(sessions|archived_sessions|shell_snapshots|browser-profiles|backups|debug|log)/)";
const IN_CODEX = new RegExp(`^${CODEX_KEEPS}`, "i");
const FOLDERS = [
  /^\/(proc|sys)\//, /(^|\/)\.ssh\/(?!.*\.pub$)/, /(^|\/)(\.gnupg|\.aws|\.kube|\.docker|\.config\/(gcloud|gh|hwee|claude-dashboard))\//,
  new RegExp(`(^|/)\\.claude(-[\\w-]+)?/${CLAUDE_KEEPS}`), new RegExp(`(^|/)\\.codex(-[\\w-]+)?/${CODEX_KEEPS}`),
  // The profiles of browsers hold the logins: on Linux, also from Snap and Flatpak, then on a Mac, then on Windows, which WSL can read.
  /(^|\/)(\.mozilla|\.librewolf|\.waterfox|\.zen|ms-playwright-mcp|ms-playwright\/mcp-[^/]*|\.config\/(mozilla|google-chrome|chromium|bravesoftware|microsoft-edge|vivaldi|opera)[^/]*|snap\/(chromium|brave)|\.var\/app\/(org\.mozilla\.firefox|org\.chromium\.chromium|com\.google\.chrome|com\.brave\.browser|com\.microsoft\.edge|com\.google\.chromedev|com\.vivaldi\.vivaldi|com\.opera\.opera))\//,
  /(^|\/)library\/(application support\/(google\/chrome|chromium|bravesoftware|microsoft edge|vivaldi|com\.operasoftware\.opera|firefox|librewolf|zen|arc)[^/]*|safari|cookies|containers\/com\.apple\.safari)\//,
  /(^|\/)appdata\/(local|roaming)\/(google\/chrome|microsoft\/edge|bravesoftware|chromium|vivaldi|mozilla|opera software)[^/]*\//,
  // Where Windows and its programs keep logins, and what you typed in PowerShell.
  /(^|\/)appdata\/(local|roaming)\/(gcloud|github cli|gnupg|docker|microsoft\/(credentials|protect|crypto|vault|windows\/powershell\/psreadline))\//, /(^|\/)\.azure\//, /(^|\/)ntuser\.dat[^/]*$/,
].map((r) => new RegExp(r.source, "i")); // a Mac does not tell ".SSH" from ".ssh"

/** What is left of the path inside this folder, or null. A folder can be a link, and the real path of a file then starts elsewhere. */
function inside(path: string, folder: string): string | null {
  for (const f of [resolve(folder), real(folder)]) if (path.toLowerCase().startsWith(`${f.toLowerCase()}/`)) return path.slice(f.length + 1);
  return null;
}
/** If a file fits in this folder of Claude Code. Also when its "projects" is a link to another place: the real path of a conversation then has no trace of the folder. */
function fitsIn(path: string, folder: string, what: RegExp): boolean {
  const talk = inside(path, join(folder, "projects"));
  return what.test(inside(path, folder) ?? "") || (talk !== null && what.test(`projects/${talk}`));
}
/** A profile can have any folder for Claude Code or Codex. */
const claudeFolders = () => [NORMAL_DIR, ...profiles().filter((p) => !p.agent).map((p) => p.dir ?? NORMAL_DIR)];
const codexFolders = () => profiles().flatMap((p) => (p.agent === "codex" && p.dir ? [p.dir] : []));
const NOTES = "projects/[^/]+/memory/", IN_NOTES = new RegExp(`^${NOTES}`, "i"), SOME_NOTES = new RegExp(`(^|/)\\.claude(-[\\w-]+)?/${NOTES}`, "i");
/** The notes that Claude keeps for itself. A project can have a folder "projects/app/memory" too, and that one is yours. */
export const isNote = (full: string): boolean => SOME_NOTES.test(full) || claudeFolders().some((f) => fitsIn(full, f, IN_NOTES));
/** For a full path. Ask with the path as it was named, and again with the real path behind its links. */
export function canHoldKeys(path: string): boolean {
  const full = slash(path);
  if (isOdd(full)) return true;
  if (SAMPLE.test(full)) return false;
  if (isSecret(full) || NAMES.test(full.slice(full.lastIndexOf("/") + 1)) || FOLDERS.some((r) => r.test(full))) return true;
  // Hwee's own folders hold its password, the login keys and the browsers for Claude.
  return [DIR, PROFILES].some((f) => inside(full, f) !== null) || claudeFolders().some((f) => fitsIn(full, f, IN_CLAUDE)) || codexFolders().some((f) => IN_CODEX.test(inside(full, f) ?? ""));
}
/** What a file route asks: the path as it was named, and the real path behind its links, or null when there is no file. */
export const closed = (full: string, real: string | null): boolean => canHoldKeys(full) || (real !== null && canHoldKeys(real));
