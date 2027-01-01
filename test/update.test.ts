import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, tmpdir } from "../src/path.ts";
import { after, test } from "node:test";
import { mkdtempSync, setHome } from "../scripts/temp.ts";

/* A release server of our own, a key of our own, and a home folder of our own: nothing here touches the Hwee that you use. */
const DAY = 86_400_000, FILE = Buffer.from("not a package, but the right bytes"), home = mkdtempSync(join(tmpdir(), "dashboard-home-"));
const pair = () => { const { publicKey, privateKey } = generateKeyPairSync("ed25519"); return { open: publicKey.export({ type: "spki", format: "der" }).toString("base64"), secret: privateKey }; };
const ours = pair(), other = pair(), sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
let answer: { status: number; body: Buffer; /** Says more bytes than it sends. */ cut?: boolean } = { status: 200, body: FILE };
const server = createServer((_req, res) => { res.writeHead(answer.status, answer.cut ? { "content-length": answer.body.length + 10 } : {}); res.write(answer.body); if (answer.cut) setTimeout(() => res.destroy(), 20); else res.end(); });
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
setHome(home); process.env.DASHBOARD_RELEASES = `http://127.0.0.1:${(server.address() as { port: number }).port}`; process.env.DASHBOARD_RELEASE_KEY = ours.open;
const { isHigher, openRelease, publicUpdates, unitPrint, urlOf } = await import("../src/release.ts"), { found, foundRelease, isRunning, lastJob, prepare, runNew, saveFound, saveJob, usedBy, wasBad, WORK } = await import("../src/job.ts"), { isTime, startUpdate, updateNow } = await import("../src/update.ts"), { change, settings } = await import("../src/settings.ts");
after(() => { server.close(); server.closeAllConnections(); rmSync(home, { recursive: true, force: true }); });

const good = { version: "1.3.0", date: "2026-12-20T09:00:00Z", size: FILE.length, sha256: sha(FILE), node: 24, notes: "- New", part: "0123456789ab", unit: "ba9876543210" };
const signed = (r: object, secret: KeyObject = ours.secret) => { const text = JSON.stringify(r); return JSON.stringify({ signed: text, signature: sign(null, Buffer.from(text), secret).toString("base64") }); };

test("the doctor of a page on the internet: an old version and updates that wait are warnings", () => {
  assert.deepEqual(publicUpdates("1.3.0", "1.3.0", "auto"), { good: "Hwee updates by itself when the version is 3 days old, no session works, and no open session has to restart. Else it tells you", warn: [] });
  assert.deepEqual(publicUpdates("1.3.0", "", "auto").warn, [], "nothing known is no warning");
  const old = publicUpdates("1.2.9", "1.3.0", "auto"); assert.equal(old.warn.length, 1); assert.match(old.warn[0], /^Hwee 1\.3\.0 is out, and this page is on the internet/);
  assert.deepEqual(publicUpdates("1.3.0", "1.2.9", "auto").warn, [], "an older answer is not news");
  const tell = publicUpdates("1.3.0", "1.3.0", "tell"); assert.equal(tell.good, ""); assert.match(tell.warn[0], /^New versions wait for you/);
  const off = publicUpdates("1.2.9", "1.3.0", "off"); assert.equal(off.warn.length, 2); assert.match(off.warn[1], /^Hwee does not look for new versions/);
});

test("versions are in the order of semver, also the ones before a release", () => {
  const order = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.2.9", "1.2.10", "1.3.0-local.1", "1.3.0", "2.0.0"];
  order.forEach((a, i) => order.forEach((b, j) => assert.equal(isHigher(a, b), i > j, `${a} > ${b}`)));
  assert.equal(isHigher("1.3.0+5", "1.3.0"), false);
});

test("only a release with our signature is used, and nothing in it can change after that", () => {
  assert.deepEqual(openRelease(signed(good)), good);
  assert.throws(() => openRelease(signed(good, other.secret)), /not signed/);
  const made = JSON.parse(signed(good));
  assert.throws(() => openRelease(JSON.stringify({ ...made, signed: made.signed.replace("1.3.0", "9.9.9") })), /not signed/);
  assert.throws(() => openRelease(JSON.stringify({ signed: made.signed })), /not signed/);
  assert.throws(() => openRelease(JSON.stringify({ ...made, signature: "x" })), /not signed/);
  assert.throws(() => openRelease(signed(good), []), /not signed/); // a copy without a key trusts nothing
  assert.deepEqual(openRelease(signed(good, other.secret), [ours.open, other.open]), good); // while a new key comes in
  assert.throws(() => openRelease("<html>"), /not readable/);
  assert.throws(() => openRelease("null"), /not readable/);
});

test("a signed release with a wrong field is refused, so a version is never a path", () => {
  for (const wrong of [{ version: "../../x" }, { version: "1.3" }, { version: "1.3.0-local.1" }, { sha256: "abc" }, { size: 0 }, { size: "1" }, { node: "24" }, { date: "soon" }, { notes: null }, { part: "" }, { unit: undefined }]) assert.throws(() => openRelease(signed({ ...good, ...wrong })), /not complete/, JSON.stringify(wrong));
  assert.match(unitPrint(), /^[0-9a-f]{12}$/);
});

