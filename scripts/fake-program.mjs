// Only for the tests on Windows, see `program` in temp.ts. Each Node that a test starts loads this first. One that has the name of a made-up program runs its script, and nothing else.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, relative } from "node:path";

const script = process.execPath.replace(/\.exe$/i, ".sh");
if (process.platform === "win32" && existsSync(script)) {
  const [, first, ...rest] = process.argv, word = first === undefined ? [] : [relative(process.cwd(), first)]; // Node makes a full path of its first word
  delete process.env.NODE_OPTIONS; process.env.PROGRAM_ID = String(process.pid); // the id that Windows knows: the one of the shell is another
  process.exit(spawnSync("C:\\Program Files\\Git\\bin\\bash.exe", [script.replaceAll("\\", "/"), ...word.map((w) => (w.startsWith("..") || isAbsolute(w) ? first : w)), ...rest], { stdio: "inherit" }).status ?? 1);
}
