/* Which shell commands can do harm. The page asks before it runs one, and the page service gives a notification no Allow button for one. The sessions do not load this file. */

/** Where a command name can stand: at the start, after ; & | ( or a quote, or after a word like xargs. Then VAR=x and a folder. The two shells of Windows too. */
export const START = String.raw`(?:^|[;&|({\n"'\x60]|\b(?:xargs|sudo|then|do|else|exec|time|nohup|env|timeout\s+\S+|(?:powershell|pwsh)(?:\.exe)?|cmd(?:\.exe)?\s+\/{1,2}[ck])(?:\s+-\S+)*\s)\s*(?:\w+=\S*\s+)*(?:[~\w.:\\/-]*[\\/])?`;
export const runs = (names: string, rest = "") => new RegExp(`${START}(?:${names})(?:\\.exe)?(?=\\s|$|;|\\)|\\})${rest}`, "im");
export const LINE = String.raw`[^\n;&|]*`;
/** [what it looks for, what it does, the word on the button] */
const RISKS: [RegExp, string, string][] = [
  [/\bsystemctl\b[^\n;&|]*\b(?:stop|restart|kill|disable)\b[^\n;&|]*\b(?:claude-dashboard|hwee)\b/i, "It stops or restarts Hwee. All its open sessions close for a moment.", "stop it"],
  [runs("rm|rmdir|unlink|shred|dd|mkfs\\S*|Remove-Item|ri|rd|del|erase|Clear-Content|clc|Clear-RecycleBin|Format-Volume|format\\s+[a-z]:|diskpart"), "It deletes or overwrites files. They do not come back.", "delete"],
  [/\[(?:System\.)?IO\.(?:File|Directory)\]::Delete\(/i, "It deletes or overwrites files. They do not come back.", "delete"],
  [new RegExp(`${runs("find").source}${LINE}\\s-delete\\b`, "im"), "It deletes files. They do not come back.", "delete"],
  [runs("git", `${LINE}\\sclean\\b`), "It deletes files that Git does not keep.", "delete"],
  [runs("git", `${LINE}\\spush\\b${LINE}\\s(?:-f|--force\\S*|\\+\\S+)(?=\\s|$)`), "It overwrites the branch that everybody shares.", "overwrite"],
  [runs("git", `${LINE}\\spush\\b${LINE}\\s(?:-d|--delete|:\\S+)(?=\\s|$)`), "It deletes a branch that everybody shares.", "delete"],
  [runs("git", `${LINE}\\spush\\b${LINE}\\s(?:\\S+:)?(?:main|master)(?=\\s|$)`), "It pushes to the main branch.", "push"],
  [runs("git", `${LINE}\\s(?:reset\\b${LINE}--hard|checkout\\s+(?:${LINE}\\s)?(?:--|\\.)(?=\\s|$)|restore\\b|stash\\s+(?:drop|clear)|worktree\\s+remove)`), "It throws away work that is not saved in Git.", "throw away"],
  [/\bgit\b[^\n;&|]*\sbranch\b[^\n;&|]*\s-D\b/, "It deletes a branch, also when its work is nowhere else.", "delete"], // -d is safe: Git refuses
  [runs("systemctl|service", `${LINE}\\s(?:stop|restart|kill|disable)\\b`), "It stops or restarts a service.", "stop it"],
  [runs("Stop-Service|spsv|Restart-Service|Suspend-Service|Set-Service|(?:net|sc)(?:\\.exe)?\\s+(?:stop|delete|pause)"), "It stops or restarts a service.", "stop it"],
  [runs("reg(?:\\.exe)?\\s+delete|Remove-ItemProperty|rp"), "It deletes settings of Windows. They do not come back.", "delete"],
  [runs("kill|pkill|killall|shutdown|reboot|poweroff|Stop-Process|spps|taskkill|Stop-Computer|Restart-Computer"), "It stops programs that run now.", "stop them"],
  [runs("docker|docker-compose|podman", `${LINE}\\s(?:stop|rm|rmi|kill|down|restart|prune)\\b`), "It stops or deletes containers.", "stop them"],
  [/\b(?:drop\s+(?:table|database|schema|column|index)|truncate\s+(?:table\s+)?\w|delete\s+from|flushall|flushdb|dropdb)\b/i, "It deletes data in a database.", "delete"],
  [/\balembic\b[^\n;&|]*\bdowngrade\b/i, "It takes a database step back, and that can delete data.", "go back"],
  [/\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:ba|z|da)?sh\b|\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)/i, "It runs a script from another place, and you do not see that script here.", "trust it"],
  [runs("iex|Invoke-Expression"), "It runs a script from another place, and you do not see that script here.", "trust it"],
  [/\b(?:powershell|pwsh)(?:\.exe)?\b[^\n;&|]*\s-e(?:c|nc\w*)?\s/i, "It runs a command in a form that nobody can read.", "trust it"],
  [runs("icacls|takeown", `${LINE}\\s\\/{1,2}[tr](?=\\s|$)`), "It changes who can use many files.", "change them"],
  [runs("chmod|chown", `${LINE}\\s(?:-\\w*R\\w*|--recursive)\\b`), "It changes who can use many files.", "change them"],
  [runs("npm|pnpm|yarn|bun|nub", `${LINE}\\spublish\\b`), "It publishes a package for everybody.", "publish"],
  [runs("gh", `\\s+(?:pr\\s+merge|repo\\s+delete|release\\s+(?:create|delete))\\b`), "It changes something on GitHub that other people use.", "do it"],
  [runs("vercel", `${LINE}--prod\\b`), "It puts a new version on the live site.", "publish"],
  [new RegExp(`${runs("printenv").source}|${START}env\\s*(?:$|[|;&>\\n])|\\.env(?:\\.\\w+)?(?=\\s|$|["'])|\\bid_(?:rsa|ed25519)\\b|\\.pem\\b|\\bcredentials?\\b|\\bpgpass\\b|\\benv:(?:\\s|$|[\\\\/|;*"']|\\w*(?:key|token|secret|passw))`, "im"), "It can show a password or a key, and Claude reads the output.", "show it"],
];
/** What can go wrong, in words. An empty list only means that no word of the list is in it. */
export const risksOf = (command: string) => RISKS.filter(([re]) => re.test(command)).map(([, says, verb]) => ({ says, verb })).filter((r, i, all) => all.findIndex((x) => x.says === r.says) === i);
