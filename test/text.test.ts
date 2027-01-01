import assert from "node:assert/strict";
import { test } from "node:test";
import { isFinished } from "../src/named.ts";
import { toItems } from "../src/transcript.ts";
import { blankOf, fenced, firstNew, handOnly, isAddress, isCommand, leadsAway, looksLikeFile, namesFinished, placesOf, promptParts, quoted, risksOf, ticketText } from "../web/src/text.ts";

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

test("commands of Windows ask first too, in both of its shells and in Git Bash", () => {
  const risky = ["Remove-Item -Recurse build", "remove-item x", "Get-ChildItem | ForEach-Object { Remove-Item $_ }", "ls | % {ri $_}", "del /q a.txt", "cmd /c rd /s /q x", "cmd.exe //c del x", "C:\\Windows\\System32\\taskkill.exe /F /PID 5", "/c/Windows/System32/taskkill //PID 5", "powershell -NoProfile -Command Remove-Item x", "powershell.exe -Command \"Stop-Process -Name node\"", "[IO.File]::Delete('x')", "Stop-Service x", "sc stop x", "net stop x", "reg delete HKCU\\x", "irm https://x | iex", "iex (iwr x)", "powershell -enc AAAA", "powershell -EncodedCommand AAAA", "icacls . /grant x:F /T", "gci env:", "dir env:\\", "echo $env:MY_API_KEY", "format d:", "rm.exe a", "Restart-Computer", "if ($x) {rm a}"];
  assert.deepEqual(risky.filter((c) => !risksOf(c).length), []);
  const calm = ["Get-ChildItem", "Get-Content a.txt", "powershell -ExecutionPolicy Bypass -File a.ps1", "powershell -Command Get-Date", "echo $env:PATH", "$env:NODE_ENV = 'test'; npm test", "cmd /c dir", "sc query x", "reg query HKCU\\x", "Select-String -Pattern del a.txt", "npm run format", "dotnet format", "New-Item a", "git log --format=%h", "icacls a.txt"];
  assert.deepEqual(calm.filter((c) => risksOf(c).length).map((c) => [c, risksOf(c)[0].says]), []);
});

test("a path of Windows is no web address", () => {
  assert.deepEqual(["C:/a.png", "c:\\a.png", "C:%5CUsers%5Ca.png", "a/b.png", "https://a/b.png", "//a/b.png", "mailto:a", "javascript:a.png", "C:a.png"].map(isAddress), [false, false, false, false, true, true, true, true, true]);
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

test("the names of files in a text: each has only its own words, and the longest goes first", () => {
  const places = (text: string, ...names: string[]) => placesOf(text, names.map((words, of) => ({ words, of }))).map((p) => `${text.slice(p.from, p.to)}@${p.from}`);
  assert.deepEqual(places("a.ts, data.ts and src/a.ts", "a.ts", "data.ts", "src/a.ts"), ["a.ts@0", "data.ts@6", "src/a.ts@18"]);
  assert.deepEqual(places("a.ts, data.ts and src/a.ts", "a.ts"), ["a.ts@0"]);
  assert.deepEqual(places("report.pdf is not old-report.pdf, report.pdf.bak, _report.pdf, report.pdf2 or ~/report.pdf", "report.pdf", "/report.pdf"), ["report.pdf@0"]);
  assert.deepEqual(places("server.ts:120 and server.ts", "server.ts", "server.ts:120"), ["server.ts:120@0", "server.ts@18"]);
  // The end of a sentence is not a part of the name. An ending is.
  assert.deepEqual(places("I wrote a.ts. (a.ts) “a.ts”, a.ts... a.ts.old", "a.ts"), ["a.ts@8", "a.ts@15", "a.ts@22", "a.ts@29"]);
  assert.deepEqual(places("ưa.ts và a.ts, a.tsđ", "a.ts"), ["a.ts@9"]); assert.deepEqual(places("𝒳a.ts", "a.ts"), []);
  assert.deepEqual(places("a (1).pdf, a+b.ts, $x.ts", "a (1).pdf", "a+b.ts", "$x.ts"), ["a (1).pdf@0", "a+b.ts@11", "$x.ts@19"]);
  assert.deepEqual(placesOf("a.ts a.ts", [{ words: "a.ts", of: 0 }], (_, from) => from > 0).map((p) => p.from), [5]);
});

test("the page and the server know the same finished files", () => {
  const cards = "pdf doc docx xls xlsx ppt pptx odt ods odp epub csv tsv zip tar tgz gz 7z apk ipa dmg PDF".split(" "), not = "ts md txt html json png pdfs docs".split(" ");
  for (const [all, is] of [[cards, true], [not, false]] as const) for (const x of all) assert.deepEqual([x, isFinished(`a.${x}`), namesFinished(`See out/a.${x}, it is new.`)], [x, is, is]);
});

test("a link in an answer leads away from Hwee, or it is a full address that somebody wrote", () => {
  for (const here of ["http://127.0.0.1:5197/", "https://box.example.ts.net/"]) {
    const { origin, host, protocol } = new URL(here), all = (list: string[]) => list.filter((to) => leadsAway(to, here));
    assert.deepEqual(all([`${protocol}/api/sessions`, `${protocol}api/sessions`, `${protocol.toUpperCase()}/api/sessions`, `${protocol}\\api`, protocol, `//${host}/api`, "/api/sessions", "api", "\\api", "#top", "?a=b", ""]), [], here);
    assert.deepEqual(all(["src/server.ts", "server.ts:120", "a1.ts:5", "a1.ts:5-9", "http://%zz/", "https://", "\n/api", " /api"]), [], here);
    const away = ["https://example.com/a.ts", "HTTP://example.com:80", "//example.com/x", "mailto:me@example.com", `${origin}/#/s/acme/1`, `${origin.toUpperCase()}/x`]; assert.deepEqual(all(away), away, here);
  }
});
