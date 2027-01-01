import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";
import { news, newStops } from "../src/push.ts";
import { describe, type Session } from "../src/sessions.ts";
import { isGood, stopIn, stopOf, stopOfRetry } from "../src/stop.ts";
import { stopLine, stopSays, stopSign } from "../src/stopsays.ts";

const AT = 1_798_340_400, text = (t: string) => ({ content: [{ type: "text", text: t }] });
const refused = (error: string, more: object = {}) => ({ type: "assistant", error, message: { model: "<synthetic>", ...text("You are out.") }, ...more });
/** As Claude Code saves it. */
const saved = (rateLimitType: string, more: object = {}) => refused("rate_limit", { isApiErrorMessage: true, apiErrorStatus: 429, quotaLimits: { status: "rejected", resetsAt: AT, rateLimitType }, ...more });
const good = { type: "assistant", message: { model: "claude-opus-5-6", ...text("Done.") } };

test("each limit has its own reason, from the fields and not from the words", () => {
  assert.deepEqual(["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "overage", "a_new_one"].map((t) => { const s = stopOf(saved(t))!; return [s.why, s.model, s.resets]; }),
    [["fiveHour", undefined, AT * 1000], ["week", undefined, AT * 1000], ["model", "Opus", AT * 1000], ["model", "Sonnet", AT * 1000], ["limit", undefined, AT * 1000], ["limit", undefined, AT * 1000]]);
  assert.deepEqual(stopOf(saved("seven_day_overage_included", { apiErrorParams: { limit_kind: "model", limit_model: "Fable" } })), { why: "model", model: "Fable", resets: AT * 1000, text: "You are out." });
  assert.equal(stopOf(saved("seven_day_overage_included"))!.why, "week", "without the name of a model it is the week");
  assert.deepEqual(stopOf(refused("rate_limit")), { why: "limit", resets: null, text: "You are out." });
  assert.equal(stopOf(refused("rate_limit"), { status: "rejected", resetsAt: AT, rateLimitType: "five_hour" })!.why, "fiveHour", "an open session hears the numbers before the message");
  assert.equal(stopOf(refused("rate_limit"), { status: "allowed", resetsAt: AT, rateLimitType: "five_hour" })!.resets, null, "numbers of a limit that is not used up say nothing");
});
test("a refused plan, an ended login, and what is no stop", () => {
  for (const e of ["oauth_org_not_allowed", "billing_error", "account_on_hold", "verification_required"]) assert.deepEqual(stopOf(refused(e)), { why: "plan", resets: null, text: "You are out." });
  assert.equal(stopOf(refused("authentication_failed"))!.why, "login"); assert.equal(stopOf({ ...refused("authentication_failed"), apiErrorStatus: 403 })!.why, "plan", "the login is good, and the account may not");
  for (const m of [refused("overloaded"), refused("server_error"), good, { type: "user" }, null, refused("rate_limit", { parent_tool_use_id: "t1" }), saved("five_hour", { isSidechain: true })]) assert.equal(stopOf(m), null);
  assert.deepEqual(stopOfRetry({ usage_limit: { rate_limit_type: "seven_day", resets_at: AT } }), { why: "week", resets: AT * 1000, text: "", waits: true });
  assert.equal(stopOfRetry({ error: "overloaded" }), null);
});
test("a good answer is text or a tool call of Claude itself", () => {
  assert.ok(isGood(good)); assert.ok(isGood({ type: "assistant", message: { model: "claude-x", content: [{ type: "tool_use", id: "1", name: "Read", input: {} }] } }));
  for (const m of [refused("rate_limit"), { ...good, message: { ...good.message, model: "<synthetic>" } }, { ...good, isApiErrorMessage: true }, { ...good, isSidechain: true }, { ...good, parent_tool_use_id: "x" },
    { type: "assistant", message: { model: "claude-x", content: [{ type: "thinking", thinking: "hm" }] } }, { type: "assistant", message: { model: "claude-x", ...text("No response requested.") } }, { type: "assistant", message: { model: "claude-x", ...text("  ") } }]) assert.ok(!isGood(m), JSON.stringify(m));
});
test("a saved conversation is stopped when its last answer is a refusal", async () => {
  assert.equal(stopIn([good, saved("five_hour"), { type: "user", message: { content: "again" } }])!.why, "fiveHour");
  assert.equal(stopIn([saved("five_hour"), good]), null); assert.equal(stopIn([saved("five_hour"), refused("overloaded")]), null); assert.equal(stopIn([]), null);
  assert.equal(stopIn([saved("five_hour"), { ...good, isSidechain: true }])!.why, "fiveHour", "a subagent says nothing about the session");
  const dir = mkdtempSync(join(tmpdir(), "stop-")), path = join(dir, "a.jsonl"), lines = (...all: object[]) => writeFileSync(path, all.map((l) => JSON.stringify({ cwd: "/x", ...l })).join("\n"));
  lines(good, saved("seven_day")); assert.equal((await describe(path)).stop?.why, "week"); lines(saved("seven_day"), good); assert.ok(!("stop" in (await describe(path)))); rmSync(dir, { recursive: true });
});

const session = (id: string, status: Session["status"], stop?: Session["stop"]): Session => ({ id, profile: "acme", title: id, cwd: "/x", control: "full", status, updatedAt: 0, answeredAt: 0, line: "", prs: [], ...(stop ? { stop } : {}) });
const five = { why: "fiveHour" as const, resets: new Date(2026, 11, 28, 14, 0).getTime(), text: "" };
test("the notification says why it stopped", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: five.resets - 3_600_000 }); // after the reset it says something else
  const run = (...looks: Session[][]) => { let known: any = news(null, looks[0]).known; return looks.slice(1).flatMap((l) => { const r = news(known, l); known = r.known; return r.news; }); };
  const [n] = run([session("a", "busy")], [session("a", "idle", five)], [session("a", "idle", five)]);
  assert.equal(n.kind, "stop"); assert.match(n.note.body, /^Stopped: 5-hour limit, resets .*(14:00|2:00.PM) · Acme$/); assert.equal(n.stop, `acme fiveHour ${five.resets}`);
  const waits = run([session("a", "busy")], [session("a", "busy", { ...five, waits: true })], [session("a", "busy", { ...five, waits: true })]);
  assert.match(waits[0].note.body, /^Waits: 5-hour limit, resets/, "Claude Code waits by itself, and that is no normal work");
  assert.deepEqual(run([session("a", "busy")], [session("a", "idle", { why: "plan", resets: null, text: "" })], [session("a", "idle", { why: "plan", resets: null, text: "" })]).map((x) => x.note.body), ["Stopped: the plan or seat was refused · Acme"]);
});
test("one notification for each limit, however many sessions it stops", () => {
  const n = (id: string, stop: string) => ({ kind: "stop" as const, stop, note: { title: id, body: "", tag: id, url: "" } });
  const first = newStops({}, [n("a", "acme fiveHour 5"), n("b", "acme fiveHour 5"), n("c", "private week 9")], 1_000);
  assert.deepEqual([...first.first].map((x) => x.note.tag), ["a", "c"]);
  assert.deepEqual([...newStops(first.told, [n("d", "acme fiveHour 5")], 2_000).first], []);
  assert.equal(newStops(first.told, [n("d", "acme fiveHour 5")], 1_000 + 70 * 3_600_000).first.size, 0, "a weekly limit is told once until it resets");
  const plan = newStops({}, [n("a", "acme plan null")], 1_000); assert.equal(newStops(plan.told, [n("b", "acme plan null")], 2_000).first.size, 0);
  assert.equal(newStops(plan.told, [n("b", "acme plan null")], 1_000 + 7 * 3_600_000).first.size, 1, "one without a reset is told again after 6 hours");
});

