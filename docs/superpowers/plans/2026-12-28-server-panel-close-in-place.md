# Server panel, close in place: Implementation Plan

> Execution: native, in one session, after the design was approved.

**Goal:** close several sessions in the Server panel without losing the panel.

**Architecture:** the list keeps its own rows. A pure module joins each new measurement into them, so order, ticks and closed rows stay. One question at a time lives in the panel, and Esc closes it first.

**Tech Stack:** React, TypeScript, node:test, the page check with Playwright. No new package.

**Spec:** `docs/superpowers/specs/2026-12-28-server-panel-close-in-place-design.md`

## Global Constraints

- No new endpoint and no change to stored data.
- Idle for 4 hours or more is ticked at the start. Terminal sessions are never ticked and always ask.
- Text in learner English, as in the rest of the page. Buttons are 44 px high on a phone.

## Review Focus

- A process keeps its number for some seconds after its close: the row must stay "Closed".
- A double click on Close, on a question and on "Close selected": one request for each session.
- A session gets work between the tick and the close: it stays open and says so.
- The measurement fails in the middle: the rows stay, the error shows.
- Many short processes come and go: rows without a session leave without a trace.

## Task 1: the rows (`web/src/uses.ts`, `test/uses.test.ts`)

Produces: `type Row = { user: User; tick: boolean; step?: "closing" | "closed" | "ended"; note?: string }`, `isIdle(u)`, `canTick(row)`, `merge(rows: Row[], users: User[]): Row[]`, `change(rows, pid, part: Partial<Row>): Row[]`.

- [x] Tests: order stays when sizes change, new ones last; a working one loses its tick and does not get it back; a closed row keeps its name while the process still ends; one that left by itself is "ended", and is dropped when it had no session.
- [x] Implement, run `node --test test/uses.test.ts`.

## Task 2: the panel (`web/src/server.tsx`, `web/src/actions.tsx`, `src/usage.ts`, `public/app.css`)

- [x] `actions.tsx` exports the words `lost(stops)` and `losses(session, holder)`. `src/usage.ts` adds `answeredAt` to the session of a user, so a close counts as read.
- [x] Order: state, sessions, tests and servers, left over, over time (folded, loads when open), disk.
- [x] Row, question, bar for several, left over and Empty in place, as in the spec. The confirm window of this panel goes away.

## Task 3: the page check (`page-check/fixture.ts`, `page-check/scenarios.ts`)

- [x] The fixture has its own list of users, and drops one that closed.
- [x] The `server` scenario follows the new order. A new scenario `serverClose` has every line of "Checks" in the spec, for desktop and phone.

## Task 4: verify

- [x] `npm run check`, `npm test`, `npm run build`, the whole page check, and a look at the pictures in light, dark, phone and small phone.
