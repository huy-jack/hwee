# Files in the answer: open and download any file, on every device

Status: approved by the owner on 28 December 2026.

## Why

Claude ends its work with a path, such as `/home/me/dev/shop/out/reports/november/shop-november-report.pdf`.
On a phone that path is useless: the file is on the computer. Today only Markdown, images, sound and video open. All else is plain text.

Measured on the conversations of the last 30 days, without automated ones:

- 767 named files still exist, in 181 sessions. 314 of them (41%) do not open: 74 `.ts`, 46 `.json`, 28 `.tsx`, 27 `.txt`, 25 `.py`, 14 `.html`, 14 `.sh`, 11 `.log` and others. One is a PDF.
- The middle size is 11 KB, 95% are under 1.6 MB, 7 are over 30 MB, the largest has 638 MB.
- Without images, sound and video, and outside code blocks: 532 names lead to a file as they are written. 134 more are short names, and a call of Claude in the same conversation has the full path. 4 fit more than one file.
- Most other names lead to nothing now: 715 were in a call but the file is gone, 80 are full paths that are gone, 2,456 were never a known path. So a link made only from the look of a name is mostly dead.
- A session names 6 such files in the middle case, 43 or fewer in 95%, at most 179. Claude writes at most 95 files in one.

## Goals

- From an answer to the content of a file: one tap, on a phone, a tablet and a computer.
- From an answer to a copy on the device you hold: one tap for a finished file, two for the others.
- A link always works. A name without a file never looks like a link that works.
- No new way to a private file.

## Not in this change

- Opening a file in a program of the computer. A request from the web would then start programs there.
- Several files as one ZIP.
- HTML and SVG as a drawn page. They show as source text. This is the best next step, and needs its own isolation.
- Word, Excel and PowerPoint shown in Hwee. They get Download.
- Editing, renaming or deleting these files.
- Files that only a subagent named, as today for pictures.
- Bringing back a file that is gone.

## It fails if

- The new routes open a file that Claude neither named nor wrote in that session, or any route opens one that rule 3 refuses.
- A script in a file runs with your login.
- The conversation moves while links or cards come in.
- An answer that names ten source files gets ten cards.
- The app on the Home Screen of an iPhone shows a file and has no way back.

## Approaches

- A. Download only. Small, but you leave Hwee to read each file.
- B. A view for text, and the device's own viewer for PDF. No library. But an embedded PDF can show only its first page on an iPhone (WebKit bug 253671), Chrome on Android has no built-in viewer, and a new page in the Home Screen app of an iPhone has no way back.
- **C. A view for text and a PDF reader inside Hwee. Chosen on 28 December 2026.** It works the same on every device. It costs a library.

## 1. The four safety rules

Today each file route takes a path from the page, and is safe only because it serves a few file types. A route for all types loses that guard. These rules take its place. The server checks all four again at every request, also for a download.

1. **Only files of this session.** A file counts when Claude named it in a text of its own, or wrote it with a file tool (Write, Edit, NotebookEdit) and that call succeeded. An edit that you refused does not count. A path that is only in a command or in its output does not count, nor a file that Claude only read, nor one that only you or a subagent named.
2. **An ID, never a path.** The page asks for "file ID of session S". The server makes the list of that session again from the saved conversation, and looks the ID up there. The ID is no secret: being in the list is what counts.
3. **No file that can hold keys.** Both the name and the real path behind a link on the disk are checked. Such a name shows as plain text with a lock sign, and a tap says why. A link on the disk must also lead to a file of the same type, as the old routes ask today: `report.pdf` that points to `customers.csv` is refused.
4. **Nothing runs inside Hwee.** Text goes to the page as data and is shown as text. Raw bytes only leave as a download: `Content-Disposition: attachment`, `nosniff`, and a policy of `sandbox; default-src 'none'`. HTML, SVG and unknown types are sent as `application/octet-stream`. PDF bytes also go only to the reader, with the same headers.

More for all of them:

- Only a normal file is opened, never a folder, a device or a pipe. The size and the content come from the same open file that was checked, so it cannot be swapped in between.
- The three old routes for Markdown, images, and sound and video keep taking a path, and keep their list of types. They get rule 3 too, so they become stricter, never wider.
- The routes need a login, as all others do. Each login of Hwee can do the same, also that of a person you invited.
- **At the public address the new route for one file is refused, as terminals are.** A tap says: "Turn on Tailscale on this device to open files." Rule 3 is a list of names and cannot be complete, so it is not the only guard on the open internet. Markdown, pictures, video and sound still open there by the old routes, as today.

### Rule 3 needs a longer list

The Changes view has this rule already, by name: `.env` files, `id_rsa` and its kind, `.pem`, `.key`, `.p12`, `.pfx`, `.keystore`. That was enough for files in a Git project. For any file on the computer it is not. The file routes use that list and this longer one. The Changes view and pull requests keep only the list of today: there, a hidden `.npmrc` or `*.tfvars` would be missing from your review.

- By name: `.envrc`, `*.env`, `secrets.*`, `id_rsa`, `id_ed25519` and `id_ecdsa` also with more letters behind (but not `.pub`), `.claude.json`, `.mcp.json`, `.netrc`, `.npmrc`, `.pypirc`, `.pgpass`, `.git-credentials`, `.htpasswd`, `credentials`, `credentials.json`, `.credentials.json`, `auth.json`, `*.jks`, `*.ppk`, `*.p8`, `*.kdbx`, `*.tfstate`, `*.tfvars`, `*service-account*.json`, `*service_account*.json`, and the histories of shells and databases (`.*_history`).
- By folder: anything in `.ssh` (but not `.pub`), `.gnupg`, `.aws`, `.kube`, `.docker`, `.config/gcloud`, `.config/gh`, `/proc`, `/sys`, the profiles of browsers (also those that Hwee keeps for Claude), and Hwee's own settings folder, which holds the password and the login keys. In the folders of Claude Code (`.claude` and its other profiles): `settings.json`, `settings.local.json`, and the saved conversations.
- The names that end in `.example`, `.sample` or `.template` stay open.

**What stays open:** this is a list of names, and no such list is complete. It does not look into a file, so a key inside `notes.txt` or `config.json` shows. Rule 1 is the other guard: Claude must have named or written that file, and only a device that is logged in can ask.

## 2. How a name finds its file

The server decides, with the finder that pictures use since 1.30, now for all types:

1. The path as written, from the folder of the session at that moment.
2. Else a full path from this conversation that ends with this name. For these types only from the file calls of Claude (Read, Write, Edit, NotebookEdit) and its texts. Not from outputs: an output of `ls` or `grep` can have thousands. For the types that get a card (section 3), the text of a command counts too, but never its output: a program makes a PDF or a ZIP, not a file call. Of 15 such names in answers that lead to a file, 10 are written in full, 1 needs a file call and 4 need a command. The 134 names above were counted with file calls. This step only says what a name means: rule 1 is met because Claude wrote the name in its text.
3. One fits: a link. Several fit: a link that asks you to choose, with full paths. None: it stays plain text.

A full path that is gone is grey, and a tap says "File not found" with the path and Copy. A short name that leads nowhere stays plain, because it can also be "Node.js" or a web address.

What can be a name: a path with a slash or an ending, a name without an ending only when it has a slash or is in code marks (`Dockerfile`), a path with spaces only in a Markdown link or in code marks. `server.ts:120`, `server.ts:120-140` and `server.ts#L120` keep their line.

Code blocks stay without links, as today, because they are parts of commands and programs. One exception: a block with nothing but full paths, one on each line, counts as naming them.

While Claude still writes, names are plain text. The links come when the text is saved, and change no size.

**One system for the answers.** In the conversation, Markdown names move to this too. So a dead Markdown name is no longer a link that opens an error, and it is no longer a link while Claude writes. Pictures, video and sound keep the finder and the tiles of 1.30. Text outside the conversation (a plan, the report of a subagent, a search result, a Markdown file) keeps the links of today: Markdown and media, by path.

