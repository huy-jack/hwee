import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { posix } from "node:path";
import { mock, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { homedir, join, pathsFor, realpath, realpathSync, replaceSync, slash, tmpdir, WINDOWS } from "../src/path.ts";

/* The rules for Windows are the same on every computer that runs these tests. What needs a real Windows says so. */
const win = pathsFor("win32"), nix = pathsFor("linux");

test("Linux and a Mac: every path stays as it is, also one with a backslash in its name", () => {
  for (const path of ["/home/me/a\\b.ts", "~/x", "C:\\x", "/c/Users", "a. ", "//x/y", "a:b"]) {
    assert.deepEqual([nix.slash(path), nix.inText(path), nix.same(path), nix.isOdd(path), nix.isNetwork(path), nix.hasDrive(path)], [path, path, path, false, false, false]);
    assert.deepEqual([nix.basename(path), nix.dirname(path), nix.resolve("/a", path), nix.join("/a", path)], [posix.basename(path), posix.dirname(path), posix.resolve("/a", path), posix.join("/a", path)]);
  }
});

test("Windows: one form for every way to write a path", () => {
  for (const [from, to] of [
    ["C:\\Users\\Me\\dev", "C:/Users/Me/dev"], ["c:\\Users", "C:/Users"], ["c:/Users\\Me", "C:/Users/Me"], ["C:", "C:/"], ["C:\\", "C:/"],
    ["\\\\?\\C:\\Users\\Me", "C:/Users/Me"], ["\\\\.\\C:\\Users", "C:/Users"], ["\\\\?\\UNC\\box\\share\\a", "//box/share/a"], ["\\\\box\\share", "//box/share"],
    ["/c/Users/Me", "C:/Users/Me"], ["/c", "C:/"], ["/dev/x", "/dev/x"], ["src\\a.ts", "src/a.ts"], ["~\\dev", "~/dev"], ["", ""],
  ]) { assert.equal(win.slash(from), to, from); assert.equal(win.slash(to), to, "a second time changes nothing"); }
  assert.deepEqual([win.join("C:\\a", "..\\b", "c.ts"), win.dirname("C:\\a\\b.ts"), win.dirname("C:\\a"), win.basename("C:\\a\\b.ts"), win.resolve("C:\\a", "b\\c"), win.resolve("C:\\a", "D:\\b"), win.relative("C:\\a", "C:\\a\\b\\c")], ["C:/b/c.ts", "C:/a", "C:/", "b.ts", "C:/a/b/c", "D:/b", "b/c"]);
  for (const [path, is] of [["C:\\a", true], ["c:/a", true], ["/c/a", true], ["\\\\box\\a", true], ["/dev", false], ["a\\b", false], ["C:a", false], ["~\\a", false]] as const) assert.equal(win.isAbsolute(path), is, path);
  assert.equal(win.same("C:\\Dev\\Shop"), win.same("c:/dev/shop"));
  assert.deepEqual([win.ruled("C:\\Users\\you\\a.ts"), nix.ruled("/home/you/a.ts")], ["/c/Users/you/a.ts", "/home/you/a.ts"]);
});

test("Windows: a path on another computer, and another spelling of the same file, are known", () => {
  for (const path of ["\\\\box\\share\\a", "//box/share", "\\\\?\\UNC\\box\\share", "/\\box\\share", "\\/box/share"]) assert.ok(win.isNetwork(path), path);
  for (const path of ["C:\\a", "/a", "a\\\\b", "~\\a"]) assert.ok(!win.isNetwork(path), path);
  for (const path of ["C:\\a\\notes.txt.", "C:\\a\\notes.txt ", "C:\\a\\notes.txt::$DATA", "notes.txt:x", "C:\\a \\b.txt", "C:\\a.\\b.txt", "\\\\.\\pipe\\x:y"]) assert.ok(win.isOdd(path), path);
  for (const path of ["C:\\a\\notes.txt", ".\\a", "..\\a", "a\\..\\b", "C:\\", "/c/a.ts", "C:\\a b\\c.txt"]) assert.ok(!win.isOdd(path), path);
});

test("Windows: paths in a text get one form, with every letter at its place", () => {
  for (const [from, to] of [
    ["See C:\\Users\\Me\\a b.pdf", "See C:/Users/Me/a b.pdf"], ["`src\\a.ts:12` and .\\b.ts", "`src/a.ts:12` and ./b.ts"], ["cd ~\\dev\\shop && ls", "cd ~/dev/shop && ls"],
    ["C:\\my\\ notes\\a.md", "C:/my\\ notes/a.md"], ["a regex \\d+ and a line \\n", "a regex \\d+ and a line \\n"], ["nothing here", "nothing here"],
  ]) { assert.equal(win.inText(from), to); assert.equal(win.inText(from).length, from.length); }
  const from = performance.now(); for (const long of [".".repeat(40_000), "a.".repeat(20_000) + "\\", "\\".repeat(40_000), "C:\\".repeat(13_000), "a\\".repeat(20_000)]) assert.equal(win.inText(long).length, long.length);
  assert.ok(performance.now() - from < 1_000, "a strange text holds up nothing");
});

test("only the file itself opens, never what a link leads to, also when it is swapped at the opening", async () => {
  const { openFile } = await import("../src/open.ts"), dir = mkdtempSync(join(tmpdir(), "open-")), mine = join(dir, "mine.txt"), other = join(dir, "other.txt");
  writeFileSync(mine, "mine"); writeFileSync(other, "other"); symlinkSync(other, join(dir, "link.txt"));
  const file = await openFile(mine); assert.equal(await file.readFile("utf8"), "mine"); await file.close();
  await assert.rejects(openFile(join(dir, "link.txt")), { code: "ELOOP" }); await assert.rejects(openFile(join(dir, "gone.txt")), { code: "ENOENT" });
  const real = fsp.open; let during = () => {};
  const m = mock.method(fsp, "open", (async (...a: Parameters<typeof real>) => { during(); return real(...a); }) as typeof real); syncBuiltinESMExports();
  try {
    during = () => { rmSync(mine); symlinkSync(other, mine); }; await assert.rejects(openFile(mine), { code: "ELOOP" }, "a link took its place");
    // Linux and a Mac open what is there in that one step. Windows looks first, so there another file must not pass as the one it looked at.
  } finally { m.mock.restore(); syncBuiltinESMExports(); }
});

test("a real Windows: the real path has the letters of the disk, the long name and no second name", { skip: !WINDOWS }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "real-")); mkdirSync(join(dir, "Folder With Long Name")); const file = join(dir, "Folder With Long Name", "Notes.txt"); writeFileSync(file, "x");
  const is = realpathSync(file); assert.ok(!is.includes("\\") && /^[A-Z]:\//.test(is));
  for (const way of [file.toUpperCase(), file.replaceAll("/", "\\"), `\\\\?\\${file.replaceAll("/", "\\")}`, `${file}::$DATA`]) assert.deepEqual([realpathSync(way), await realpath(way)], [is, is], way);
  symlinkSync(join(dir, "Folder With Long Name"), join(dir, "way"), "junction"); assert.equal(await realpath(join(dir, "way", "Notes.txt")), is);
  renameSync(file, `${file}2`); await assert.rejects(realpath(file), { code: "ENOENT" });
  assert.ok(!homedir().includes("\\"));
});

