# Files in the answer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every file that Claude names or writes opens in Hwee and downloads with a tap, on a phone, a tablet and a computer, without a new way to a private file.

**Architecture:** the server reads the saved conversation and makes one list for each session: which files Claude named or wrote, and which written name means which file. The page never searches for names itself: it gets the exact spelling of each name and turns those words into links and cards. Opening and downloading send an ID, and the server makes the list again, checks the four safety rules, and opens the file once.

**Tech Stack:** Node 24, TypeScript, React 19, node:test, the page check with Playwright. One new package: `pdfjs-dist` 6.5.438, exact version.

**Spec:** `docs/superpowers/specs/2026-12-28-files-in-the-answer-design.md`

## Global Constraints

- Branch `files`, a worktree of its own. Run `npm ci` there first. Never start, stop or update the live Hwee on port 5197.
- The page policy in `src/static.ts` (`RULES`) does not change by one letter. If something needs it looser, stop and ask the user.
- The page sends an ID, never a path, to the new routes. An ID counts only when it is in the list of that session, made again at that request.
- Of the new server code, only `src/live.ts` (the rule for Claude) belongs to the session service. The new files must not be loaded by `host.ts`.
- Numbers: 4 cards, 5 show all; table 1,000 rows; text 1,000,000 bytes whole, else the first and last 500,000; a named line is searched in the first 100,000,000 bytes; share sheet up to 100,000,000 bytes; the page waits at most 300 ms.
- Text in learner English, short sentences, no em-dash. Buttons at least 44 px high on a phone. No inline `style` in HTML text.
- Comments explain why, in the style of the file around them. Icons only from Lucide, through `web/src/icons.tsx`.
- Tests that need a key file make one with made-up content in a temporary folder. Never read a real one.
- Each commit message is one sentence that says what is different now, as in `git log`.

## Review Focus

- The last answer is on the page before it is in the saved file: its links and cards come a moment later, without a reload (Task 5).
- A script makes the same PDF again while you read it: parts of two versions never mix. You are told that the file changed (Task 3).
- One name is inside another, such as `a.ts` and `data.ts`, or `report.pdf` and `old-report.pdf`: each links only its own words (Tasks 2 and 5).
- A name with spaces, Vietnamese letters, brackets, a quote or a `%`: it opens, and the download keeps the name (Tasks 2 and 3).
- A JSON file of 1 MB on a single line: the view opens in under a second and stays usable (Task 6).

## Files

| File | What it is for |
|---|---|
| `src/secrets.ts` (new) | Which paths can hold keys |
| `src/named.ts` (new) | What a conversation says about files: names in texts, files written |
| `src/files.ts` (new) | The list of a session, and the checked opening of one file |
| `src/filetext.ts` (new) | The text of a file for the page, in parts |
| `src/media.ts` | Its sending in parts becomes usable for every file |
| `src/results.ts`, `src/extras.ts`, `server.ts` | The book, rule 3 for the old routes, the new routes |
| `web/src/cards.tsx` (new) | Links and cards in an answer |
| `web/src/reader.tsx` (new) | The view of one file: text, table, Markdown |
| `web/src/pdf.tsx` (new) | The PDF reader, loaded only when needed |
| `web/src/made.tsx` (new) | The panel "Files" |

---

### Task 1: Files that can hold keys

**Files:**
- Create: `src/secrets.ts`
- Modify: `src/work.ts:85-86`, `src/bitbucket.ts:5` (import `isSecret` from the new place), `src/extras.ts:103-127`, `src/media.ts` (`findMedia`), `server.ts` (the routes `/api/doc`, `/api/image`, `/api/media`)
- Test: `test/secrets.test.ts`, `test/media.test.ts`

**Interfaces:**
- Produces: `isSecret(path: string): boolean`, moved unchanged from `src/work.ts`. `canHoldKeys(full: string): boolean`, for a full path: `isSecret` or the longer list of the spec. `KEYS_SAY = "This file can hold keys, so Hwee does not show it."`
- `readDoc`, `findImage` and `findMedia` can also return `"keys"`. The server answers it with 403 and `KEYS_SAY`.

- [ ] **Step 1: Write the failing test** `test/secrets.test.ts`. Two tables, each path under `HOME`, and one loop for each:

