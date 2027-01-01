import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { mkdtempSync } from "../scripts/temp.ts";

// The browser profiles go outside the settings folder here, else the rule for the settings folder would hide theirs.
process.env.DASHBOARD_BROWSERS_DIR = mkdtempSync(join(tmpdir(), "browsers-"));
const { canHoldKeys, closed, isNote, isSecret } = await import("../src/secrets.ts");
const { DIR, HOME } = await import("../src/paths.ts");
const { PROFILES } = await import("../src/own.ts");

const refused = [".env", "a/.env.local", "a/prod.env", "a/.envrc", "a/secrets.yaml", "a/id_rsa_work", "a/x.pem", "a/x.jks", "a/x.p8", "a/x.kdbx", "a/x.ppk", "a/main.tfvars", "a/x.tfstate", "a/my-service-account-1.json", "a/my_service_account.json", ".claude.json", "a/.mcp.json", ".netrc", "a/.npmrc", ".pypirc", ".pgpass", ".git-credentials", "a/.htpasswd", "a/credentials", "a/credentials.json", "a/.credentials.json", "a/auth.json", ".bash_history", ".psql_history", ".ssh/config", ".gnupg/x", ".aws/config", ".kube/config", ".docker/config.json", ".config/gcloud/x.db", ".config/gh/hosts.yml", ".mozilla/x", ".config/google-chrome/Default/Cookies", ".claude/settings.json", ".claude-acme/settings.local.json", ".claude/projects/p/0a.jsonl"];
const open = ["a/.env.example", "a/.env.sample", "a/credentials.json.example", "a/id_rsa.pub", ".ssh/id_ed25519.pub", "a/environment.ts", "a/keyboard.key.ts", "a/authors.json", "a/settings.json", ".claude/CLAUDE.md", ".claude/projects/p/memory/MEMORY.md", "a/report.pdf", "a/history.md"];
/** The same rules for names that the tables do not have. */
const alsoRefused = ["a/.ENV", "a/PROD.ENV", ".SSH/config", "a/.ssh/known_hosts", "a/id_ecdsa.bak", "a/x.tfstate.backup", ".claude/backups/.claude.json.backup.1", ".claude/history.jsonl", ".claude/projects/p/0a/tool-results/x.txt", ".claude/projects/p/0a/subagents/b.jsonl",
  "Library/Application Support/Google/Chrome/Default/Cookies", "Library/Application Support/Firefox/x", "Library/Cookies/x", ".config/chromium/x", ".config/BraveSoftware/x", "snap/chromium/common/x", ".var/app/org.mozilla.firefox/x", ".cache/ms-playwright-mcp/x/Cookies", ".config/hwee/profiles.json", ".config/claude-dashboard/profiles.json",
  ".cache/ms-playwright/mcp-chrome-profile/x", "AppData/Local/Google/Chrome/User Data/x", "AppData/Local/Microsoft/Edge/User Data/x", "AppData/Roaming/Mozilla/Firefox/x",
  "AppData/Roaming/GitHub CLI/hosts.yml", "AppData/Roaming/gcloud/x.db", "AppData/Local/Microsoft/Credentials/x", "AppData/Roaming/Microsoft/Protect/x", "AppData/Roaming/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt", ".azure/x.json", "NTUSER.DAT",
  ".config/mozilla/firefox/x.default/cookies.sqlite", ".var/app/com.google.ChromeDev/x", ".var/app/com.vivaldi.Vivaldi/x", ".var/app/com.opera.Opera/x"];
const alsoOpen = ["a/sys/x.md", "a/proc/x.md", "a/.env.template", ".ssh/x.PUB", ".claude/plans/x.md", ".claude/worktrees/w/a.jsonl", "a/projects/p/0a.jsonl", "a/.config/x.md", "a/ssh/config", "a/my-service.json"];

test("a file that can hold keys is refused", () => {
  for (const path of [...refused, ...alsoRefused]) assert.equal(canHoldKeys(join(HOME, path)), true, path);
  for (const path of ["/proc/self/environ", "/sys/x", join(DIR, "profiles.json"), join(PROFILES, "x/Cookies"), join(DIR.toUpperCase(), "x")]) assert.equal(canHoldKeys(path), true, path);
});

test("other files stay open", () => {
  for (const path of [...open, ...alsoOpen]) assert.equal(canHoldKeys(join(HOME, path)), false, path);
  assert.equal(canHoldKeys(`${DIR}-notes/a.md`), false, "beside the settings folder, not in it");
});

/** What a tool fetched for you, by the end of its name. */
const fetched = ["png", "JPG", "jpeg", "gif", "webp", "mp4", "m4v", "mov", "webm", "ogv", "mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "flac", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx"];