test("a real Windows: a path on another computer is never asked", { skip: !WINDOWS }, async () => {
  const from = Date.now(); for (const path of ["\\\\192.0.2.1\\share\\a.txt", "//192.0.2.1/share/a.txt", "\\\\?\\UNC\\192.0.2.1\\share\\a.txt"]) { await assert.rejects(realpath(path), { code: "ENOENT" }); assert.throws(() => realpathSync(path), { code: "ENOENT" }); }
  assert.ok(Date.now() - from < 500, "Windows would wait for an answer");
});

test("a real Windows: a file with keys is closed under each of its spellings", { skip: !WINDOWS }, async () => {
  const { canHoldKeys, isSecret } = await import("../src/secrets.ts"), home = homedir();
  for (const name of [".env", ".ssh/id_rsa", "a/server.pem", ".aws/credentials", ".claude/settings.json", "AppData/Roaming/gcloud/x.db", "AppData/Roaming/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt"]) {
    const full = join(home, name);
    for (const way of [full, full.toUpperCase(), full.toLowerCase(), full.replaceAll("/", "\\"), `\\\\?\\${full.replaceAll("/", "\\")}`, `${full}.`, `${full} `, `${full}::$DATA`, full.replace(/^C:/, "/c")]) assert.ok(canHoldKeys(way), way);
  }
  for (const way of ["a\\.env", "a\\.env.", "a\\.env::$DATA", "a\\x.pem"]) assert.ok(isSecret(way), way);
  for (const fine of ["a\\b.ts", "a\\.env.example"]) assert.ok(!isSecret(fine) && !canHoldKeys(join(home, fine)), fine);
});

test("a real Windows: a file with keys is closed behind a link to its folder, and under its short name", { skip: !WINDOWS }, async () => {
  const { canHoldKeys, closed } = await import("../src/secrets.ts"), dir = realpathSync(mkdtempSync(join(tmpdir(), "keys-"))), ssh = join(dir, ".ssh"), key = join(ssh, "my-own-login"); mkdirSync(ssh); writeFileSync(key, "x");
  symlinkSync(ssh, join(dir, "notes"), "junction"); const ways = [join(dir, "notes", "my-own-login")];
  // A disk can be set to give no short names. Then there is no such way in.
  const short = slash(spawnSync("cmd.exe", ["/d", "/c", `for %I in ("${key.replaceAll("/", "\\")}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim()); if (short.includes("~")) ways.push(short);
  for (const way of ways) { assert.ok(!canHoldKeys(way), `${way}: the name alone does not say it`); assert.ok(closed(way, await realpath(way)), way); }
});

test("a real Windows: a program in a project folder never runs in the place of the one in PATH", { skip: !WINDOWS }, () => {
  const dir = mkdtempSync(join(tmpdir(), "planted-")); copyFileSync(process.execPath, join(dir, "git.exe")); // it would say the version of Node
  assert.match(execFileSync("git", ["--version"], { cwd: dir, encoding: "utf8" }), /^git version/);
});

test("a file takes the place of another one, also while another program reads that one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "replace-")), to = join(dir, "a.json"); writeFileSync(to, "{}");
  const reader = spawn(process.execPath, ["-e", `const fs = require("node:fs"); process.stdout.write("on"); for (const end = Date.now() + 1500; Date.now() < end;) JSON.parse(fs.readFileSync(${JSON.stringify(to)}, "utf8"));`], { stdio: ["ignore", "pipe", "inherit"] }), over = once(reader, "exit");
  await once(reader.stdout, "data");
  for (let n = 0; n < 200; n++) { writeFileSync(`${to}.new`, JSON.stringify({ n })); replaceSync(`${to}.new`, to); }
  assert.equal((await over)[0], 0, "the reader never saw half a file"); assert.equal(JSON.parse(readFileSync(to, "utf8")).n, 199);
  assert.throws(() => replaceSync(join(dir, "nothing"), to), { code: "ENOENT" });
});