```ts
const refused = [".env", "a/.env.local", "a/prod.env", "a/.envrc", "a/secrets.yaml", "a/id_rsa_work", "a/x.pem", "a/x.jks", "a/x.p8", "a/x.kdbx", "a/x.ppk", "a/main.tfvars", "a/x.tfstate", "a/my-service-account-1.json", "a/my_service_account.json", ".claude.json", "a/.mcp.json", ".netrc", "a/.npmrc", ".pypirc", ".pgpass", ".git-credentials", "a/.htpasswd", "a/credentials", "a/credentials.json", "a/.credentials.json", "a/auth.json", ".bash_history", ".psql_history", ".ssh/config", ".gnupg/x", ".aws/config", ".kube/config", ".docker/config.json", ".config/gcloud/x.db", ".config/gh/hosts.yml", ".mozilla/x", ".config/google-chrome/Default/Cookies", ".claude/settings.json", ".claude-acme/settings.local.json", ".claude/projects/p/0a.jsonl"];
const open = ["a/.env.example", "a/.env.sample", "a/credentials.json.example", "a/id_rsa.pub", ".ssh/id_ed25519.pub", "a/environment.ts", "a/keyboard.key.ts", "a/authors.json", "a/settings.json", ".claude/CLAUDE.md", ".claude/projects/p/memory/MEMORY.md", "a/report.pdf", "a/history.md"];
```

  Also refused: `/proc/self/environ`, `/sys/x`, `join(DIR, "profiles.json")`, `join(PROFILES, "x/Cookies")`. `isSecret("a/.npmrc")` and `isSecret("a/main.tfvars")` stay `false`, so a pull request still shows them.

