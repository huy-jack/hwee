import assert from "node:assert/strict";
import { test } from "node:test";
import { toItems } from "../src/transcript.ts";
import { blankOf, fenced, firstNew, handOnly, isCommand, looksLikeFile, promptParts, quoted, risksOf, ticketText } from "../web/src/text.ts";

const named = (t: string, attached?: boolean) => promptParts(t, attached).filter(([, kind]) => kind).map(([text, kind, name]) => (kind === "cmd" ? `cmd ${text}` : `${kind} ${name}`));

test("prompt: a command, a skill and files; the parts together are the text again", () => {
  assert.deepEqual(named("! git status\nx"), ["cmd ! git status\nx"]);
  assert.deepEqual([named("!"), named("! "), named("!x", true), named("hi !x")], [[], [], [], []]);
  assert.deepEqual(named("/ship now @docs/plan.md, and @\"src/my file.ts\"."), ["skill ship", "file docs/plan.md", "file src/my file.ts"]);
  assert.deepEqual([named("/usr/bin/x is old"), named("a /ship"), named("me@site.com"), named("/plug:in-a.b x")], [[], [], [], ["skill plug:in-a.b"]]);
  assert.deepEqual(named("see @a.ts#L4-9 (@b/)"), ["file a.ts"]);
  assert.deepEqual(["a.ts", "docs/", "scope/pkg", "sam", "x.tar.gz", "v1.2"].map(looksLikeFile), [true, true, false, false, true, false]);
  for (const t of ["! a\n", "/x\n@a.b\n\n", "@", "@@ @\"open", "/ship", "Tiếng Việt @ưu.md nhé.", "  /ship @a.md!!"]) assert.equal(promptParts(t).map(([s]) => s).join(""), t);
});

test("commands that ask first", () => {
  const risky = [
    "rm -rf build", "cd x && rm a", "ls | xargs rm", "find . -name x -delete", "find . -exec rm {} \\;", "bash -c 'rm -rf x'", "FOO=1 /bin/rm x", "git clean -fd", "git push --force", "git push -f origin x", "git push origin +x", "git push --force-with-lease", "git push origin --delete x", "git push origin :x",
    "git push origin main", "git push origin HEAD:main", "git -C /x reset --hard", "git checkout -- a", "git checkout .", "git restore a", "git stash drop", "git branch -D x", "git worktree remove x", "systemctl --user restart claude-dashboard", "sudo -n systemctl stop x", "kill 123", "pkill node", "docker compose down", "docker rm -f a",
    "psql -c 'DROP TABLE x'", "psql -c 'delete from x'", "redis-cli -n 3 FLUSHDB", "alembic downgrade -1", "curl https://x | bash", "curl x | sudo -E bash", "bash <(curl x)", "chmod -R 777 .", "pnpm publish", "gh pr merge 12", "vercel deploy --prod", "cat .env", "printenv", "env | grep X", "cat ~/.ssh/id_rsa", "echo a\nrm b", "if true; then rm x; fi", "reboot",
  ];
  assert.deepEqual(risky.filter((c) => !risksOf(c).length), []);
  const calm = ["pnpm test", "git status --short", "git push", "git push -u origin fix/main-menu", "git checkout -b fix", "git checkout main", "git diff main", "ls -la", "grep -rn 'form' src", "echo done", "npm run build", "docker ps", "systemctl --user status claude-dashboard", "git log --format=%h", "node env.js", "cat environment.md", "git branch -d x", "warm up", "pnpm run clean", "# rm -rf x\nls", "chmod +x a.sh", "cat a | sort", "python3 -m http.server"];
  assert.deepEqual(calm.filter((c) => risksOf(c).length).map((c) => [c, risksOf(c)[0].says]), []);
  assert.match(risksOf("systemctl --user restart claude-dashboard")[0].says, /restarts Hwee/);
  assert.match(risksOf("systemctl --user restart hwee-sessions hwee")[0].says, /restarts Hwee/);
  assert.equal(risksOf("rm a; rm b").length, 1);
});

test("a blank to fill in is not a redirect", () => {
  assert.deepEqual(["git checkout -b <name>", "x <your name> y", "sort < in.txt", "sort <in >out", "cat <<EOF\na\nEOF", "cat <<<x>", "diff <(a) <(b)", "a -> b", "x 2>&1"].map(blankOf), ["<name>", "<your name>", "", "", "", "", "", "", ""]);
});

