import assert from "node:assert/strict";
import { test } from "node:test";
import { BLANK, isUsedUp, typed } from "../web/src/typed.ts";

test("what a phone keyboard changes becomes Backspace and text", () => {
  const go = (was: string, now: string) => { const { back, text } = typed(BLANK + was, BLANK + now); return [back, text]; };
  assert.deepEqual(go("", "h"), [0, "h"]);
  assert.deepEqual(go("huy", "húy"), [2, "úy"], "an accent that comes after the word");
  assert.deepEqual(go("helo ", "hello "), [2, "lo "], "another word from the bar above the keyboard");
  assert.deepEqual(go("ab", "a"), [1, ""]);
  assert.deepEqual(go("ok👨‍👩‍👧", "ok"), [1, ""], "one sign is one Backspace");
  assert.deepEqual(go("👍", "👍🏽"), [1, "👍🏽"]);
  assert.deepEqual(go("same", "same"), [0, ""]);
  assert.deepEqual(typed(BLANK, BLANK.slice(1)), { back: 1, text: "", moved: false }, "Backspace in what was in the page before");
  assert.deepEqual(go("a", "a\n"), [0, "\n"]); assert.deepEqual(go("", "\n"), [0, "\n"]); assert.deepEqual(go("tie\u0302", "ti\u1ebf"), [1, "\u1ebf"], "one sign, however it is written");
  // The cursor is somewhere in the empty lines: no Backspace and no Enter for the lines after it.
  const up = BLANK.slice(50); assert.deepEqual(typed(BLANK, `${up}x${up}`), { back: 0, text: "x", moved: true }); assert.deepEqual(typed(`${BLANK}abc`, `${up}x${up}abc`), { back: 0, text: "x", moved: true }); assert.deepEqual(typed(`${BLANK}abc`, `${BLANK.slice(1)}abc`), { back: 0, text: "", moved: true });
  assert.equal(isUsedUp(BLANK), false); assert.equal(isUsedUp(BLANK.slice(60)), true);
});