## 3. In the answer

- **Finished files get a card:** PDF, Word, Excel, PowerPoint, OpenDocument, EPUB, CSV, TSV and archives (zip, tar, tgz, gz, 7z, apk, ipa, dmg). Only in the text that ends a turn, once in that text, below the paragraph, list or table that names it. When there are pictures at the same place, the cards come after them.
- **All others are a link** in the text: code, text, logs, JSON, HTML.

```text
┌──────────────────────────────────────────────┐
│ PDF  shop-november-report.pdf                │
│      160 KB · 5 min ago                      │
│      /home/me/dev/shop/out/reports/          │
│      november/                               │
│      [ Open ]  [ Download ]  [ Copy path ]   │
└──────────────────────────────────────────────┘
```

- The path is never cut. It breaks after a slash.
- Up to 4 cards show, then "Show 3 more" in place. With 5, all 5 show.
- A type that Hwee cannot show has no Open button.
- "Changed later" stands on a card when the file changed after your next message.
- Each button is at least 44 px high on a phone.
- The cards wait for the same first answer of the server as the pictures, at most 0.3 s. What comes later keeps the line you read in its place.

## 4. The view

The panel that Markdown files use today, with Back. Its head: name, size, age, the full path with Copy, and Download. On a phone it fills the screen.

| Type | What shows |
|---|---|
| Code, text, JSON, logs, and unknown types whose content is text | Coloured text with line numbers. A name with a line opens there, and marks it. Long lines wrap on a phone; a button changes that |
| Markdown | As today, now also with Download |
| CSV, TSV | A table with a fixed head, first 1,000 rows, and a button for the source text |
| HTML, SVG | Source text |
| PDF | Pages, see below |
| Others | Name, size, date, Download |

- Text up to 1 MB shows whole. Of a larger file the first and the last 500 KB show, with a line between them that says how much is left out. The end of a log is what you look for most. The last part has no line numbers, because they need a look through the whole file. For a name with a line that is left out, such as `app.log:48211`, the 500 KB around that line show in place of the first part. The server looks for it in the first 100 MB, and beyond that the view says so.
- A file is text when it is valid UTF-8, or UTF-16 with its mark, and has no zero byte. The name alone does not decide.
- Markdown still has the limit of 1 MB. Above it, a file of the session shows as text.
- A Markdown file that is not in the list of the session (from the search for Markdown files, or from a link inside another one) opens as today, by path. It has no ID, so it has no Download.

### PDF

PDF.js of Mozilla, the reader in Firefox. It loads only when you open the first PDF: 505 KB compressed. This is the "legacy" build, which also works in browsers that are more than a few months old.

- Pages one below the other at the width of the screen, "3 of 12", zoom with buttons, pinch and Ctrl+wheel, text you can select, links to websites in a new tab.
- Only pages near the screen are drawn, so a long file does not fill the memory of a phone.
- It asks for the file in parts, so page 1 of a large file does not wait for the rest.
- Scripts, forms and attachments in a PDF are off.
- A PDF with a password, or a broken one, says so and keeps Download.
- Everything it needs (its worker, fonts, letter tables, image decoders) comes from Hwee, never from the internet. The package grows by at most 6 MB.
- **Hwee's page policy is not loosened for it.** No `unsafe-eval`, no `unsafe-inline`. Tried on 28 December 2026 with version 6.5.438, with WebAssembly off, in Chromium, under the real policy and the download headers of rule 4: a report of 4 pages, a text of 301 pages in Vietnamese and a scan. Page 1 was there in 74 to 123 ms on this computer, with its text layer, and nothing was blocked. Tried since then, with the same policy, in Chromium and in WebKit, the engine of Safari, in a container: a password, and pictures in JPEG 2000 and JBIG2, for which the library has plain JavaScript decoders. None of them needed a looser policy. Still open: the real Safari and a real phone. If one of them needs a looser policy, the work stops there and you decide.

## 5. Download