test("in a folder of Claude Code: its copies of your files are refused, and what a tool fetched for you is open", () => {
  for (const home of [".claude", ".claude-acme"]) {
    for (const path of ["file-history/0a/1b@v2", "shell-snapshots/snapshot-bash-1.sh", "session-env/0a/hook-1.sh", "file-history/0a/a.png", "paste-cache/0a.txt", "ide/123.lock", "debug/0a.txt", "projects/p/0a/tool-results/x.txt", "projects/p/0a/tool-results/x.json", "projects/p/0a/tool-results/x", "projects/p/0a/tool-results/x.png.txt", "projects/p/0a/a.png", "projects/p/tool-results.png", "projects/p/0a/old-tool-results/a.png"]) assert.equal(canHoldKeys(join(HOME, home, path)), true, `${home}/${path}`);
    for (const end of fetched) assert.equal(canHoldKeys(join(HOME, home, `projects/p/0a/tool-results/x.${end}`)), false, `${home} .${end}`);
    assert.equal(canHoldKeys(join(HOME, home, "projects/p/0a/tool-results/call-1/x.pdf")), false, "also a folder deeper");
  }
  for (const path of ["a/file-history/x.md", "a/paste-cache/x.md", "a/ide/x.md", "a/debug/x.md"]) assert.equal(canHoldKeys(join(HOME, path)), false, `a folder with this name elsewhere: ${path}`);
});

test("a projects folder that is a link to another place: its conversations stay closed by their real path", () => {
  const home = mkdtempSync(join(tmpdir(), "linked-claude-")), far = mkdtempSync(join(tmpdir(), "far-projects-"));
  symlinkSync(far, join(home, "projects"));
  const profilesFile = join(DIR, "profiles.json"), was = readFileSync(profilesFile, "utf8");
  writeFileSync(profilesFile, JSON.stringify({ profiles: [{ id: "moved", name: "Moved", dir: home }] }));
  try {
    for (const path of ["p/0a.jsonl", "p/0a/tool-results/x.txt"]) assert.equal(canHoldKeys(join(far, path)), true, path);
    for (const path of ["p/memory/MEMORY.md", "p/0a/tool-results/x.png"]) assert.equal(canHoldKeys(join(far, path)), false, path);
    assert.equal(canHoldKeys(join(home, "CLAUDE.md")), false, "what is not in the folder behind the link stays open");
    assert.deepEqual([isNote(join(home, "projects/p/memory/a.md")), isNote(join(far, "p/memory/a.md")), isNote(join(far, "p/other/a.md"))], [true, true, false]);
  } finally { writeFileSync(profilesFile, was); }
});

test("a file is closed by its name, or by the real path behind its link", () => {
  const plain = join(HOME, "a/notes.md"), keys = join(HOME, "a/.netrc");
  assert.deepEqual([closed(keys, plain), closed(plain, keys), closed(keys, null), closed(plain, plain), closed(plain, null)], [true, true, true, false, false]);
});

test("a folder of Claude Code with another name, and one behind a link", () => {
  const work = mkdtempSync(join(tmpdir(), "work-claude-")), far = mkdtempSync(join(tmpdir(), "far-")), link = join(far, "link");
  mkdirSync(join(far, "real")); symlinkSync(join(far, "real"), link);
  const profilesFile = join(DIR, "profiles.json"), was = readFileSync(profilesFile, "utf8");
  writeFileSync(profilesFile, JSON.stringify({ profiles: [{ id: "work", name: "Work", dir: work }, { id: "linked", name: "Linked", dir: link }] }));
  try {
    for (const path of [join(work, "settings.json"), join(work, "projects/p/0a.jsonl"), join(work, "file-history/0a/1b"), join(work, "shell-snapshots/x.sh"), join(work, "session-env/x"), join(work, "projects/p/0a/tool-results/x.json"), join(far, "real/settings.json")]) assert.equal(canHoldKeys(path), true, path);
    for (const path of [join(work, "CLAUDE.md"), join(work, "projects/p/memory/MEMORY.md"), join(work, "projects/p/0a/tool-results/x.png")]) assert.equal(canHoldKeys(path), false, path);
  } finally { writeFileSync(profilesFile, was); }
});

test("the notes of Claude are in a folder of Claude Code, and a project can have such a path too", () => {
  for (const home of [".claude", ".claude-acme"]) assert.equal(isNote(join(HOME, home, "projects/p/memory/a.md")), true, home);
  for (const path of ["projects/app/memory/cache.ts", "dev/projects/app/memory/a.md", ".claude/memory/a.md", ".claude/projects/p/a.md"]) assert.equal(isNote(join(HOME, path)), false, path);
});

test("the Changes view keeps the short list, so a review still shows these", () => {
  assert.deepEqual(["a/.npmrc", "a/main.tfvars", "a/.env", "a/x.pem", "a/.env.example"].map(isSecret), [false, false, true, true, false]);
});
