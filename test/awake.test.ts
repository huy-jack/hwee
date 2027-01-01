import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { helpersOf, isMacOnBattery, isOnBattery, Keeper, type Awake, type Helper } from "../src/awake.ts";

/* Keep awake, with small shell programs in the place of the real helpers: no test may keep a real computer awake. */
const dir = mkdtempSync(join(tmpdir(), "hwee-awake-")), keepers: Keeper[] = [];
after(() => { for (const k of keepers) k.stop(); rmSync(dir, { recursive: true, force: true }); });
let n = 0;
/** A helper that writes its process id, so a test can see if it still runs. */
function helper(body: string, tells = true): Helper & { pid: () => number } {
  const file = join(dir, `helper-${++n}`); writeFileSync(file, `#!/bin/sh\necho $$ > ${file}.pid\n${body}\n`); chmodSync(file, 0o755);
  return { command: file, args: [], tells, pid: () => Number(readFileSync(`${file}.pid`, "utf8")) };
}
const HOLDS = "echo held; exec cat";
const make = (helpers: Helper[], o: { system?: Awake["system"]; battery?: () => Promise<boolean>; patience?: number } = {}) => { const k = new Keeper({ system: o.system ?? "linux", helpers, battery: o.battery ?? (async () => false), patience: o.patience }); keepers.push(k); return k; };
const lives = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); return ok(); };

test("on: the helper runs, off: it is gone", async () => {
  const h = helper(HOLDS), k = make([h]);
  assert.equal(k.now().state, "off");
  assert.deepEqual(await k.set(true), { state: "on", why: "", system: "linux", partly: false });
  const pid = h.pid(); assert.ok(lives(pid));
  await k.look(); assert.equal(h.pid(), pid, "a second look starts no second helper");
  assert.equal((await k.set(false)).state, "off"); assert.ok(await until(() => !lives(pid)));
});

test("fast taps end as the last one, with no helper left over", async () => {
  const h = helper(HOLDS), k = make([h]);
  const all = await Promise.all([k.set(true), k.set(false), k.set(true), k.set(false)]);
  assert.equal(all.at(-1)!.state, "off"); assert.equal(k.now().state, "off");
  if (existsSync(`${h.command}.pid`)) assert.ok(await until(() => !lives(h.pid())));
});

test("on battery there is no helper, and with power it starts by itself", async () => {
  let battery = true; const h = helper(HOLDS), k = make([h], { battery: async () => battery });
  assert.equal((await k.set(true)).state, "battery"); assert.equal(existsSync(`${h.command}.pid`), false);
  battery = false; await k.look(); assert.ok(await until(() => k.now().state === "on")); const pid = h.pid();
  battery = true; await k.look(); assert.equal(k.now().state, "battery"); assert.ok(await until(() => !lives(pid)));
});

test("a helper that looks at the power itself says so, in both directions", async () => {
  const k = make([helper("echo battery; sleep 0.3; printf 'held\\r\\n'; exec cat")], { system: "windows" });
  assert.equal((await k.set(true)).state, "battery"); assert.ok(await until(() => k.now().state === "on"));
});

test("a helper that dies is never called awake, and comes back", async (t) => {
  const h = helper(HOLDS), k = make([h]); await k.set(true); const pid = h.pid();
  process.kill(pid, "SIGKILL"); assert.ok(await until(() => k.now().state === "failed")); assert.equal(k.now().why, "Its helper program stopped.");
  await k.look(); assert.equal(k.now().state, "failed", "not at once again");
  const real = Date.now; t.mock.method(Date, "now", () => real() + 60_000); await k.look(); assert.ok(await until(() => k.now().state === "on")); assert.notEqual(h.pid(), pid);
});

test("one look that breaks does not end the next ones", async () => {
  let breaks = true; const k = make([helper(HOLDS)], { battery: async () => { if (breaks) throw new Error("no answer"); return false; } });
  const now = await k.set(true); assert.equal(now.state, "failed"); assert.equal(now.why, "Hwee could not start it.");
  breaks = false; await k.look(); assert.ok(await until(() => k.now().state === "on"));
});

test("a refusal goes to the helper that asks for less, and the page hears that", async () => {
  const k = make([helper("echo no >&2; exit 1"), helper(HOLDS)]); const now = await k.set(true);
  assert.equal(now.state, "on"); assert.equal(now.partly, true);
});

test("when nothing works, it says why", async () => {
  assert.equal((await make([helper("exit 1")]).set(true)).why, "Linux refused it.");
  assert.equal((await make([{ command: join(dir, "not-there"), args: [], tells: true }]).set(true)).why, "not-there is not on this computer.");
  const silent = helper("exec sleep 30"), k = make([silent], { system: "windows", patience: 300 }), now = await k.set(true);
  assert.equal(now.state, "failed"); assert.equal(now.why, "Windows did not answer."); assert.ok(await until(() => !lives(silent.pid())), "and it does not stay");
});

test("a Mac program says nothing: it counts while it runs, and off ends it", async () => {
  const h = helper("exec sleep 30", false), k = make([h], { system: "mac" }); assert.equal((await k.set(true)).state, "on"); const pid = h.pid();
  await k.set(false); assert.ok(await until(() => !lives(pid)));
  assert.equal((await make([helper("exit 1", false)], { system: "mac" }).set(true)).state, "failed");
});

test("each system has its own program, and a Mac one ends with Hwee", () => {
  assert.deepEqual(helpersOf("mac", 42), [{ command: "/usr/bin/caffeinate", args: ["-s", "-w", "42"], tells: false }]);
  assert.match(helpersOf("windows")[0].command, /powershell\.exe$/);
  assert.deepEqual(helpersOf("linux").map((h) => h.args[0]), ["--what=idle:sleep", "--what=idle"]);
});

test("who runs on a battery", () => {
  const plug = (online: string, type = "Mains") => ({ type, online, status: "", scope: "" }), battery = (status: string, scope = "") => ({ type: "Battery", online: "0", status, scope });
  assert.equal(isOnBattery([]), false, "a computer without a battery");
  assert.equal(isOnBattery([plug("0"), battery("Discharging")]), true); assert.equal(isOnBattery([plug("1"), battery("Charging")]), false);
  assert.equal(isOnBattery([plug("1", "USB"), battery("Discharging")]), false, "a weak plug is still a plug");
  assert.equal(isOnBattery([battery("Discharging", "Device")]), false, "the battery of a mouse");
  assert.equal(isMacOnBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t80%; discharging"), true); assert.equal(isMacOnBattery("Now drawing from 'AC Power'\n"), false);
});
