import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, tmpdir, WINDOWS } from "../src/path.ts";
import { after, test } from "node:test";
import { mkdtempSync, setHome } from "../scripts/temp.ts";

// A home folder of its own. It must be set before the first import that reads it.
const home = setHome(mkdtempSync(join(tmpdir(), "folders-")));
const { lookFolder } = await import("../src/folders.ts");
for (const d of ["dev/acme/web", "dev/shop/.git", "dev/Shop-old", "dev/my-shop", "dev/page 2", "dev/page 10", ".config/x", "empty"]) mkdirSync(join(home, d), { recursive: true });
writeFileSync(join(home, "dev/shopping.txt"), ""); writeFileSync(join(home, "dev/shop/.git/HEAD"), "");
symlinkSync(join(home, "dev/shop"), join(home, "link")); symlinkSync(join(home, "gone"), join(home, "broken"));
after(() => rmSync(home, { recursive: true }));

const names = async (text: string, profile = "private") => (await lookFolder(profile, text)).folders.map((f) => f.name);
const state = async (text: string, profile = "private") => { const { state, path } = await lookFolder(profile, text); return `${state} ${path}`; };

test("lists one level of folders, with no files and no hidden ones", async () => {
  assert.deepEqual(await names("~/"), ["dev", "empty", "link"]);
  assert.deepEqual(await names("~/dev/"), ["acme", "my-shop", "page 2", "page 10", "shop", "Shop-old"]);
  assert.deepEqual(await names("~/."), [".config"]);
  assert.deepEqual(await names("~/empty/"), []);
  assert.deepEqual(await names(home.replace(/\/([^/]+)$/, "//$1")), await names("~/"), "never the folder around your home folder");
});
test("the exact name comes first, then what starts with it, then what holds it", async () => {
  assert.deepEqual(await names("~/dev/shop"), ["shop", "Shop-old", "my-shop"]);
  assert.deepEqual(await names("~/dev/SHOP-"), ["Shop-old"]);
  const { folders, more } = await lookFolder("private", "~/dev/", 2);
  assert.deepEqual([folders.length, more], [2, 4]);
});
test("tells if a session can start there, and gives one name for each folder", async () => {
  for (const [text, is] of [["~/dev/shop", "ok ~/dev/shop"], ["~/dev/shop//", "ok ~/dev/shop"], [`${home}/dev/shop/`, "ok ~/dev/shop"], ["dev/shop", "ok ~/dev/shop"], ["~/dev/../dev/shop/.", "ok ~/dev/shop"], [" ~ ", "ok ~"], ["", "ok ~"], [home, "ok ~"], [home.replace(/\/([^/]+)$/, "//$1"), "ok ~"], ["~/.", "ok ~"],
    ["~/dev/sho", "part ~/dev/sho"], ["~/dev/x", "no ~/dev/x"], ["~/dev/shopping.txt", "no ~/dev/shopping.txt"], ["~/x/y", "no ~/x/y"], ["~/broken", "no ~/broken"], ["~x", "no ~/~x"], ["~/a\0b", "no ~/a\0b"]]) assert.equal(await state(text), is, JSON.stringify(text));
  assert.equal((await lookFolder("private", "~/dev/shop")).git, true); assert.equal((await lookFolder("private", "~/dev/")).git, false);
  assert.match((await lookFolder("private", "~/dev/x")).say, /“x” in ~\/dev\./); assert.match((await lookFolder("private", "~/x/y")).say, /folder ~\/x\./);
});
test("says nothing about what is outside the home folder", async () => {
  for (const text of ["/", "/etc/", "~/..", "~/../", "~/dev/../../", `${home}-other/`, `${tmpdir()}//`]) { const r = await lookFolder("private", text); assert.deepEqual([r.state, r.folders, r.up], ["no", [], ""], text); }
});
test("finds a name with accents in both forms, and a big letter for a small one", async () => {
  const stored = "Tài liệu".normalize("NFD"); mkdirSync(join(home, "accents", stored), { recursive: true });
  for (const part of ["tà", "TÀI", "Tài liệu", stored]) assert.deepEqual(await names(`~/accents/${part.normalize("NFC")}`), [stored], part);
});
test("a folder that cannot be read is refused", { skip: WINDOWS || process.getuid?.() === 0 }, async () => {
  mkdirSync(join(home, "accents/closed"), { recursive: true }); chmodSync(join(home, "accents/closed"), 0);
  for (const text of ["~/accents/closed", "~/accents/closed/"]) { const r = await lookFolder("private", text); assert.equal(r.state, "no"); assert.match(r.say, /may not read/); }
  chmodSync(join(home, "accents/closed"), 0o700);
});
test("the way up stops at the home folder", async () => {
  assert.deepEqual(await Promise.all(["~/", "~/dev/", "~/dev/shop/", "~/dev/shop"].map(async (t) => (await lookFolder("private", t)).up)), ["", "~", "~/dev", ""]);
});
test("a folder of another profile is marked and refused", async () => {
  const { folders } = await lookFolder("private", "~/dev/");
  assert.deepEqual(folders.filter((f) => f.owner).map((f) => [f.name, f.owner]), [["acme", "Acme"]]);
  assert.equal(await state("~/dev/acme/web"), "no ~/dev/acme/web"); assert.equal(await state("~/dev/acme/web", "acme"), "ok ~/dev/acme/web");
  assert.match((await lookFolder("private", "~/dev/acme")).say, /belongs to the profile Acme/);
});