test("the card says it in words, and what changes after the reset", () => {
  const before = five.resets - 60_000, day = 86_400_000;
  assert.match(stopSays(five, before).title, /^The 5-hour limit is used up$/); assert.match(stopSays(five, before).text, /^It resets at .*(14:00|2:00.PM)\.$/);
  assert.match(stopSays({ ...five, resets: five.resets + 3 * day }, before).text, /Thu/, "another day has its name");
  assert.deepEqual(stopSays(five, five.resets + 1), { title: "The limit has reset", text: "Send a message to go on." });
  assert.equal(stopSays({ why: "model", model: "Fable", resets: five.resets, text: "" }, before).title, "The limit of Fable is used up");
  assert.match(stopSays({ ...five, waits: true }, before).text, /^Claude Code tries again by itself at /);
  assert.deepEqual(stopSays({ why: "limit", resets: null, text: "x" }, before), { title: "Stopped by a limit", text: "The reset time is not known." });
  assert.deepEqual(stopSays({ why: "plan", resets: null, text: "Your plan has ended." }, before), { title: "The plan or seat was refused", text: "Your plan has ended." });
  assert.match(stopSign(five, before), /^Limit until /); assert.equal(stopSign(five, five.resets + 1), "Limit has reset");
  assert.equal(stopLine(five, five.resets + 1), "The limit has reset"); assert.match(stopLine(five, before), /^Stopped: 5-hour limit, resets /);
});
