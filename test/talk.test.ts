import assert from "node:assert/strict";
import { test } from "node:test";
import { ends, FIRST_KEY, isKey, keyFrom, keyName, starts } from "../web/src/talkkey.ts";

const press = (code: string, ...mods: ("ctrl" | "alt" | "shift" | "meta")[]) => ({ code, ctrlKey: mods.includes("ctrl"), altKey: mods.includes("alt"), shiftKey: mods.includes("shift"), metaKey: mods.includes("meta") });
const chosen = (...p: Parameters<typeof press>) => { const found = keyFrom(press(...p)); return found && ("key" in found ? found.key : "no"); };

test("a key to hold: one that writes nothing and has no other work", () => {
  assert.equal(chosen("KeyV", "alt"), FIRST_KEY);
  assert.equal(chosen("AltRight", "alt"), "AltRight");
  assert.equal(chosen("AltRight", "ctrl", "alt"), "AltRight"); // AltGr on Windows comes with Ctrl
  assert.equal(chosen("ControlRight", "ctrl"), "ControlRight");
  assert.equal(chosen("F8"), "F8");
  for (const code of ["KeyV", "Digit1", "Space", "Enter", "Tab", "ArrowUp", "Backspace", "F5", "F12"]) assert.equal(chosen(code), "no", code);
  assert.equal(chosen("Digit1", "alt"), "no"); // opens a session
  assert.equal(chosen("KeyC", "ctrl"), "no");
  assert.equal(chosen("KeyV", "meta"), "no");
  assert.equal(chosen("ShiftLeft", "shift"), null); // waits for the rest
  assert.equal(chosen("MetaLeft", "meta"), null);
});

test("what can be chosen is kept, starts with the same press, and has a name", () => {
  for (const p of [press("KeyV", "alt"), press("Digit0", "alt"), press("AltRight", "alt"), press("ControlLeft", "ctrl"), press("F8"), press("F13"), press("Pause")]) {
    const found = keyFrom(p) as { key: string };
    assert.ok(isKey(found.key) && starts(p, found.key) && ends(p.code, found.key) && keyName(found.key, true), p.code);
  }
  for (const bad of ["", "KeyV", "Alt+Enter", "F5", "Alt+Digit1", "nonsense"]) assert.equal(isKey(bad), false, bad);
  assert.equal(starts(press("KeyV"), FIRST_KEY), false);
  assert.equal(starts(press("AltLeft", "alt"), "AltRight"), false);
  assert.equal(ends("AltLeft", FIRST_KEY), true); // Alt first, then V
  assert.deepEqual([keyName(FIRST_KEY, true), keyName(FIRST_KEY, false), keyName("AltRight", true), keyName("ControlRight", false)], ["⌥V", "Alt V", "Right Option", "Right Ctrl"]);
});
