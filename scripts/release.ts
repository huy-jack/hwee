/**
 * Makes a release: `npm run release 1.2.3`. It asks before each step that other people can see.
 *   --notes=<file>   what is new, as Markdown. Without it: the title of each commit since the last release
 *   --push           pushes without a question, for a run without a terminal
 *   --publish        the same for the release on GitHub
 * Everything is tested and built in a fresh clone of the commit, so a file that is only in your folder cannot hide a mistake.
 * Run it again after a stop, with the same number: it goes on where it was. What was tested is not tested again.
 * `git config hwee.signkey <file>`: the key that signs a release, made once with `npm run release:key`. Without a signature no Hwee takes the update.
 * `git config hwee.ghconfig <folder>`: the login of gh that owns the repo, when it is not the normal one.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { KEYS } from "../src/release-key.ts";
import { EXTENSION, isHigher, openRelease, type Release } from "../src/release.ts";
import { privateWords } from "./private.ts";

class Stop extends Error {}
const ROOT = join(import.meta.dirname, ".."), KEEP = join(ROOT, "out/release"), DONE = join(KEEP, "tested.json");
const say = (text: string) => console.log(text);
const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const setting = (name: string) => { try { return git("config", "--get", name); } catch { return ""; } };
const shaOf = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const versionIn = (text: string) => String(JSON.parse(text).version);

const { positionals: [version = ""], values: flags } = parseArgs({ allowPositionals: true, options: { notes: { type: "string" }, push: { type: "boolean" }, publish: { type: "boolean" } } });
const env = { ...process.env, ...(setting("hwee.ghconfig") && { GH_CONFIG_DIR: setting("hwee.ghconfig") }) };
const gh = (...args: string[]) => execFileSync("gh", args, { cwd: ROOT, encoding: "utf8", env }).trim();

/** One command in the clone. Its text shows only when it fails. */
function step(name: string, cwd: string, command: string, ...args: string[]): Promise<void> {
  const from = Date.now();
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (d: string) => { text += d; });
    child.on("error", fail).on("close", (code) => {
      if (code) return fail(new Stop(`${name} failed:\n\n${text.trim().slice(-4_000)}`));
      say(`  ok    ${name} (${Math.round((Date.now() - from) / 1000)} s)`); done();
    });
  });
}
/** All of them end before the first failure is told, so none runs on in a folder that is gone. */
async function together(...all: Promise<void>[]): Promise<void> {
  const failed = (await Promise.allSettled(all)).filter((r) => r.status === "rejected");
  if (failed.length) throw new Stop(failed.map((r) => (r.reason as Error).message).join("\n\n"));
}
async function agree(question: string, flag: boolean | undefined, name: string): Promise<void> {
  if (flag) return;
  if (!process.stdin.isTTY) throw new Stop(`Stopped before this step: ${question}\nRun it again with --${name} to go on.`);
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try { if (!/^y(es)?$/i.test((await io.question(`\n${question} [no] `)).trim())) throw new Stop("Stopped. Run it again with the same number to go on."); } finally { io.close(); }
}