- [ ] **Step 2: Run it.** `node --test test/secrets.test.ts`. Expected: FAIL, the module is missing.
- [ ] **Step 3: Write `src/secrets.ts`.** `DIR` comes from `src/paths.ts`, `PROFILES` from `src/own.ts`. All patterns ignore the case, because a Mac does too. A folder of the list counts anywhere in the path. `.example`, `.sample` and `.template` at the end always win.
- [ ] **Step 4: Rule 3 in the old routes.** Check both `full` and `real`. Test in `test/media.test.ts`: a `.md`, a `.png` and an `.mp4` inside a folder `.ssh` give `"keys"`, and so does a `notes.md` that is a link to a Markdown file in there.
- [ ] **Step 5: Run** `npm run check && node --test test/secrets.test.ts test/media.test.ts test/unit.test.ts test/pulls.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit:** "Files that can hold keys never open, also by the routes for Markdown and pictures".

### Task 2: What a conversation says about files

**Files:**
- Create: `src/named.ts`
- Modify: `src/results.ts` (`Book` gets `told: ToldFiles`; `take` also parses a line when `namesFiles(line, book.told)` says so)
- Test: `test/named.test.ts`

**Interfaces:**
- Produces:

```ts
/** `as`: letter for letter as it stands in the text, with its line. `block`: in a code block of only full paths. */
export type Spelled = { as: string; path: string; line: number; block: boolean };
export type SaidFiles = { uuid: string; cwd: string; at: number; turn: number; ends: boolean; names: Spelled[] };
export type ToldFiles = { turns: number[]; says: SaidFiles[]; wrote: Map<string, number>; paths: Map<string, Set<string>>; made: Map<string, Set<string>>; waits: Map<string, string>; last: string };
export const emptyTold: () => ToldFiles;
export function namesIn(text: string): Spelled[];
export function namesFiles(line: Buffer, told: ToldFiles): boolean;
export function tellFiles(told: ToldFiles, line: any): void;
export const isFinished: (path: string) => boolean;
```

- `turns`: the time of each message of the user, found as `see` in `src/seen.ts` finds it. `turn` is the place in it. `paths`: by file name, full paths from the input of Read, Write, Edit, NotebookEdit and from texts of Claude. `made`: the same from the text of commands, only for finished files. `wrote`: full path and time, only after the call succeeded. `waits`: calls to write without an answer yet. `last`: the uuid of the last text of Claude.
- `isFinished`: `pdf doc docx xls xlsx ppt pptx odt ods odp epub csv tsv zip tar tgz gz 7z apk ipa dmg`.

- [ ] **Step 1: Write the failing tests** for `namesIn`. Compare `[as, path, line]`:

```ts
"See server.ts:120, `src/a.ts:5-9` and web/x.tsx#L7." // ["server.ts:120","server.ts",120] ["src/a.ts:5-9","src/a.ts",5] ["web/x.tsx#L7","web/x.tsx",7]
"`Dockerfile` and Dockerfile, bin/hwee, `/x/my notes.txt`" // Dockerfile once, bin/hwee, /x/my notes.txt
"[the report](</x/báo cáo (1).pdf>) and [b](c%20d.csv)" // as: the address as written; path: /x/báo cáo (1).pdf, c d.csv
"https://e.com/a.ts mailto:a@b.co @types/node 1.30.0 e.g. and/or 24/7" // nothing
"a.png and v.mp4" // nothing: src/gallery.ts has them
"data.ts then a.ts" // both, each once
```

  A fenced block with only `/x/a.pdf` and `~/b.csv` on its lines gives both with `block: true`. A block with one more line of another kind gives nothing.

- [ ] **Step 2: Write the failing tests** for `tellFiles`, with `talk()` from `scripts/made-up-talk.ts` and `bookOf`:
  - `Write` with a good result is in `wrote`. With `is_error: true`, or without a result yet, it is not. The same for `Edit` and `NotebookEdit` (`notebook_path`).
  - `Read` gives `paths`, never `wrote`. A command `node make.ts /x/out/r.pdf /x/a.ts` gives `made` for `r.pdf` and nothing for `a.ts`. The output of a command gives nothing.
  - Nothing comes from a line with `isSidechain: true`, nor from your own message.
  - A second read of a longer file goes on where it stopped, and `last` is the newest uuid.
- [ ] **Step 3: Run** `node --test test/named.test.ts`. Expected: FAIL.
- [ ] **Step 4: Write `src/named.ts` and join it to the book.** `namesFiles` is only a quick look at bytes: a text of Claude, one of the four file tools, a command with a finished file, or a result with an ID in `waits`. A name must have a slash, an ending that starts with a letter, or code marks around it. The list may be too long: Task 3 drops what is no file.
- [ ] **Step 5: Measure.** Write a script in the scratchpad that times `bookOnce` on the largest conversation in `~/.claude*/projects`, on `main` and on this branch, three times each. Expected: at most 0.5 s more in the middle case. If it is more, narrow `namesFiles`.
- [ ] **Step 6: Run** `npm run check && node --test test/named.test.ts test/results.test.ts test/gallery.test.ts`. Expected: PASS.
- [ ] **Step 7: Commit:** "Hwee knows which files Claude named or wrote in a conversation".

### Task 3: The list, the checked file and the download

**Files:**
- Create: `src/files.ts`
- Modify: `src/media.ts` (`sendMedia` uses the new `sendParts`), `server.ts`
- Test: `test/files.test.ts`, `test/public.test.ts`

**Interfaces:**
- Consumes: Task 1 `canHoldKeys`, `KEYS_SAY`; Task 2 `ToldFiles`, `isFinished`.
- Produces:

```ts
export type SessionFile = { id: string; name: string; /** Full. */ path: string; size: number; changed: number; /** When Claude last named or wrote it. */ at: number; group: "finished" | "document" | "other"; view: "pdf" | "table" | "markdown" | "text" | "none" };
/** `state`: "keys" and "gone" have no file behind them. `card`: it shows as a card below this text. `later`: it changed after the next message of the user. */
export type NamedFile = { as: string; path: string; line: number; block: boolean; state: "file" | "choose" | "gone" | "keys"; ids: string[]; card: boolean; later: boolean };
export type SessionFiles = { /** Only what is there and may open. The newest first. */ files: SessionFile[]; named: Record<string, NamedFile[]>; last: string; /** False at the public address. */ open: boolean };
export async function filesOf(transcript: string): Promise<Omit<SessionFiles, "open">>;
export type Opened = { handle: FileHandle; path: string; size: number; changed: number };
export async function openFileOf(transcript: string, id: string): Promise<Opened | "missing" | "keys" | "type">;
export function sendDownload(req: IncomingMessage, res: ServerResponse, file: Opened): void;
```

- `id`: the first 16 letters of the SHA-1 of the real path. `view` for a name that says nothing is `"text"`; Task 4 decides by the content.
- In `src/media.ts`: `sendParts(req, res, { type, size, changed, name }, from: (part?: { start: number; end: number }) => Readable, save: boolean): void`. It holds all of today's `sendMedia` after the look for the type.
- Routes, all `GET`, with `profile`: `/api/sessions/:id/files` gives `SessionFiles`. `/api/sessions/:id/download?file=ID&v=CHANGED` gives the bytes.

- [ ] **Step 1: Write the failing tests for the list** in `test/files.test.ts`, with `talk()`:
  - A name as written; a short name with one full path from a `Read`; with two, `state: "choose"` and two `ids`; `r.pdf` whose path is only in a command is found, `a.ts` whose path is only in a command is not in `named`.
  - `/x/gone.ts` is `"gone"`; `gone.ts` is not in `named`; `Node.js` is not in `named`.
  - A name with keys is `"keys"`, with no `ids`, and `files` does not have it.
  - `card` is true only for a finished file, in a text that ends a turn, once in that text. `later` follows the time of the next message.
  - Two spellings of one file have one `id`. A picture is not in `files`. A written file that no text names is in `files`.
- [ ] **Step 2: Write the failing tests for the safety rules** with `openFileOf`:
  - `"missing"`: a made-up ID, an ID of another conversation, a full path in place of an ID, a file only in an output, a file that was only read, a write that failed, a file that only the user named, a folder, a pipe made with `mkfifo` (the call returns within 1 s).
  - `"type"`: `report.pdf` that is a link to `customers.csv`. `"keys"`: `notes.txt` that is a link to a file in `.ssh`.
  - Swapped after the check: replace the file by a link to another one between `realpath` and the opening, with a test hook `openFileOf.between?: () => void`. Expected: `"missing"`.
- [ ] **Step 3: Write the failing tests for the download** with a small server, as in `test/media.test.ts`:
  - `x.html`, `x.svg` and `x.xyz`: `content-type: application/octet-stream`. `x.pdf`: `application/pdf`. All: `content-disposition` starts with `attachment`, `x-content-type-options: nosniff`, `content-security-policy: sandbox; default-src 'none'`, `cache-control: private, no-cache`.
  - The names `giá "tốt" (1)%.pdf` and `a\nb.csv` come back from `filename*` letter for letter, and no header has a line break.
  - A part, a part past the end (416), an empty file, an old `if-range`.
  - A made-up file of 700 MB (`truncate`): the memory of the process grows by less than 60 MB.
- [ ] **Step 4: Run** `node --test test/files.test.ts`. Expected: FAIL.
- [ ] **Step 5: Write `src/files.ts` and `sendParts`.** The order in `openFileOf`: find the ID in a new list, `realpath`, keys of both paths, same ending, open the real path with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, `isFile` on the handle, then `stat` of a new `realpath` has the same `dev` and `ino` as the handle. Everything after that uses only the handle. Each way out closes it.
- [ ] **Step 6: The routes.** `download` with a `v` that is not the time of the file now: 409, "This file changed. Open it again." So a reader never mixes two versions. `"missing"` is 404 "This file is not there any more, or Claude did not name it in this session.", `"keys"` is 403 with `KEYS_SAY`, `"type"` is 403 "This name leads to a file of another type."
- [ ] **Step 7: The public address.** `admitFile(req)` beside `admitTerminal`: 403 "This is the public address. Turn on Tailscale on this device to open files.", and `refuseHidden("open files")`, whose good answer is kept for 30 s, because a PDF asks for many parts. `files` still answers there, with `open: false`. Tests in `test/public.test.ts`: `download` is refused with the mark of Funnel and with a raw Funnel, `files` says `open: false`, and without a login both are 401.
- [ ] **Step 8: Run** `npm run check && node --test test/files.test.ts test/media.test.ts test/public.test.ts test/split.test.ts`. Expected: PASS.
- [ ] **Step 9: Count.** Write a script in the scratchpad that runs `filesOf` on all conversations of the last 30 days, read only, and prints numbers, never names. Expected: at least 650 names are `"file"` or `"choose"`; the count of `"keys"` is said apart. Write the result in this plan.
  Result of 28 December 2026, each spelling once in each session, without the conversations of the memory program: 435 conversations, 748 names are `"file"` and 4 are `"choose"`, together 752, in 187 sessions. `"keys"`: 46, of which 37 are there. `"gone"`: 80. A full path without an ending is `"gone"` only when Claude wrote that file: else 1,130 more names were, 704 of them one word behind a slash, such as a command. With the conversation of 527 MB read already, its list takes 13 to 27 ms; the first look at it, with the read, takes 1.6 s.
- [ ] **Step 10: Commit:** "A session has a list of its files, and each one downloads after the same four checks".

### Task 4: The text of a file

**Files:**
- Create: `src/filetext.ts`
- Modify: `server.ts`
- Test: `test/filetext.test.ts`

**Interfaces:**
- Consumes: Task 3 `Opened`, `openFileOf`, `admitFile`.
- Produces: route `GET /api/sessions/:id/file?file=ID&line=N`, JSON:

```ts
/** `text` null: this is no text. `first`: the number of the line that `text` begins in. `end`: the last part of a long file, without line numbers. Null when `text` goes to the end of the file, so between `text` and `end` there is always a gap. `before`: the bytes that are left out before `text`. `left`: the bytes that are left out between `text` and `end`, 0 when `end` is null. `line`: the line that you asked for, which is then in `text`, or the last line when the file is shorter. A line end at the end of a file starts no line. 0: you asked for none, or there is no text, or the file is empty, or what is around your line is no text and the file shows as without a line. "far" means it was not found in the first 100 MB. */
export type FileText = { path: string; size: number; changed: number; text: string | null; first: number; end: string | null; before: number; left: number; line: number | "far" };
export async function textOf(file: Opened, line: number): Promise<FileText>;
```

- [ ] **Step 1: Write the failing tests:** 1,000,000 bytes come whole, with `end: null`; 1,000,001 bytes come as two parts that start and end at a line, with the right `left`; no letter of two or more bytes is cut in half; a line in the left-out middle gives about 500,000 bytes around it, and `first` is right; a line past the end of a short file gives the last line; a line after 100 MB is `"far"`; one single line of 3 MB gives two parts; UTF-16 with its mark, little and big; a zero byte and wrong UTF-8 give `text: null`; an empty file gives `""`.
- [ ] **Step 2: Run** `node --test test/filetext.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write `textOf` and the route.** It reads with `readAt` from `src/lines.ts`. Only the first and the last part are checked for text. The search for a line reads steps of 4,000,000 bytes and counts line ends, never the whole file in memory. A UTF-16 file over 1 MB gives `text: null`.
- [ ] **Step 4: Run** `npm run check && node --test test/filetext.test.ts test/files.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit:** "The text of a file comes in parts, and a long log shows its start and its end".

### Task 5: Links, cards and Download on the page

**Files:**
- Create: `web/src/cards.tsx`
- Modify: `web/src/markdown.tsx`, `web/src/log.ts:78`, `web/src/live.ts:93,187-202`, `web/src/state.ts:28`, `web/src/session.tsx:38-42`, `web/src/player.tsx`, `web/src/types.ts`, `public/app.css`, `page-check/fixture.ts`, `page-check/data.ts`, `page-check/scenarios.ts`

**Interfaces:**
- Consumes: Task 3 `SessionFiles`, `SessionFile`, `NamedFile`.
- Produces:
  - `View.files: SessionFiles | null | undefined`, with the same meaning as `View.gallery`. `loadSessionFiles(again = true): Promise<void>` in `web/src/live.ts`.
  - `Answer({ uuid, of }: { uuid?: string; of: Rendered })` in `web/src/cards.tsx`, drawn by `Page` when it has a `uuid`.
  - `openSessionFile(f: SessionFile, line?: number, from?: () => void): void` and `downloadSrc(f: SessionFile): string` in `web/src/cards.tsx`. Until Task 6, `openSessionFile` opens a panel with name, size, path and Download.
  - `Save({ src, name, type, size }: { src: string; name: string; type: string; size?: number })` in `web/src/player.tsx`.

- [ ] **Step 1: The fixture.** `page-check/data.ts` gets `fileTalk()`: answers with 1, 5 and 12 finished files, one with cards and pictures below the same list, a table with code files, `a.ts` beside `data.ts`, a gone path, a key file, a name that asks you to choose, a path of 200 letters, a code block of two paths. `Fixture` answers `files`, `file` and `download` from it.
- [ ] **Step 2: Write the failing scenario** `files` in `page-check/scenarios.ts`, on all five sizes and in dark:
  - 1 card; 5 cards; for 12: 4 cards and "Show 8 more", then "Show less". A card is never inside a table cell, and stands after the pictures.
  - `a.ts` and `data.ts` are two links with their own words. A name inside another link stays as it is.
  - "Gone" shows "File not found" with the path and Copy. The key name is plain text with the lock sign, and a tap shows `KEYS_SAY`. "Choose" shows full paths.
  - A `[name](/x/gone.md)` and one that the server does not know are plain words, never a link to an address of Hwee.
  - No page is wider than the screen. On a phone each button is at least 44 px high. The end of the conversation stays in place when the answer of `files` comes 1 s late.
  - A new answer over the stream has its card after the second look, without a reload. While it is written there is no link in it.
  - With `open: false`: no Download, a tap says the sentence about Tailscale, and a Markdown link still opens by the old route.
- [ ] **Step 3: Run** `npm run build && node page-check/run.ts --new --only=files`. Expected: FAIL.
- [ ] **Step 4: `markdown.tsx`.** With `sets` or `live`, only pictures, sound and video are linked by their look. A link to a local address that is no media file becomes a `span` with `data-href`, so it never leaves the page. Without them nothing changes (plans, reports, search results, Markdown files).
- [ ] **Step 5: `cards.tsx`.** For each `NamedFile` of the text it searches the words `as` in the text nodes, the longest first, with no letter, number, `_`, `/`, `.` or `-` directly before or after it, and in `data-href`. Never inside `a` or `button`, and inside `pre` only with `block`. Cards go below the part of the text that names them, after its `.setspot`. What comes late is drawn with `keepLine`, as `Sets` does it.
- [ ] **Step 6: Loading.** `loadSessionFiles` runs where `loadGallery` runs, and after each new text that has a dot or a slash. It asks once more after 1,500 ms when `last` is not the uuid of the last text on the page. `useWaits` also waits when a text on the page names a finished file and `files` is still `undefined`.
- [ ] **Step 7: `Save`.** In the Home Screen app of an iPhone, with `size` over 100,000,000 or when `navigator.canShare({ files })` is false: no share sheet, but the message "This file cannot be saved here. Open Hwee in Safari to download it."
- [ ] **Step 8: Run** `npm run check && npm run build && node page-check/run.ts --new --only=files`, then the same with `--only=media` and `--only=pictures`. Expected: PASS. Look at the pictures of phone, computer and dark.
- [ ] **Step 9: Commit:** "Files in an answer are links, and finished files are cards with Open and Download".

### Task 6: The view of a file

**Files:**
- Create: `web/src/reader.tsx`, `web/src/table.ts`
- Modify: `web/src/cards.tsx` (`openSessionFile` opens the view), `web/src/files.tsx` (`Preview` is exported), `public/app.css`, `page-check/scenarios.ts`
- Test: `test/table.test.ts`

**Interfaces:**
- Consumes: Task 4 `FileText`; Task 5 `openSessionFile`, `downloadSrc`, `Save`.
- Produces: `Reader({ f, line, from }: { f: SessionFile; line?: number; from?: () => void })`, `Head({ f, from, children }: { f: SessionFile; from?: () => void; children?: ReactNode })` in `web/src/reader.tsx`; `rowsOf(text: string, sign: "," | "\t" | ";", most: number): { rows: string[][]; more: boolean }` and `signOf(path: string, text: string): "," | "\t" | ";"` in `web/src/table.ts`.

- [ ] **Step 1: Write the failing test** `test/table.test.ts`: quotes around a comma, a line break and a double quote; Windows line ends; a mark at the start of the file; an empty last line; rows of unequal length; `;` when the first line has more of them than commas; 1,001 rows give `more: true` with 1,000.
- [ ] **Step 2: Run** `node --test test/table.test.ts`. Expected: FAIL. **Write `web/src/table.ts`.** Run again. Expected: PASS.
- [ ] **Step 3: Write the failing scenario** `reader`:
  - A TypeScript file with line numbers and colours. `server.ts:120` opens with line 120 marked and in sight.
  - A log of two parts, with "3.1 MB are not shown. Download has all of it." between them, and no numbers in the last part. For `"far"`: "Line 900000 is too far into this file to show it."
  - "Wrap lines" is on for a phone and off for a computer, and remembered with `store`.
  - A table with a fixed head, "The first 1,000 rows", and "Show source". HTML shows its source: an `x.html` with `<script>window.ran = 1</script>` leaves `window.ran` undefined, also after a click on Download.
  - A Markdown file of the session has the old view and Download. Over 1 MB it is text. A binary file shows name, size, date and Download.
  - The path is whole, with Copy. Back goes to where you came from.
  - A JSON file of 1 MB on one line opens in under 1,000 ms and the page answers a click after it.
- [ ] **Step 4: Write `reader.tsx`.** Lines are drawn in groups of 200 with `content-visibility: auto`. Colours come from `useColours`, which leaves out what is over its limit of 400,000 letters. `Head` has name, `sizeText`, `changedAgo`, the path as in `Paths` of `media.tsx`, Copy, `Save` and Back.
- [ ] **Step 5: Run** `npm run check && npm run build && node page-check/run.ts --new --only=reader` and `--only=files`. Expected: PASS. Look at the pictures.
- [ ] **Step 6: Commit:** "A tap on a file opens it: code with its lines, tables, long logs".

### Task 7: The sidebar, the panel "Files" and the rule for Claude

**Files:**
- Create: `web/src/made.tsx`
- Modify: `web/src/side.tsx` (the row, `hasMore`, and `madePanel` goes), `src/live.ts:115-121,278`, `src/results.ts` (`files` stays in the answer for a page from before this version), `README.md`, `page-check/scenarios.ts`

**Interfaces:**
- Consumes: Task 5 `View.files`, `openSessionFile`, `downloadSrc`, `Save`.
- Produces: `filesPanel(): void` in `web/src/made.tsx`.

- [ ] **Step 1: Write the failing scenario** `made`: the row "12 files" in the card "Results"; the panel with a field for the name; "Finished files" and "Documents" open, "Code and other files" folded with its number; the newest first; a tap opens and Back returns to the same place; each row has Download; a session without files has no row.
- [ ] **Step 2: Write `made.tsx` and change `side.tsx`.**
- [ ] **Step 3: The rule.** `const FILE_RULE` in `src/live.ts`, with the words of section 7 of the spec, letter for letter, after `showRule` in `systemPrompt.append`.
- [ ] **Step 4: README.** One row in the table "What it does": "**Open and download files**: a file that Claude names in an answer opens with a tap: PDF, code, tables, logs. Download saves it on the device that you hold. Files that can hold keys stay closed".
- [ ] **Step 5: Run** `npm run check && npm test && npm run build && node page-check/run.ts --new --only=made` and `--only=side`. Expected: PASS.
- [ ] **Step 6: Commit:** "The sidebar lists every file that Claude named or wrote".

### Task 8: The PDF reader

**Files:**
- Create: `web/src/pdf.tsx`, `page-check/pdf.ts`
- Modify: `package.json`, `package-lock.json`, `vite.config.ts`, `src/static.ts:8,24` (types and cache, not `RULES`), `web/src/reader.tsx`, `public/app.css`, `test/static.test.ts`

**Interfaces:**
- Consumes: Task 3 the route `download`; Task 5 `downloadSrc`; Task 6 `Head`.
- Produces: `export default function Pdf({ f, from }: { f: SessionFile; from?: () => void })`, loaded with `lazy(() => import("./pdf.tsx"))`.

- [ ] **Step 1: The package.** `npm install --save-exact pdfjs-dist@6.5.438`. A small plugin in `vite.config.ts` copies `cmaps`, `standard_fonts` and the two files `wasm/*_nowasm_fallback.js` to `dist/pdf/6.5.438/`. The worker comes from `pdfjs-dist/build/pdf.worker.min.mjs?url`.
- [ ] **Step 2: Write the failing test** in `test/static.test.ts`: `.mjs` is sent as `text/javascript; charset=utf-8`; `.bcmap`, `.pfb` and `.ttf` as `application/octet-stream`; a file below `/pdf/` has `immutable`; `rulesOf("/")` equals the text of today. Run it, see it fail, change `src/static.ts`, run it again. Expected: PASS.
- [ ] **Step 3: The proof in both engines, before the rest.** `page-check/pdf.ts` starts the real `readPage`, `sendFile`, `rulesOf` and `sendDownload`, as `page-check/safari.ts` does, and fails on each `securitypolicyviolation` and each error in the console. Its PDFs are made in the script or small files in the test folder: 4 pages, 300 pages in Vietnamese, a scan as JPEG, one with JPEG 2000 and one with JBIG2, one with a password, a broken one.
  Run: `node page-check/pdf.ts`, then in the container `mcr.microsoft.com/playwright:v1.62.1-noble` with `--webkit`. Expected: no violation, and page 1 has ink in all of them that can open. **If the policy is in the way, stop and ask the user.** If only an old function is missing in WebKit, use `pdfjs-dist/legacy/build`.
- [ ] **Step 4: Write `pdf.tsx`** with `PDFViewer` and `PDFLinkService` of `pdfjs-dist/web/pdf_viewer.mjs`. Settings: `useWasm: false`, `enableXfa: false`, `annotationMode: AnnotationMode.ENABLE`, no scripting manager, links in a new tab with `noopener noreferrer`, the scale "page-width" at the start. When you close the view, the document and its worker end.
- [ ] **Step 5: More checks in `page-check/pdf.ts`:** "3 of 300" follows the scroll; zoom with buttons, Ctrl+wheel and pinch; text can be selected; after a scroll through 300 pages at most 12 pages have a canvas; page 1 of a PDF of 60 MB shows before 10 MB came over the line; password: "This PDF has a password. Download it to open it in another app."; broken: "Hwee cannot show this PDF. Download it to open it in another app."; a file that changed (409): its sentence and a button "Open again"; a form field and a script in a PDF do nothing.
- [ ] **Step 6: Sizes.** `node scripts/pack.ts`. Expected: the package is at most 6 MB larger than 1.30.0, `THIRD-PARTY.txt` has PDF.js, and a page that opens no PDF asks for nothing of it. The start of the server takes at most 1.5 s longer.
- [ ] **Step 7: Run** `npm run check && npm test && npm run build && node page-check/pdf.ts && node page-check/run.ts --new --only=files`. Expected: PASS.
- [ ] **Step 8: Commit:** "PDF files open inside Hwee, on every device".

### Task 9: The proof as a whole

- [x] **Step 1: Everything together:** `npm run check`, `npm test`, `npm run build`, `npm run check:page`, and `node page-check/safari.ts --webkit` in the container. Run those that do not share a port at the same time. Expected: all pass.
- [x] **Step 2: A separate Hwee** with its own port, state folder and browser folder, never the live one. One real session with the rule: "Make a PDF with one page and a CSV with 5 rows for me." Expected: two cards, both open and download, and the bytes are the same as on the disk (`sha256sum`).
- [x] **Step 3: An attack by hand** in that Hwee, with made-up key files: ask Claude to name one; ask the route with its made-up ID, with a path, with an ID of another session, and through the mark of Funnel. Expected: never one byte of it.
- [x] **Step 4: Write the results in this plan** with the counts of Task 3, the times of Task 2 and the sizes of Task 8. Commit: "The plan has its results".
- [ ] **Step 5: For the user, before a release:** on a real iPhone (Home Screen app and Safari) and a real Android phone: open the PDF of the spec, download it, go back. On the iPhone also a file of about 90 MB, which settles the limit of 100 MB. Merge, push and release only when the user asks.

## Results

Measured on 28 December 2026, with main (1.31.0) in this branch. Tasks 1 to 8 are done and reviewed too, but their boxes were not ticked on the way.

**The checks**

| Check | Result |
|---|---|
| `npm run check`, `npm run build` | no error |
| `npm test` | 516 tests: 514 pass, 0 fail, 2 skipped, because the voice and its model are installed here. The same in three runs, one after the other |
| `node page-check/run.ts --new`, all of it, alone | 4,697 moments, 0 problems. This is from commit ed90c54. It was not run again, because after it only one condition without an effect changed on the page |
| `node page-check/pdf.ts`, in Chromium and in WebKit | 19 of 19 in both |
| `node page-check/safari.ts --webkit` | passes |

**The numbers**

| What | Result | Limit or expected |
|---|---|---|
| Names in the answers of 30 days that lead to a file or to a choice (Task 3) | 752 | about 650 |
| Names of files that can hold keys, and of files that are gone (Task 3) | 46 and 80 | |
| Reading a conversation of 527 MB, after Task 2 | 1,586 ms, +218 ms | |
| The whole first look at it in a fresh process, against 1.30.0. The middle of three runs each | 1,788 ms against 1,511 ms, +277 ms | +500 ms |
| The package (Task 8) | +2.19 MB | +6 MB |
| The scripts of the PDF reader (Task 8) | 505,348 bytes | 510 KB |

**The real session,** in a separate Hwee: Claude made the PDF and the CSV, and the answer had two cards. Both open and both download, on a phone size and on a computer size. All 8 downloads have the same `sha256sum` as the disk.

**The attack:** about 10,200 requests for made-up key files: with the ID, with a path, with an ID of another session, through links, with a swap during the request, without a login, and with the mark of Funnel. No byte of a key file comes out of the routes for files, pictures, videos and sound. The page shows a lock, and a tap says why.

**A fault that the attack found, now fixed:** the list of pictures (`gallery`) opened each picture that an answer names, also one in a folder with keys, to read its width and height. So 8 bytes of a made-up file came out as two numbers, with its size and its time; for a video or a sound only the size and the time. It was there since 1.30.0. Now such a file is not opened, and its name has the lock.

**Closed after the last review,** both older than this plan:

- The list of the Changes view followed a link on the disk. So it said the number of lines and the SHA-1 of a file with keys behind it. Now a link counts as one line, and its SHA-1 is the one of its address, as Git sees a link. A file behind a folder that became a link counts as gone.
- "Images and videos of all sessions" remembers a picture until its conversation changes. When the picture became a link to a file with keys in that time, the size of that file was in the sum. Now it does not count.

**Still open**

- Step 5: a real iPhone and a real Android phone.
- A hard link to a file with keys. It is a second name of the same file, and its path shows no trace of the first one. So Hwee opens it when Claude names it.
- A small race in three older routes: `doc`, `image` and `media`. They check the name and then open the file by its path. A program on this computer that swaps the file for a link between the two steps can make them read another file. The part of the Changes view that reads one whole file for its colours has the same race.
- The Changes view shows names of the longer list, such as `.npmrc`, as the spec says.
