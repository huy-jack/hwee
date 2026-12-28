# Continue a session in another profile: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a session that cannot go on, you continue the same work in another profile, and the original stays usable until the new one has answered.

**Architecture:** One small file turns refusals into a typed reason, live and from saved lines. The session service runs a move as a saga and writes its state to `moves-<port>.json`; the page service reads that file, moves the marks and confirms. Usage, brief, folder separation and the queue for several are only in the page service, so a later change there restarts no session.

**Tech Stack:** Node 24 with TypeScript, Agent SDK 0.3.357, React, `node:test`, the page check with Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-continue-in-another-profile-design.md`

## Global Constraints

- Every direction is off until you turn it on. The session service checks it itself, for whole and brief.
- Nothing switches, moves or continues by itself.
- The original closes only after the first good answer of the new session.
- Reasons come from typed fields, never from words in a text.
- An older page with this service, and this page with an older service, must work: a missing field hides the feature.
- Brief: at most 12,000 letters. Usage is kept 5 minutes. Warning at 90%. At most 20 open sessions.
- Texts on the page: short, simple English, as in the rest of Hwee.
- No test may touch `~/.claude*`: each one that starts Claude Code writes its own profiles under a temporary folder first.

## Review Focus

- A phone loses its connection during a move: when it comes back, it shows the state as it is now, and your text is not lost.
- The original is not open in Hwee (stopped, or from a terminal long ago): the move works from the saved file.
- The working folder of the original is gone: the move is refused before anything is stopped or written.
- The target answers with something that is neither good nor a limit (overloaded, too long): the failed path runs and names the reason.
- A conversation of many MB: the copy does not block the service, and the disk is checked first.

---

### Task 1: Why a session stopped

**Files:** Create `src/stop.ts`, `web/src/stop.ts`, `web/src/moves.tsx` (card), `test/stop.test.ts`. Modify `src/live.ts`, `src/sessions.ts`, `host.ts`, `src/push.ts`, `src/marks.ts`, `web/src/{foot,list,live,state,types}.ts*`, `public/app.css`, `page-check/{data,scenarios}.ts`.

**Interfaces, produces:**
- `type Stop = { why: "fiveHour" | "week" | "model" | "plan" | "login" | "limit"; resets: number | null; model?: string; text: string; waits?: true }` (`resets` in ms)
- `stopOf(m, now?: SDKRateLimitInfo, model?: string): Stop | null` for an SDK message or a saved line; `stopOfRetry(m): Stop | null`; `isGood(m): boolean`; `stopIn(lines): Stop | null`
- `Session.stop?: Stop`; the `status` event has `stop: Stop | null`
- `stopSays(stop, now): { title, text }`, `stopLine(stop, now)` on the page

- [ ] Tests: each `rateLimitType` gives its `why`; `rate_limit` without fields gives `limit` and `resets: null`; `oauth_org_not_allowed`, `billing_error`, `account_on_hold`, `verification_required` give `plan`; `authentication_failed` gives `login`; `overloaded` gives null; a good answer after a refusal gives null; a refusal of a subagent counts for nothing; `isGood` is false for `<synthetic>`, for thinking only and for the filler line.
- [ ] Tests of `news`: a stop says "Stopped: 5-hour limit, resets 14:00"; one per profile and reset; "Tell me" always hears it; quiet hours drop it.
- [ ] Implement, run, page check scenario `stopped` (each reason, waits, after the reset), commit.

### Task 2: Permission for each direction

**Files:** Modify `src/profile.ts`, `src/profiles.ts`, `web/src/profiles.tsx`; test in `test/profiles.test.ts`.

**Produces:** `ProfileInfo.sendsTo: Profile[]`, `maySend(from, to): boolean`

- [ ] Tests: off for a new profile; one direction does not give the other; a save without the field keeps it; an unknown id is dropped; removing a profile takes it out of the others.
- [ ] Implement, page check of the switches in Edit, commit.

### Task 3: The move, in the session service

**Files:** Create `src/project.ts`, `src/moved.ts`, `src/move.ts`, `test/api.ts` (made-up API and profiles), `test/move.test.ts`. Modify `src/live.ts`, `src/reopen.ts`, `host.ts`.

**Produces:**
- `projectOf(profile, cwd): string`, `linkOf(profile, cwd): string | null`
- `type Move = { from: Place; to: Place; kind: "whole" | "brief"; state: "starting" | "done" | "failed"; at: number; text: string; why: string; made: string[]; reads: string[]; file: string; told: boolean }`, `moves(): Move[]` (both services), saved only by the session service
- `POST /api/sessions/:id/move { profile, to, kind, brief?, text, photos, mode, model?, effort? }` gives 201 with the new session; `cancelmove`, `dropmove`; `POST /carried { id }`
- The snapshot has `moves: true` and `move: { went?, came? }`

- [ ] Tests with the made-up API: whole move works (memory of the old words, subagents, tasks, original closed, no temporary file); refused target (original open, text in the note, nothing left); direction off, also for brief; link; foreign folder; folder gone; two presses; cancel; restart before and after the good answer; brief reads only the one file; a queued message goes along.
- [ ] Implement, run, commit.

### Task 4: The page service and the dialog

**Files:** Create `src/room.ts` (usage of a profile), `src/targets.ts`, `src/separate.ts`, `src/brief.ts`, `test/targets.test.ts`. Modify `server.ts`, `src/link.ts`, `src/marks.ts`, `src/tokens.ts`, `web/src/{moves,panels,palette,foot,live,state,types}.ts*`, page check.

**Produces:**
- `roomOf(profile): Promise<Room>`, `type Room = { known: boolean; windows: { name: string; used: number; resets: string | null; model?: true }[]; extra: boolean; models: ModelInfo[] }`
- `GET /api/sessions/:id/targets`, `GET /api/sessions/:id/brief`, `GET /api/profiles/room`, `POST /api/profiles/separate { profile, cwd }`

- [ ] Tests: each block and warning; tokens from before the cut do not count; pins, tell and ticket move; separation keeps the memory, refuses while a session runs, and leaves the other folder as it was; the brief keeps its limit.
- [ ] Implement, page check of the dialog on both sizes, commit.

### Task 5: Usage of every profile

**Files:** Modify `web/src/usage.tsx`, page check. Uses `GET /api/profiles/room`.

- [ ] One line for each profile above the token counts. Commit.

### Task 6: Move several

**Files:** Create `src/several.ts`, `test/several.test.ts`. Modify `server.ts`, `web/src/moves.tsx`, page check.

**Produces:** `POST /api/moves { profile, to, kind, ids, text }`, `GET /api/moves?profile=`

- [ ] Tests: one after the other; the first refusal of the target stops the rest; a session that cannot start is named and the next one goes on.
- [ ] Implement, page check, commit.

### Task 7: Whole check

- [ ] README part; `npm run check`, `npm test`, `npm run build`, the whole page check, screenshots looked at, one fresh reviewer for the branch, fixes, commit.