async function main(): Promise<void> {
  const now = versionIn(readFileSync(join(ROOT, "package.json"), "utf8")), tag = `v${version}`, name = `hwee-${version}.tgz`;
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Stop(`Give the new number, for example: npm run release ${now.replace(/\d+$/, (n) => String(Number(n) + 1))}`);

  say("1. Look");
  if (Number(process.versions.node.split(".")[0]) < 24) throw new Stop(`Node.js 24 or newer is needed. This is ${process.version}. Run: nvm use 24`);
  const repo = git("remote", "get-url", "origin").match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (!repo) throw new Stop("The origin of this folder is not on GitHub.");
  const [, owner, project] = repo, where = `${owner}/${project}`;
  if (git("branch", "--show-current") !== "main") throw new Stop("Go to the branch main first.");
  if (git("status", "--porcelain")) throw new Stop("There are changes that are not committed. Commit them first.");
  if (!setting("hwee.privatewords")) throw new Stop("The list of private words is not set: git config hwee.privatewords <file>");
  if (!setting("hwee.signkey")) throw new Stop("There is no key to sign the release. Make one: npm run release:key");
  if (!KEYS.length) throw new Stop("src/release-key.ts has no key, so no Hwee would trust this release. Make one: npm run release:key");
  const key = createPrivateKey(readFileSync(setting("hwee.signkey")));
  const user = gh("api", "user", "--jq", ".login");
  if (user !== owner) throw new Stop(`gh is logged in as ${user}, but the repo belongs to ${owner}. Set the right login: git config hwee.ghconfig <folder>`);
  git("fetch", "--quiet", "--tags", "origin");
  if (git("rev-list", "--count", "HEAD..origin/main") !== "0") throw new Stop("GitHub has commits that are not here. Get them first: git pull --rebase");
  if (git("tag", "--list", tag)) throw new Stop(`${tag} is there already. Never replace a release: take a new number.`);
  const last = git("tag", "--list", "v*", "--sort=-v:refname").split("\n")[0];
  if (last && !isHigher(version, last.slice(1))) throw new Stop(`${version} is not higher than the last release, ${last}.`);
  // Nothing updates the extension by itself. Its number is all that tells a user about a new one.
  const card = "extension/public/manifest.json", before = last ? spawnSync("git", ["show", `${last}:${card}`], { cwd: ROOT, encoding: "utf8" }).stdout : "", chrome = versionIn(readFileSync(join(ROOT, card), "utf8"));
  if (before && git("diff", "--name-only", last, "HEAD", "--", "extension", "scripts/extension.ts") && !isHigher(chrome, versionIn(before))) throw new Stop(`The extension changed since ${last}, and its number is still ${chrome}. Make it higher in ${card} and in src/chromes.ts.`);
  const notes = flags.notes ? readFileSync(flags.notes, "utf8").trim() : git("log", "--reverse", "--format=- %s", last ? `${last}..HEAD` : "HEAD").split("\n").filter((l) => l !== `- Hwee ${version}`).join("\n");
  if (!notes) throw new Stop(`Nothing changed since ${last}.`);
  const words = privateWords(notes);
  if (words.length) throw new Stop(`Private words in the text of the release: ${words.join(", ")}`);
  say(`  ok    ${last || "no release"} -> ${tag}, for ${where}`);

  say("2. Version");
  if (now === version) say("  ok    has this number already");
  else {
    const guides = ["README.md", "README.vi.md"].map((guide) => {
      const text = readFileSync(join(ROOT, guide), "utf8"), next = text.replaceAll(`/v${now}/`, `/${tag}/`).replaceAll(`hwee-${now}.tgz`, name);
      if (next === text) throw new Stop(`${guide} does not name hwee-${now}.tgz, so it would show an old file.`);
      return [guide, next] as const;
    });
    execFileSync("npm", ["version", version, "--no-git-tag-version", "--ignore-scripts"], { cwd: ROOT, stdio: "ignore" });
    for (const [guide, next] of guides) writeFileSync(join(ROOT, guide), next);
    git("commit", "--quiet", "-m", `Hwee ${version}`, "--", "package.json", "package-lock.json", ...guides.map(([guide]) => guide));
    say("  ok    committed here, not pushed");
  }
  const commit = git("rev-parse", "HEAD"), file = join(KEEP, name), extension = join(KEEP, EXTENSION);

  say("3. Test and build, in a fresh clone");
  const tested = existsSync(DONE) ? JSON.parse(readFileSync(DONE, "utf8")) as { commit: string; sha: string; extensionSha: string; build: { part: string; unit: string } } : null;
  let build = tested?.build;
  if (build && tested?.commit === commit && existsSync(file) && shaOf(readFileSync(file)) === tested.sha && existsSync(extension) && shaOf(readFileSync(extension)) === tested.extensionSha) say("  ok    this commit was tested and built before");
  else {
    const temp = mkdtempSync(join(tmpdir(), "hwee-release-")), clone = join(temp, "hwee");
    try {
      execFileSync("git", ["clone", "--quiet", ROOT, clone]);
      const at = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { encoding: "utf8" }).trim();
      at("config", "hwee.privatewords", setting("hwee.privatewords"));
      if (at("rev-parse", "HEAD") !== commit) throw new Stop("The clone has another commit.");
      await step("packages", clone, "npm", "ci");
      // Only what a user gets. A known serious hole in one of those stops the release: an update of that package comes first.
      await step("known holes", clone, "npm", "audit", "--omit=dev", "--audit-level=high");
      await together(step("types", clone, "npm", "run", "check"), step("tests", clone, "npm", "test"));
      const page = (size: string) => step(`page, ${size}`, clone, process.execPath, "page-check/run.ts", "--new", `--size=${size}`, `--out=${join(temp, size)}`);
      await together(page("desktop"), page("phone"));
      await step("file", clone, "npm", "run", "package");
      const made = readFileSync(join(clone, "out", name));
      rmSync(KEEP, { recursive: true, force: true }); mkdirSync(KEEP, { recursive: true });
      copyFileSync(join(clone, "out", name), file); copyFileSync(join(clone, "out", EXTENSION), extension);
      build = JSON.parse(readFileSync(join(clone, "out/package/app/build.json"), "utf8")) as { part: string; unit: string };
      writeFileSync(DONE, JSON.stringify({ commit, sha: shaOf(made), extensionSha: shaOf(readFileSync(extension)), build }));
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  const sha = shaOf(readFileSync(file));
  say(`  ${file}\n  sha256 ${sha}`);

  say("4. Push");
  if (git("rev-parse", "origin/main") === commit) say("  ok    is on GitHub already");
  else {
    say(git("log", "--reverse", "--format=%h %s", "origin/main..HEAD").replace(/^/gm, "  "));
    await agree(`Push these commits to ${where}?`, flags.push, "push");
    try { execFileSync("git", ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", "push", "--quiet", "origin", `${commit}:refs/heads/main`], { cwd: ROOT, env, stdio: "inherit" }); } catch { throw new Stop("The push did not work. The reason is above. Nothing is public."); }
    say("  ok    pushed");
  }

  say("5. Release");
  say(notes.replace(/^/gm, "  | "));
  await agree(`Publish Hwee ${version} on ${where} with this text?`, flags.publish, "publish");
  const text = join(KEEP, "notes.md"), latest = join(KEEP, "latest.json"), engines = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).engines.node;
  writeFileSync(text, `${notes}\n`);
  // What the page of every Hwee reads. It is signed as text, so nothing about its form can change the result.
  const signed = JSON.stringify({ version, date: new Date().toISOString(), size: statSync(file).size, sha256: sha, node: parseInt(engines.replace(/\D+/, "")), notes, part: build.part, unit: build.unit } satisfies Release);
  writeFileSync(latest, JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), key).toString("base64") }));
  try { openRelease(readFileSync(latest, "utf8")); } catch (e) { throw new Stop(`The signature does not fit a key in src/release-key.ts. Nothing is published. ${(e as Error).message}`); }
  try { say(`  ok    ${gh("release", "create", tag, file, extension, latest, "--repo", where, "--target", commit, "--title", `Hwee ${version}`, "--notes-file", text)}`); }
  catch { throw new Stop(`GitHub did not make the release. The reason is above. Look if a part of it is there before you run this again: https://github.com/${where}/releases`); }

  say("6. Compare the public files");
  const page = `https://github.com/${where}/releases/download/${tag}`, url = `${page}/${name}`;
  for (const [at, want] of [[url, sha], [`${page}/${EXTENSION}`, shaOf(readFileSync(extension))]]) {
    let got = "";
    for (let i = 0; i < 10 && got !== want; i++) {
      if (i) await new Promise((r) => setTimeout(r, 3_000));
      got = await fetch(at, { signal: AbortSignal.timeout(60_000) }).then(async (r) => (r.ok ? shaOf(new Uint8Array(await r.arrayBuffer())) : `answer ${r.status}`), (e: Error) => e.message);
    }
    if (got !== want) throw new Stop(`Hwee ${version} is public, but a file there is not the one from here (${got}). Look at it: ${at}`);
  }
  const wants = readFileSync(latest, "utf8"); let info = "";
  for (let i = 0; i < 10 && info !== wants; i++) {
    if (i) await new Promise((r) => setTimeout(r, 3_000));
    info = await fetch(`https://github.com/${where}/releases/latest/download/latest.json`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.text(), () => "");
  }
  if (info !== wants) throw new Stop(`Hwee ${version} is public, but GitHub does not give its latest.json yet, so no Hwee sees the update. Look at it: https://github.com/${where}/releases/latest`);
  say("  ok    the same\n");
  say(`Hwee ${version} is out. To run it on this computer: Settings, Updates on the page. Or:\n\n  npm install -g ${url}\n  hwee update`);
}
try { await main(); } catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error(`\n${e.message}`); process.exitCode = 1;
}
