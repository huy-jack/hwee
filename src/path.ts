import { realpathSync as realNow, renameSync } from "node:fs";
import { realpath as realSoon } from "node:fs/promises";
import { homedir as homeOf, tmpdir as tempOf } from "node:os";
import { posix, win32 } from "node:path";

/*
 * Every path in Hwee has one form: "/" between its parts, and on Windows a drive with a capital letter in front, "C:/Users/you/dev".
 * The rules for keys, for your home folder and for profiles look for "/". A path with "\" would pass them without an error, so each path
 * that comes from Windows, from Claude Code, from a program or from you goes through `slash` first. Node and Git on Windows take both forms.
 * On Linux and on a Mac all of this is Node's own, unchanged: there "\" is a letter that a name can have.
 */
type Paths = Pick<typeof posix, "basename" | "dirname" | "extname" | "isAbsolute" | "join" | "relative" | "resolve" | "delimiter"> & {
  /** In the one form of Hwee. */ slash(path: string): string;
  /** On another computer. Only to ask for such a path can send your Windows login to that computer. */ isNetwork(path: string): boolean;
  /** Windows opens the same file under this other spelling: "notes.txt.", "notes.txt::$DATA". No normal file has such a name. */ isOdd(path: string): boolean;
  /** It starts at your home folder, or at the top of a disk. */ isRooted(path: string): boolean;
  /** "C:/a.md" looks like a web address, whose first part is a word with ":". */ hasDrive(path: string): boolean;
  /** A text or a command in which each path has "/". As long as before, so a place in it stays the same. Only to look for names: a "\\" can also be something else. "\\ " is a space in a shell, and stays. */ inText(text: string): string;
  /** As the rules of Claude Code write a full path: "/c/Users/you". */ ruled(path: string): string;
  /** The start of a full path, for a pattern. */ ROOT: string;
  /** For a comparison only: Windows takes "Dev" and "dev" for one folder. */ same(path: string): string;
};
export function pathsFor(os: string): Paths {
  if (os !== "win32") {
    const { basename, dirname, extname, isAbsolute, join, relative, resolve, delimiter } = posix;
    return { basename, dirname, extname, isAbsolute, join, relative, resolve, delimiter, slash: (p) => p, isNetwork: () => false, isOdd: () => false, same: (p) => p, isRooted: (p) => /^~?\//.test(p), hasDrive: () => false, inText: (t) => t, ruled: (p) => p, ROOT: "~?" };
  }
  const slash = (path: string) => path.replaceAll("\\", "/")
    .replace(/^\/\/[?.]\/UNC\//i, "//").replace(/^\/\/[?.]\/(?=[a-z]:)/i, "") // the long form, \\?\C:\Users
    .replace(/^\/([a-z])(?=\/|$)/i, "$1:").replace(/^[a-z]:$/i, "$&/") // Git Bash writes /c/Users
    .replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  const all = (parts: string[]) => parts.map(slash);
  return {
    basename: (path, end) => win32.basename(slash(path), end), dirname: (path) => slash(win32.dirname(slash(path))), extname: (path) => win32.extname(path),
    // "/dev" has no drive, so where it is depends on the drive of the program.
    isAbsolute: (path) => /^(?:[A-Z]:\/|\/\/)/.test(slash(path)),
    join: (...parts) => slash(win32.join(...all(parts))), resolve: (...parts) => slash(win32.resolve(...all(parts))), relative: (from, to) => slash(win32.relative(slash(from), slash(to))),
    delimiter: win32.delimiter, slash, isNetwork: (path) => slash(path).startsWith("//"),
    isOdd: (path) => { const p = slash(path).replace(/^[A-Z]:/, ""); return p.includes(":") || p.split("/").some((part) => /[. ]$/.test(part) && part !== "." && part !== ".."); },
    same: (path) => slash(path).toLowerCase(), isRooted: (path) => /^(?:~|[a-z]:)?[\\/]/i.test(path), hasDrive: (path) => /^[a-z]:[\\/]/i.test(path), ROOT: "(?:~|[A-Za-z]:)?",
    ruled: (path) => slash(path).replace(/^([A-Z]):/, (_, drive: string) => `/${drive.toLowerCase()}`),
    inText: (text) => !text.includes("\\") ? text : text.replace(/(?<![\p{L}\p{N}_])[a-z]:\\[^\n"'`<>|*?]*/giu, (p) => p.replace(/\\(?! )/g, "/")).replace(/(?<![\p{L}\p{N}_\\/@.+-])(?:~|[\p{L}\p{N}_@.+-]+)(?:\\[^\\/\s"'`<>|*?:]+)+/gu, (p) => p.replaceAll("\\", "/")),
  };
}
export const WINDOWS = process.platform === "win32";
// Windows looks for a program first in the folder where it starts. So a "git.exe" in a project of somebody else would run as soon as Hwee asks Git about it. With this only PATH counts, here and in all that Hwee starts.
if (WINDOWS) process.env.NoDefaultCurrentDirectoryInExePath = "1";
export const { basename, dirname, extname, isAbsolute, join, relative, resolve, delimiter, slash, isNetwork, isOdd, same, isRooted, hasDrive, inText, ruled, ROOT } = pathsFor(process.platform);

export const homedir = (): string => slash(homeOf());
export const tmpdir = (): string => slash(tempOf());
const gone = (path: string) => Object.assign(new Error(`ENOENT: Hwee does not ask another computer for ${path}`), { code: "ENOENT" });
/** A home folder can be on another computer, in a company. What is in it is yours. */
const isAway = (path: string) => isNetwork(path) && !(isNetwork(homedir()) && same(path).startsWith(`${same(homedir())}/`));
/** The path behind all links. On Windows also with the letters as the disk has them, and with the long name for a short one such as "PROGRA~1". */
export async function realpath(path: string): Promise<string> { if (isAway(path)) throw gone(path); return slash(await realSoon(path)); }
export function realpathSync(path: string): string { if (isAway(path)) throw gone(path); return WINDOWS ? slash(realNow.native(path)) : realNow(path); }
/**
 * Puts a file or a folder in the place of another one. Windows refuses that while some program has one of them open, such as a scanner for viruses
 * or a second part of Hwee that reads. That is over in a moment, so this tries again for `ms`. The program stands still for that long.
 */
export function replaceSync(from: string, to: string, ms = 1_000): void {
  for (const end = Date.now() + ms; ; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)) {
    try { return renameSync(from, to); } catch (e) { if (!WINDOWS || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "") || Date.now() >= end) throw e; }
  }
}