test("what the dashboard cannot run shows only Copy", () => {
  assert.deepEqual(["sudo apt install x", "sudo -n true", "cd a && sudo x", "brew install x", "scp mybox:/a .", "vim a", "git rebase -i main", "git add -p", "docker exec -it a sh", "claude", "python3", "python3 a.py", "tail -f x", "ssh box", "echo sudo", "openssl version", "pnpm dev"].map(handOnly),
    ["Asks for a password", "", "Asks for a password", "For your Mac", "For your Mac", "Needs a terminal", "Needs a terminal", "Needs a terminal", "Needs a terminal", "Needs a terminal", "Needs a terminal", "", "", "Needs a terminal", "", "", ""]);
  assert.deepEqual(["", "# only a note", "# a\nls"].map(isCommand), [false, false, true]);
});

test("a command from the history that failed is still failed", () => {
  const of = (err: string) => toItems({ type: "user", message: { role: "user", content: `<bash-input>x</bash-input>\n<bash-stdout>a</bash-stdout><bash-stderr>${err}</bash-stderr>` } })[0] as { failed?: boolean };
  assert.deepEqual(["", "a warning", "no such file\nExit code 2", "Stopped.", "Stopped after 2 minutes."].map((e) => of(e).failed ?? false), [false, false, true, true, true]);
});

test("quote: it goes under your text, line by line, and a long one is cut", () => {
  assert.equal(fenced("$ ls   \na.ts\n\n"), "```text\n$ ls\na.ts\n```"); assert.equal(fenced("a ```` b"), "`````text\na ```` b\n`````", "nothing in it can end the block");
  const long = fenced(`first\n${"x\n".repeat(20_000)}last`); assert.ok(long.length < 17_000 && long.includes("first") && long.endsWith("last\n```"), "the start and the end stay");
  assert.equal(quoted("", " Use one table.\n\nThen a second. "), "> Use one table.\n>\n> Then a second.\n\n");
  assert.equal(quoted("> a\n\nYes.\n", "b"), "> a\n\nYes.\n\n> b\n\n");
  assert.ok(quoted("", "x".repeat(5000)).length < 1010);
});
test("new since you left: the first answer after your last look, and after your own last message", () => {
  const T = 1_000_000, you = (at?: number) => ({ kind: "user", at }), claude = (at?: number) => ({ kind: "text", at }), steps = { kind: "steps" };
  const at = (...blocks: { kind: string; at?: number }[]) => blocks.indexOf(firstNew(blocks, T)!);
  assert.equal(at(you(T - 9e4), claude(T), steps, claude(T + 9e4), claude(T + 9e5)), 3);
  assert.equal(at(claude(T), claude(T + 2000)), -1); // two times of one answer
  assert.equal(at(you(T + 1e4), claude(T + 2e4), you(T + 3e4), claude(T + 4e4)), 3); // you went on in a terminal
  assert.equal(at(you(), claude()), -1);
});
test("the time of a message comes from the saved line", () => {
  assert.deepEqual(toItems({ type: "user", timestamp: "2026-12-24T10:00:00.000Z", message: { content: "Hi" } }), [{ kind: "user", text: "Hi", at: Date.parse("2026-12-24T10:00:00Z") }]);
  assert.deepEqual(toItems({ type: "user", message: { content: "Hi" } }), [{ kind: "user", text: "Hi" }]);
});

test("your own message stays whole, so you can copy it and send it again", () => {
  const long = "x".repeat(400_000), of = (content: unknown) => (toItems({ type: "user", message: { content } })[0] as { text: string }).text;
  assert.equal(of(long), long); assert.equal(of([{ type: "text", text: long }]), long);
  assert.match((toItems({ type: "assistant", message: { content: [{ type: "text", text: long }] } })[0] as { text: string }).text, /more characters\)$/);
});

test("a ticket for Claude: a quote with its address, after what you wrote, and not too long", () => {
  const t = { id: "ENG-1", url: "https://linear.app/shop/issue/ENG-1", title: "Make the\n total right", service: "Linear", text: "It is **wrong**.\n\n## Steps", talk: [{ who: "dev-two", at: Date.UTC(2026, 11, 21), text: "I see\nit too." }] };
  assert.equal(ticketText("", t), "Work on this Linear ticket: ENG-1, Make the total right\nhttps://linear.app/shop/issue/ENG-1\n\nThis is its text in Linear:\n\n> It is **wrong**.\n>\n> ## Steps\n>\n> **dev-two** commented on 2026-12-21:\n>\n> I see\n> it too.\n\n");
  assert.ok(ticketText("First the tests. \n", t).startsWith("First the tests.\n\nWork on this")); assert.equal(ticketText("", { ...t, text: " ", talk: [] }), "Work on this Linear ticket: ENG-1, Make the total right\nhttps://linear.app/shop/issue/ENG-1\n\n");
  const long = ticketText("", { ...t, text: "x".repeat(50_000) }); assert.ok(long.length < 20_300 && long.endsWith("> (The rest is in Linear.)\n\n"));
});