test("a wrong file never gets to the install", async () => {
  const steps: string[] = [], go = (r = good) => prepare(r, (s) => steps.push(s));
  answer = { status: 200, body: Buffer.from("x".repeat(FILE.length)) }; await assert.rejects(go(), /not the file that was signed/);
  answer = { status: 200, body: Buffer.concat([FILE, FILE]) }; await assert.rejects(go(), /not the file that was signed/); // stops at the first byte too many
  answer = { status: 200, body: FILE.subarray(1) }; await assert.rejects(go(), /not the file that was signed/);
  answer = { status: 200, body: FILE, cut: true }; await assert.rejects(go({ ...good, size: FILE.length + 10 }), /cut off/);
  answer = { status: 404, body: FILE }; await assert.rejects(go(), /answers 404/);
  assert.deepEqual([...new Set(steps)], ["download"]);
  answer = { status: 200, body: FILE }; await assert.rejects(go(), /could not be unpacked/); // the right sum, but not a package
  assert.equal(steps.at(-1), "install"); assert.ok(WORK.startsWith(home));
});

test("an update whose program is gone has failed, and one that runs is still running", () => {
  const job = { version: "1.3.0", from: "1.2.2", step: "install" as const, text: "", bad: false, at: Date.now(), pid: 0 };
  saveJob(job); assert.ok(isRunning(lastJob())); // systemd starts it now
  assert.equal(lastJob(Date.now() + 61_000)!.step, "failed"); // it never came
  saveJob({ ...job, pid: process.pid }); assert.ok(isRunning(lastJob(Date.now() + 30 * 60_000)));
  assert.equal(lastJob(Date.now() + 36 * 60_000)!.step, "failed"); // after a restart of the computer, another program has that number
  saveJob({ ...job, pid: spawnSync(process.execPath, ["-e", ""]).pid }); assert.equal(lastJob()!.step, "failed"); assert.match(lastJob()!.text, /stopped before it ended/);
  saveJob({ ...job, step: "done" as never }); assert.equal(isRunning(lastJob()), false);
  saveJob({ ...job, step: "command" as never, pid: spawnSync(process.execPath, ["-e", ""]).pid }); assert.equal(lastJob()!.step, "done"); assert.ok(lastJob()!.text.endsWith(urlOf("1.3.0"))); // it was live already
});

test("a version that did not answer stays bad when the next try stops for another reason", () => {
  const job = { version: "1.3.0", from: "1.2.2", step: "failed" as const, text: "", bad: true, at: Date.now(), pid: 0 };
  saveJob(job); assert.equal(wasBad("1.3.0"), true); assert.equal(wasBad("1.3.1"), false);
  saveJob({ ...job, bad: wasBad("1.3.0"), step: "download" as never, at: 0 }); assert.equal(lastJob()!.step, "failed"); assert.equal(wasBad("1.3.0"), true);
});

test("automatic: 3 days old, nothing works, nothing restarts, and never again a version that did not answer", () => {
  const now = Date.parse(good.date) + 3 * DAY, calm = { now, skipped: "", job: null, stops: false, working: 0 }, r = { ...good, node: 1 }, failed = { version: "1.3.0", step: "failed" as const, bad: false, at: now - 2 * DAY };
  assert.equal(isTime(r, calm), true);
  assert.equal(isTime(r, { ...calm, now: now - 1 }), false);
  assert.equal(isTime(r, { ...calm, working: 1 }), false);
  assert.equal(isTime(r, { ...calm, stops: true }), false);
  assert.equal(isTime(r, { ...calm, skipped: "1.3.0" }), false);
  assert.equal(isTime({ ...r, node: 99 }, calm), false);
  assert.equal(isTime(r, { ...calm, job: failed }), true); // no network two days ago: one more try each day
  assert.equal(isTime(r, { ...calm, job: { ...failed, at: now - 1000 } }), false);
  assert.equal(isTime(r, { ...calm, job: { ...failed, bad: true } }), false);
  assert.equal(isTime(r, { ...calm, job: { ...failed, bad: true, version: "1.2.9" } }), true);
  assert.equal(isTime(r, { ...calm, job: { ...failed, step: "done" } }), false); // you went back from it
});

test("the project folder has no updates, and what was found is checked again each time", async () => {
  saveFound({ checked: 1, problem: "", latest: signed(good), skipped: "" }); assert.equal(foundRelease()!.version, "1.3.0");
  saveFound({ ...found(), latest: signed(good, other.secret) }); assert.equal(foundRelease(), null);
  assert.equal(updateNow().next, ""); await assert.rejects(startUpdate("1.3.0", true), /cannot update itself/);
});

test("the setting is Tell me until you choose, and takes only its three values", () => {
  assert.equal(settings().updates, "tell"); change("updates", "auto"); assert.equal(settings().updates, "auto"); assert.equal(change("updates", "always"), null); change("updates", "tell");
});

test("the version that the session service runs from is kept, also many updates later", () => {
  const lives = [{ version: "1.0.0", at: 100 }, { version: "1.1.0", at: 200 }, { version: "1.2.0", at: 300 }], same = ["1.0.0", "1.1.0", "1.2.0"];
  assert.deepEqual(usedBy(150, lives, same), ["1.0.0"]); assert.deepEqual(usedBy(999, lives, same), ["1.2.0"]);
  assert.deepEqual(usedBy(50, lives, same), same); // it started before anybody wrote that down
  assert.deepEqual(usedBy(150, [], same), same);
});

test("the new version runs as its own program, and its last line is the reason", async () => {
  const pkg = mkdtempSync(join(home, "pkg-")); mkdirSync(join(pkg, "app"));
  writeFileSync(join(pkg, "app/hwee.js"), 'console.log(process.env.HWEE_JOB); console.error("Went back to 1.2.2. It answers."); process.exitCode = Number(process.argv[2]);');
  assert.deepEqual(await runNew(pkg, "3"), { code: 3, last: "Went back to 1.2.2. It answers." });
});
