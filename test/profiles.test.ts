import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, join, tmpdir, WINDOWS } from "../src/path.ts";
import { beforeEach, test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { claudeEnv, dirOf, foundDirs, ownerOf, parseProfiles, profiles, wrongFolder, findProfile, maySend } from "../src/profile.ts";
import { details, loginCommand, removeProfile, saveProfile, shown } from "../src/profiles.ts";
import { belonging } from "../src/sessions.ts";
import { socketAt } from "../src/socket.ts";
import { units } from "../src/units.ts";

const HOME = homedir(), file = join(process.env.DASHBOARD_STATE_DIR!, "profiles.json"), first = readFileSync(file, "utf8");
const write = (text: string) => { writeFileSync(`${file}.new`, text); renameSync(`${file}.new`, file); };
beforeEach(() => { write(first); profiles(); });

test("a profile that cannot be used does not stop the others", () => {
  const ids = (list: unknown) => parseProfiles(JSON.stringify({ profiles: list })).map((p) => p.id);
  assert.deepEqual(ids([{ id: "a", dir: null }, { id: "A b", dir: null }, { id: "../x", dir: null }, { id: "a", dir: "~/.claude-b" }, { id: "c", dir: "relative" }, { id: "d" }, null, { id: "e", dir: "~/.claude-e" }]), ["a", "e"]);
  for (const bad of ["{}", '{"profiles":[]}', "no"]) assert.throws(() => parseProfiles(bad));
});
test("a changed file is read again, and a broken one keeps the last good list", (t) => {
  write(JSON.stringify({ profiles: [{ id: "one", name: "One", dir: null }] }));
  assert.deepEqual(shown().map((p) => p.name), ["One"]);
  const says = t.mock.method(console, "error", () => {}); write("{");
  assert.deepEqual([shown().map((p) => p.name), shown().length, says.mock.callCount()], [["One"], 1, 1], "and it says so once");
});
test("the longest folder rule wins", () => {
  const all = parseProfiles(JSON.stringify({ profiles: [{ id: "a", dir: null, folders: ["~/dev"] }, { id: "b", dir: "~/.claude-b", folders: ["~/dev/b"] }] }));
  assert.deepEqual(["~/dev/x", "~/dev/b", "~/dev/b/c", "~/dev/bb", "~"].map((f) => ownerOf(f.replace("~", HOME), all)?.id), ["a", "b", "b", "a", undefined]);
});
test("a new profile: an id from its name, and nothing that another one uses", () => {
  const base = { name: "Đại Work!", dir: "~/.claude-work", folders: ["~/dev/work", "~/dev/work/"] };
  assert.equal(saveProfile(base), "dai-work");
  const p = profiles()[2];
  assert.deepEqual([p.dir, p.folders, p.colour, p.keys], [`${HOME}/.claude-work`, [`${HOME}/dev/work`], "blue", false]);
  assert.match(wrongFolder("acme", `${HOME}/dev/work/x`), /Đại Work!/);
  const no = (body: object, says: RegExp) => assert.throws(() => saveProfile({ name: "New", dir: "~/.claude-new", ...body }), says);
  no({ name: " " }, /name/); no({ name: "đại work!" }, /already a profile/); no({ dir: "~/.claude" }, /Private uses this/); no({ dir: "~/.claude-work/" }, /uses this/);
  for (const dir of ["/etc", "", "x", "~", "~/../x"]) no({ dir }, /inside your home/);
  no({ folders: ["~/dev/work"] }, /belongs to/); no({ folders: ["/etc"] }, /not a folder inside/); no({ id: "gone" }, /does not exist/);
  assert.equal(profiles().length, 3);
});
test("a change keeps the id and the Claude folder", () => {
  assert.equal(saveProfile({ id: "acme", name: "Work", dir: "~/.claude-other", folders: [], colour: "green", keys: true }), "acme");
  assert.deepEqual(profiles()[0], { id: "acme", name: "Work", dir: `${HOME}/.claude-acme`, folders: [], colour: "green", keys: true, sendsTo: [] });
});
test("sessions may leave a profile only where you turned it on, and one way", () => {
  const save = (more: object) => saveProfile({ id: "acme", name: "Acme", folders: ["~/dev/acme"], ...more });
  assert.deepEqual([maySend("acme", "private"), maySend("private", "acme"), maySend("acme", "acme")], [false, false, false], "all are off at first");
  save({ sendsTo: ["private", "gone", "acme", "private", 5] }); assert.deepEqual(findProfile("acme")!.sendsTo, ["private"]);
  assert.deepEqual([maySend("acme", "private"), maySend("private", "acme")], [true, false]);
  save({ name: "Work" }); assert.ok(maySend("acme", "private"), "a page from before this sends no list, so yours stays"); assert.deepEqual(details().profiles[0].sendsTo, ["private"]);
  save({ sendsTo: [] }); assert.ok(!maySend("acme", "private"));
  saveProfile({ name: "Third", dir: "~/.claude-third", sendsTo: ["acme"] }); assert.ok(maySend("third", "acme") && !maySend("acme", "third"));
  save({ sendsTo: ["third", "private"] }); removeProfile("third", []); assert.deepEqual(findProfile("acme")!.sendsTo, ["private"], "a new profile with that name must not get it");
  write(JSON.stringify({ profiles: [{ id: "a", dir: null, sendsTo: "b" }, { id: "b", dir: "~/.claude-b", sendsTo: ["a", "x"] }] })); assert.deepEqual(profiles().map((p) => p.sendsTo), [[], ["a", "x"]]); assert.ok(!maySend("b", "x"), "one that is not there");
});
test("remove forgets a profile, but not one with open sessions, and not the last one", () => {
  assert.throws(() => removeProfile("acme", ["acme"]), /Close them first/);
  removeProfile("acme", []);
  assert.throws(() => dirOf("acme"), /does not exist/); assert.throws(() => claudeEnv("acme", {}), /does not exist/, "never the normal login instead");
  assert.throws(() => removeProfile("private", []), /only profile/); assert.throws(() => removeProfile("x", []), /does not exist/);
});
test("a profile with keys gets the key, but no login token and no other folder", () => {
  saveProfile({ id: "private", name: "Key", keys: true });
  const base = { PATH: "/bin", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_OAUTH_TOKEN: "t", CLAUDE_CONFIG_DIR: "/wrong", CLAUDECODE: "1" };
  assert.deepEqual(claudeEnv("private", base), { PATH: "/bin", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_USE_BEDROCK: "1" });
  assert.deepEqual(claudeEnv("acme", base), { PATH: "/bin", CLAUDE_CONFIG_DIR: `${HOME}/.claude-acme` });
});
test("the login command works in a terminal, also with a space in the folder", () => {
  assert.equal(loginCommand({ dir: null }), "claude auth login");
  if (WINDOWS) {
    assert.equal(loginCommand({ dir: `${HOME}/a b'c` }), `$env:CLAUDE_CONFIG_DIR = '${HOME}/a b''c'; claude auth login; Remove-Item Env:CLAUDE_CONFIG_DIR`, "for PowerShell"); assert.equal(loginCommand({ dir: null }), "claude auth login"); return;
  }
  assert.equal(loginCommand({ dir: `${HOME}/.claude-b` }), "CLAUDE_CONFIG_DIR=~/.claude-b claude auth login");
  assert.equal(loginCommand({ dir: `${HOME}/a b'c` }), `CLAUDE_CONFIG_DIR='${HOME}/a b'\\''c' claude auth login`);
  assert.deepEqual(details().profiles.map((p) => [p.dir, p.normal]), [["~/.claude-acme", false], ["~/.claude", true]]);
});
test("finds the folders that Claude Code uses, each one once", () => {
  const home = mkdtempSync(join(tmpdir(), "found-")), add = (name: string, f: string) => { mkdirSync(join(home, name)); if (f === "projects") mkdirSync(join(home, name, f)); else writeFileSync(join(home, name, f), "{}"); };
  add(".claude", "projects"); add(".claude-work", ".credentials.json"); add(".claude-empty", "x"); add(".claude.bak", ".credentials.json"); add(".claude-mem", "projects"); writeFileSync(join(home, ".claude.json"), "{}"); symlinkSync(join(home, ".claude-work"), join(home, ".claude-same"));
  assert.deepEqual(foundDirs(home, [join(home, ".claude-work")]), [join(home, ".claude")]);
  rmSync(home, { recursive: true });
});
test("a long path does not break the socket", { skip: WINDOWS && "a pipe has a short name always" }, () => {
  const long = `/home/${"x".repeat(120)}`;
  assert.equal(socketAt("/home/me/.config/hwee", 5197, "/run/user/1000"), "/home/me/.config/hwee/host-5197.sock");
  const other = socketAt(long, 5197, "/run/user/1000");
  assert.ok(other.startsWith("/run/user/1000/") && Buffer.byteLength(other) < 108, other); assert.notEqual(other, socketAt(`${long}y`, 5197, "/run/user/1000"));
});
test("a running session is in the profile that saves it, also with three profiles", async () => {
  const run = (sessionId: string) => ({ sessionId, kind: "background", cwd: "/x", startedAt: 0 }) as any;
  const saved: Record<string, string[]> = { a: ["1"], b: ["2", "link"], c: [] }, lists: any = [["a", [run("1"), run("link"), run("new")]], ["b", [run("2")]], ["c", [run("c-new")]]];
  const of = async (p: string) => (await belonging(p, lists, async (q, id) => saved[q].includes(id))).map((s) => `${s.sessionId} ${s.kind}`);
  assert.deepEqual([await of("a"), await of("b"), await of("c")], [["1 background", "new background"], ["link interactive", "2 background"], ["c-new background"]], "one from another profile is view only");
});
test("the systemd files keep strange characters", () => {
  const all = units({ app: "/home/a b/hwee/current/app", node: "/opt/50%/node", path: "/usr/bin:relative:/usr/bin", dir: "/home/a b/.config/hwee", host: "127.0.0.1", port: 6000 }), page = all["hwee.service"];
  assert.match(page, /^ExecStart="\/opt\/50%%\/node" "\/home\/a b\/hwee\/current\/app\/server\.js"$/m); assert.match(page, /^Environment="PATH=\/usr\/bin:\/opt\/50%%"$/m);
  assert.match(page, /^Environment="DASHBOARD_PORT=6000"$/m); assert.match(page, /^Environment="DASHBOARD_HOST=127\.0\.0\.1"$/m);
  assert.ok(!all["hwee-sessions.service"].includes("DASHBOARD_HOST"));
  const shells = all["hwee-terminals.service"];
  assert.match(page, /^Wants=hwee-sessions\.service hwee-terminals\.service$/m); assert.match(shells, /^ExecStart=.*\/current\/app\/terminals\.js"$/m); assert.ok(!/\[Install\]|DASHBOARD_HOST/.test(shells));
  assert.match(shells, /^ExecCondition=test -e "\/home\/a b\/hwee\/current\/app\/terminals\.js"$/m, "an older version has no such file, and must not start it again and again");
});
