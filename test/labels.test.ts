import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";

process.env.DASHBOARD_STATE_DIR = mkdtempSync(join(tmpdir(), "labels-"));
// A file from before there were labels.
writeFileSync(join(process.env.DASHBOARD_STATE_DIR, "marks.json"), JSON.stringify({ pins: { p: ["old"] }, tell: [] }));
const { isLabelColour, labelText } = await import("../src/label.ts"), { labelOf, labelsIn, moveMarks, pins, setLabel, takeAlong } = await import("../src/marks.ts"), { firstOf, recall } = await import("../src/recall.ts");

test("a label is one emoji, or 1 to 3 letters or digits", () => {
  for (const good of ["🚀", "👩‍💻", "🇻🇳", "1️⃣", "❤️", "PR", "782", "Ẩn", "a"]) assert.equal(labelText(good), good, good);
  assert.equal(labelText(" PR "), "PR"); assert.equal(labelText("A\u0302n"), "Ân", "one way to write a letter");
  for (const bad of ["", "  ", "LONG", "🚀🚀", "🚀a", "a b", "<b>", "!", null, 7, {}, "a" + "\u0301".repeat(50), "x".repeat(5_000)]) assert.equal(labelText(bad), null, String(bad).slice(0, 20));
  assert.deepEqual(["", "blue", "red", undefined, null].map(isLabelColour), [true, true, false, false, false]);
});
test("a file from before there were labels", () => { assert.deepEqual([labelsIn([{ id: "old" }]), pins("p")], [{}, ["old"]]); });
test("a label follows the work, and the part from before keeps it", () => {
  const label = { text: "PR", colour: "blue" } as const;
  setLabel("a", label); moveMarks("a", "a2"); assert.deepEqual([labelOf("a"), labelOf("a2"), labelOf("x")], [label, label, null]);
  takeAlong({ profile: "p", id: "a2" }, { profile: "q", id: "b" }); assert.deepEqual(labelsIn([{ id: "b" }, { id: "x" }]), { b: label });
  setLabel("a", null); assert.deepEqual([labelOf("a"), labelOf("b")], [null, label]); assert.equal(labelOf("toString"), null);
});
test("the oldest labels go after 1,000", () => {
  setLabel("first", { text: "1", colour: "" }); for (let i = 0; i < 1_000; i++) setLabel(`n${i}`, { text: "2", colour: "" });
  assert.equal(labelOf("first"), null); assert.ok(labelOf("n0")); assert.ok(labelOf("n999"));
});
test("what a session was about: your first and last message, and the branch", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "recall-")), "s.jsonl"), said = (text: string, more: object = {}) => `${JSON.stringify({ type: "user", uuid: text.slice(0, 9), timestamp: "2026-12-28T10:00:00Z", cwd: "/home/me", gitBranch: "main", message: { role: "user", content: text }, ...more })}\n`;
  const photo = { message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(700_000) } }, { type: "text", text: "Look at\n this" }] } };
  writeFileSync(path, `${JSON.stringify({ type: "mode" })}\n${said("", photo)}`); assert.equal(await firstOf(path), "[image] Look at this", "behind a photo that is longer than one step"); assert.equal((await recall("p", "s", path)).last, "", "one message is not shown twice");
  writeFileSync(path, said("Fix it") + said("And this", { gitBranch: "fix" })); assert.deepEqual(await recall("p", "s", path), { first: "Fix it", last: "And this", branch: "fix", ticket: "" });
  writeFileSync(path, ""); assert.equal((await recall("p", "s", path)).first, ""); assert.equal((await recall("p", "s", null)).first, "");
});
