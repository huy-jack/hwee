import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "../src/path.ts";
import { test } from "node:test";
import { HttpError } from "../src/http.ts";
import { firstSeen, ITEMS, loadSeen, marked, newsNow, newsOf, sawNews, unseen, type NewsItem } from "../src/news.ts";

const DIR = process.env.DASHBOARD_STATE_DIR!, FILE = join(DIR, "news.json");
const item = (id: string): NewsItem => ({ id, title: `About ${id}`, text: "What it does.", target: "" });
const FOUR = ["one", "two", "three", "four"].map(item), BUILT = "2026-06-10T08:00:00.000Z", built = Date.parse(BUILT);
/** Sets when every file of the state folder was written, as if Hwee ran here since then. */
const since = (at: number) => { writeFileSync(join(DIR, "settings.json"), "{}"); for (const name of ["settings.json", "profiles.json"]) utimesSync(join(DIR, name), at / 1000, at / 1000); };

test("a new install saw all of it, an install from before this version saw nothing", () => {
  assert.deepEqual(firstSeen(FOUR, built, built + 60_000), ["one", "two", "three", "four"]);
  assert.deepEqual(firstSeen(FOUR, built, built), ["one", "two", "three", "four"]);
  assert.deepEqual(firstSeen(FOUR, built, built - 60_000), []);
});

test("at most three show, the newest first, and an older one never comes after them", () => {
  assert.deepEqual(unseen(FOUR, []).map((i) => i.id), ["four", "three", "two"]);
  assert.deepEqual(unseen(FOUR, ["four", "three", "two"]), []);
  assert.deepEqual(unseen(FOUR, ["three"]).map((i) => i.id), ["four", "two"]);
  assert.deepEqual(unseen(FOUR.slice(0, 1), []).map((i) => i.id), ["one"]);
});

test("the card has the version and the page of all releases", () => {
  assert.deepEqual(newsOf({ version: "1.40.0" }, [], FOUR.slice(0, 1)), { version: "1.40.0", items: [FOUR[0]], more: "https://github.com/huy-jack/hwee/releases" });
  assert.equal(newsOf({ version: "1.40.0" }, ["one"], FOUR.slice(0, 1)), null);
  assert.equal(newsOf(null, [], FOUR), null);
});

test("the project folder has no version: nothing is new there and nothing is kept", () => {
  assert.equal(newsNow(), null);
  assert.deepEqual(loadSeen(null, FOUR), ["one", "two", "three", "four"]);
  sawNews(ITEMS.map((i) => i.id));
  assert.equal(existsSync(FILE), false);
});

test("an update is decided once, from the age of the state folder, and kept", () => {
  since(built - 86_400_000);
  assert.deepEqual(loadSeen({ date: BUILT }, FOUR), []);
  assert.deepEqual(JSON.parse(readFileSync(FILE, "utf8")), { seen: [] });
  // The file now decides: a later start does not look at the age again.
  writeFileSync(FILE, JSON.stringify({ seen: ["four", 7] }));
  since(built + 86_400_000);
  assert.deepEqual(loadSeen({ date: BUILT }, FOUR), ["four"]);
});

test("a new install keeps that it saw all of it", () => {
  writeFileSync(FILE, "not json");
  since(built + 86_400_000);
  assert.deepEqual(loadSeen({ date: BUILT }, FOUR), ["one", "two", "three", "four"]);
  assert.deepEqual(JSON.parse(readFileSync(FILE, "utf8")), { seen: ["one", "two", "three", "four"] });
});

test("a button marks its items, and only items that exist", () => {
  assert.deepEqual(marked(["one"], ["three"], FOUR), ["one", "three"]);
  assert.deepEqual(marked(["gone", "two"], ["two", "four"], FOUR), ["two", "four"]);
  for (const bad of [undefined, "one", [], ["nine"], ["one", 2], Array(21).fill("one")])
    assert.throws(() => marked([], bad, FOUR), (e) => e instanceof HttpError && e.status === 400, JSON.stringify(bad));
});

test("every item has its own name, a title and a text", () => {
  assert.equal(new Set(ITEMS.map((i) => i.id)).size, ITEMS.length);
  for (const i of ITEMS) assert.ok(/^[a-z][a-z0-9-]*$/.test(i.id) && i.title && i.text && !i.title.endsWith("."), i.id);
});
