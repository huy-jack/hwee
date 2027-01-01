import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { promisify } from "node:util";
import { mkdtempSync, program } from "../scripts/temp.ts";
import { topicsOf } from "../web/src/guide.ts";
import { fakeTailscale, serving, status } from "../scripts/fake-tailscale.ts";

const ROOT = join(import.meta.dirname, ".."), read = (path: string) => readFileSync(join(ROOT, path), "utf8"), run = promisify(execFile);
const guide = read("README.vi.md"), english = read("docs/guide.md"), page = [...readdirSync(join(ROOT, "web/src")).map((f) => `web/src/${f}`), /* the windows in your own Chrome */ "extension/ask.html", "extension/popup.html"].map(read).join("\n"), command = read("cli.ts");

const namesIn = (text: string) => new Set([...text.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]).filter((n) => n !== "in đậm"));
for (const [language, text] of [["Vietnamese", guide], ["English", english]]) test(`the ${language} guide names only what the page has: bold is always a text on the screen`, () => {
  const names = namesIn(text);
  assert.ok(names.size > 15, "the names were found");
  assert.deepEqual([...names].filter((n) => !['"', "<"].some((end) => page.includes(`${end === "<" ? ">" : '"'}${n}${end}`))), []);
});
test("the guides name only commands that are there, and the same file as the README", () => {
  const does = command.match(/const DOES.*?unknown> = \{(.*)\};/)![1];
  for (const [, name, option] of `${guide}\n${english}`.matchAll(/`?hwee ([a-z]+)(?: --([a-z]+))?/g)) { assert.match(does, new RegExp(`\\b${name}\\b`), `hwee ${name}`); if (option) assert.match(command, new RegExp(`\\b${option}: \\{ type: "`), `--${option}`); }
  const file = /https:\S+\/releases\/download\/\S+\.tgz/g; assert.deepEqual(guide.match(file), read("README.md").match(file));
});
test("the page shows both guides: the same parts, names and commands, and its own places open in it", () => {
  const sections = Object.fromEntries([...read("web/src/settings.tsx").matchAll(/(\w+): \["([^"]+)", "\w+", "[^"]+", /g)].map((m) => [m[2], m[1]]));
  const vi = topicsOf(guide, sections).slice(1), en = topicsOf(english, sections); assert.equal(sections.Help, "help"); assert.equal(en.length, 5);
  const what = (t: { text: string }) => ({ names: [...namesIn(t.text)].sort(), commands: [...new Set([...t.text.matchAll(/hwee [a-z]+(?: --\w+)?/g)].map((m) => m[0]))].sort(), rows: t.text.match(/^\|/gm)?.length, links: [...t.text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]) });
  assert.deepEqual(vi.map(what), en.map(what));
  for (const { text, title } of [...vi, ...en]) { assert.doesNotMatch(title, /^\d/); assert.doesNotMatch(text, /\[!|\]\((?!https:|#\/settings\/)/, "no line that only GitHub knows, and no link that leads nowhere in Hwee"); assert.equal(text.match(/\*\*Settings\*\*/g)?.length, text.match(/\]\(#\/settings\/\w+\)/g)?.length, "each part of the settings opens"); }
});
test("each link inside the Vietnamese guide has a heading", () => {
  const anchors = (text: string) => new Set([...text.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replaceAll(" ", "-")));
  for (const [, file, at] of guide.matchAll(/\]\((README\.md)?#([^)]+)\)/g)) assert.ok(anchors(file ? read(file) : guide).has(at), `${file ?? ""}#${at}`);
});

test("the text for a public report has nothing of this computer in it", async () => {
  const home = mkdtempSync(join(tmpdir(), "guide-test-")), dir = join(home, "state"), claude = join(home, "claude"), fake = fakeTailscale();
  try {
    mkdirSync(dir); mkdirSync(join(home, ".claude-secretfirm"));
    writeFileSync(join(dir, "profiles.json"), JSON.stringify({ profiles: [{ id: "secretfirm", name: "Secretfirm", dir: "~/.claude-secretfirm", colour: "pink" }, { id: "gone", name: "Secretgone", dir: "~/.claude-secretgone", colour: "teal" }] }));
    program(claude, `#!/bin/sh\necho '{"loggedIn":true,"email":"anna@secret.example","subscriptionType":"max"}'\n`);
    fake.put(status(), serving(5999));
    const ask = async (...more: string[]) => {
      const env = { ...process.env, HOME: home, USERPROFILE: home, DASHBOARD_STATE_DIR: dir, DASHBOARD_CLAUDE_BIN: claude, DASHBOARD_TAILSCALE: fake.command };
      writeFileSync(join(dir, "server.json"), JSON.stringify({ host: "127.0.0.1", port: 5999 }));
      return run(process.execPath, [join(ROOT, "cli.ts"), "doctor", ...more], { env }).then((r) => r.stdout, (e: { stdout: string }) => e.stdout); // no password, so it ends with 1
    };
    const secrets = ["secret", "anna@", "box.example", home, "5999"], [all, shared] = await Promise.all([ask(), ask("--share")]);
    for (const s of secrets.slice(0, 3)) assert.ok(all.toLowerCase().includes(s), `the normal text has ${s}, so this test can find it`);
    for (const s of secrets) assert.ok(!shared.toLowerCase().includes(s.toLowerCase()), `${s} in:\n${shared}`);
    assert.match(shared, /^Hwee .*Node\.js v\d+/); assert.match(shared, /ok {4}Login of profile 1\n {2}!! {4}Login of profile 2\n {2}!! {4}Password\n/);
    // The same checks, in the same order, with the same result.
    const marks = (text: string) => text.split("\n").map((l) => l.slice(0, 4)).filter((l) => /^ {2}(ok|!!)/.test(l)); assert.deepEqual(marks(shared), marks(all));
  } finally { rmSync(home, { recursive: true, force: true }); }
});
