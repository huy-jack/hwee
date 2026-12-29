import assert from "node:assert/strict";
import { test } from "node:test";
import { stepWords } from "../web/src/browser-step.ts";
import { handoffOf } from "../web/src/handoff.ts";

const P = "mcp__plugin_playwright_playwright__browser_", words = (tool: string, input: object) => stepWords(P + tool, JSON.stringify(input));

test("a step of Claude in its browser is a short sentence, and never what it types", () => {
  assert.deepEqual(words("navigate", { url: "https://admin.shop.test/orders?token=1" }), { now: "opens admin.shop.test", past: "opened admin.shop.test" });
  assert.deepEqual(words("click", { element: "Orders link", ref: "e1" }), { now: "clicks “Orders link”", past: "clicked “Orders link”" });
  assert.equal(words("type", { element: "Password", text: "S3cret" })!.now, "types in “Password”");
  assert.equal(words("click", { element: "a".repeat(200) })!.now.length, "clicks “”".length + 60);
  assert.equal(stepWords("mcp__playwright-mac__browser_click", '{"element": "Ord')!.now, "clicks in the page", "a cut input");
  assert.equal(words("toString", {})!.now, "works in the page"); assert.equal(stepWords(`${P}snapshot`, "null")!.past, "read the page");
  for (const other of ["Bash", "mcp__shop__search", ""]) assert.equal(stepWords(other, "{}"), null);
});

test("only one question with exactly Done and Skip this gives you the browser", () => {
  const ask = (labels: string[], more: object = {}, n = 1) => ({ tool: "AskUserQuestion", input: { questions: Array(n).fill({ question: "shop.test needs your login.", options: labels.map((label) => ({ label })), multiSelect: false, ...more }) } });
  assert.equal(handoffOf(ask(["Done", "Skip this"])), "shop.test needs your login."); assert.equal(handoffOf(ask(["Skip this", "Done"])), "shop.test needs your login.");
  for (const no of [ask(["Done", "Later"]), ask(["Done", "Skip this", "Later"]), ask(["Done", "Skip this"], { multiSelect: true }), ask(["Done", "Skip this"], {}, 2), ask(["Done", "Done"]), { tool: "Bash", input: {} }, { tool: "AskUserQuestion", input: {} }, undefined]) assert.equal(handoffOf(no as any), "");
});
