# Images, videos and sound: Implementation Plan

> Execution: native, in one session, after the design was approved.

**Goal:** what Claude wants you to see is in its answer, the sidebar has groups that follow the answers, and you can delete files and take that back.

**Architecture:** the server is the only place that knows which file a name means. It reads the saved conversation once and gives one list, the gallery: groups, pieces, and for each text of Claude which name is which piece. The answer, the sidebar, the panel and the clean-up all draw from that list. The page only finds the place in the text where a set belongs. A delete sends ids, and the server looks up everything again.

**Tech Stack:** Node, React, TypeScript, node:test, the page check with Playwright. No new package.

**Spec:** `docs/superpowers/specs/2026-12-28-images-in-the-answer-design.md`

## Global Constraints

- Only `src/live.ts` (the rule) and `src/paths.ts` belong to the session service. All other new server code stays in the page service.
- Text in learner English. Buttons 44 px high on a phone. No inline style in HTML text: the security rules of the page forbid it. Sizes go through the style object.
- An old page that is still open gets `shots: []` and `media: []`, so it does not break during an update.
- Delete: ids from the page, never a path. Locks: `git`, `before`, `yours`, `link`, `changed`, `other`, `none` (no file).
- Numbers: 6 in a set, 7 show all, more than 12 left open the panel; heights 210 and 150, one alone 420, panel 110; tall from 2.5; tile at least 88; 7 days in "Recently deleted"; the page waits at most 0.3 s.

## Review Focus

- The last answer is on the page before it is in the saved file: its pictures come a moment later, without a reload.
- One file is overwritten in a later request: the old answer shows the old copy, and deleting in the old group never takes the new file.
- Undo when a new file has the old name: nothing is overwritten.
- A file on another disk: the move copies first and only then deletes.
- Claude names 45 files, a file with a space or a Vietnamese name, or a path in a table.

## Task 1: read a conversation (`src/pixels.ts`, `src/results.ts`, `test/pixels.test.ts`, `test/results.test.ts`)

Produces: `sizeOf(head: Buffer): { width: number; height: number } | null` (PNG, JPEG with a turned photo, GIF, WebP). In `results.ts` the book gets `turns: Turn[]`, `says: Say[]`, `looks: Look[]`, `paths: Map<name, Set<full path>>`, `given: Set<string>`, `start`, and `bookOf`, `emptyBook`, `takeLine` are exported.

- [x] Tests first: sizes of the four kinds and of nonsense; a new group for your message, not for a notice or a message in between; a text that ends a turn; caption and name of a Markdown image; paths in calls and outputs.

## Task 2: the gallery (`src/gallery.ts`, `test/gallery.test.ts`, `server.ts`)

Produces: `type Piece`, `type Group`, `type Named`, `type Gallery`; `galleryOf(path: string): Promise<Gallery>`; route `GET /api/sessions/:id/gallery`.

- [x] Tests: as written; one full path elsewhere; two files with one name; saved copy; gone; changed later with and without a copy from the same request; one file twice in a group; a file in two groups; a video among the checks.

## Task 3: delete and undo (`src/trash.ts`, `src/clean.ts`, `src/paths.ts`, tests)

Produces: `DELETED_DIR`; `trash(files: { path; size; changed }[]): Promise<{ done: Kept[]; kept: { path; why }[] }>`, `restore(ids)`, `emptyTrash()`, `trashed()`, `sweepTrash(now)`; `locksOf(files, gallery facts)`; routes `POST /api/sessions/:id/clean`, `POST /api/trash/restore`, `POST /api/trash/empty`, `GET /api/trash`, `GET /api/sessions/:id/locks`.

- [x] Tests: each lock, changed since, Undo, Undo when the place is taken, a folder that is gone, 7 days.

## Task 4: all sessions (`src/allmedia.ts`, tests, `server.ts`)

Produces: `lookAll(): AllMedia` (starts the look, tells how far it is), `cleanAll(stamp, sessions, days)`. Remembered in the state folder by size and time of each conversation.

- [x] Tests: only the changed conversation is read again; a file that is for you in one session is no check in another; videos never count as checks.

## Task 5: the rule (`src/live.ts`, unit test)

## Task 6: the large view (`web/src/viewer.tsx`, `web/src/drawing.tsx`, `web/src/files.tsx`, `web/src/player.tsx`, `web/src/ui.tsx`)

Produces: a second window `#viewer` on top of `#dialog`, `openViewer(frames: Frame[], at: number)`. Diagrams, pictures, video and sound use it. `openFile` opens it for media.

## Task 7: sets in the answer (`web/src/media.tsx`, `web/src/markdown.tsx`, `web/src/session.tsx`, `web/src/live.ts`, `web/src/state.ts`, `public/app.css`)

Produces: `Rendered.sets: { spot: HTMLElement; names: Spoken[] }[]`; `Tiles`, `PathLine`; `View.gallery`.

## Task 8: sidebar and panel with clean-up (`web/src/gallery.tsx`, `web/src/side.tsx`, `web/src/server.tsx`)

## Task 9: page checks and proof

- [x] New scenarios `pictures`, `gallery`, `cleanup`, `cleanall`; `media`, `side`, diagrams and `server` follow the new windows.
- [x] `npm run check`, `npm test`, `npm run build`, the whole page check, pictures looked at in light, dark, phone.
- [x] The count of links on the real conversations, read only: at least 44%.
- [x] One real session with the rule, in a separate Hwee. A real delete and Undo there.