- One route for all types, with the parts and the check for a changed file that sound and video have today. A browser that supports it can continue a download that broke off. The file is never read as a whole on the server.
- Computer, Android, and Safari on an iPhone: a normal download.
- The Home Screen app of an iPhone: the share sheet, with "Save to Files", as for videos today. The phone must first load the whole file into memory. So up to 100 MB; above that the button says to open Hwee in Safari. 100 MB is a first value: the test on a real iPhone settles it.
- If the share sheet does not take a type, the same text about Safari shows.
- The large view of pictures and videos keeps its own Save.

## 6. The sidebar

The row "Markdown files" becomes "Files", with the number of files that Claude named or wrote. Pictures, video and sound stay in their own card.

Its panel has a field to find a name, and three groups: "Finished files" (those that get a card), "Documents" (Markdown, text, HTML), "Code and other files" (folded, because "Changes" shows code better). The newest is first. A tap opens a file, and each row has Download. Files that are gone are not in it.

## 7. The rule for Claude

One more rule, beside those for commands, the browser, diagrams and pictures:

> The user can open and download files from your answer, also on a phone. When you made a file for the user, such as a PDF, a spreadsheet or a report, name it in your last answer as a Markdown link on its own line, with the full path from the first /: `[report.pdf](</full/path/report.pdf>)`. Name only the files that the user needs. This is for your answers here, not for files, commit messages, pull requests, tickets or posts.

Without the rule all of the above works too, also for old answers and for sessions in a terminal.

## What it costs

- The update restarts the open sessions once, because of the rule for Claude.
- One new library, PDF.js (Apache 2.0). Its licence goes into the list of the package.
- The first look at a conversation of 527 MB may take at most 0.5 s longer than in 1.30. This is a limit, not a measured value.

## How we know that it works

- The count again, through the new code: of the 670 names above that lead to a file, all but those with keys open or offer a choice.
- Tests for each safety rule: an ID of another session, a made-up ID, a path in place of an ID, a file only in a command or an output, a file that was only read, an edit that you refused, a file only named by you, a link `report.pdf` that points to a key or to another type, the same key file through each old route, a pull request that still shows `.npmrc`, a request through the public address, each name and folder of the longer list, a file swapped after the check, a pipe, a folder.
- Tests for the headers of a download: HTML, SVG, PDF, a name with quotes, spaces, line breaks and Vietnamese letters.
- Tests for: parts of a file, a file that changed between two parts, an empty file, a file of 638 MB without a rise in memory, UTF-16, a log over 1 MB, two files with one name, a name with a line.
- Page checks on the five screen sizes, light and dark: an answer with 1, 5 and 12 cards, with cards and pictures together, a path of 200 letters, the end of the conversation stays in place.
- An HTML file with a script is opened and downloaded in a real browser, and the script does not run.
- PDFs in a real browser: 1 page, 300 pages, with a password, broken, with Vietnamese text, scanned.
- Before the release, by you: the PDF from the start of this page, on a real iPhone (Home Screen app and Safari) and a real Android phone: open, download, back.

## Order of the work

1. The safety rules, the longer list, the finder for all types, and the two routes (the list, one file).
2. Links, cards and Download.
3. The views for text and tables, the panel, the rule for Claude.
4. The PDF reader, first the same proof in WebKit, the engine of Safari.

Each step works without the next one. They come in one release, so your sessions restart once.

## Calls made while writing, not decided by you

- The longer list of rule 3, for the file routes only. The Changes view and pull requests stay as they are.
- A write counts only when it succeeded. A link on the disk must lead to the same type.
- Markdown names in answers follow the new system. Plans, reports of subagents and search results keep the links of today.
- A Markdown file outside the list of the session has no Download.
- What gets a card and what stays a link. HTML stays a link, because it is source code as often as a report.
- 4 cards, 1,000 rows, 1 MB of text, 100 MB on an iPhone.
- A code block of only full paths counts as naming.
- At the public address the new route is refused.

## Left to the builder

Names, file layout, the shape of the server's answers, how the list is kept between two looks, exact sizes within 20%, and icons.
