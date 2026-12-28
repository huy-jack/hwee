# Server panel: close sessions in the list

Status: approved on 28 December 2026. Approach B.

## Why

You open the Server panel to free memory, so you often close several sessions in a row.
Today each close replaces the panel with a confirm window. After it the panel is back at the top, or gone.
Measured with the page fixture: scroll, "Show all" and "14 days" are lost after a close or a Cancel. After a terminal session, or Esc, no panel is open.

## Goals

- One click closes an idle session. The panel, its scroll place and its open parts stay.
- What to close is the first thing you see.
- Nothing that still works stops without a question that names it.

## Not in this change

- Ending a dev server or a test that a session still uses.
- A separate page, or sorting by column.
- Changes to the confirm windows in other parts of Hwee.

## It fails if

- A second fast click closes another session.
- A ticked session is not visible in the list.
- A terminal session closes without a question.

## Approaches

- A. Keep the confirm window, restore the place. Smallest change, but two clicks for each session and the window still swaps.
- **B. Act inside the list. Chosen:** the panel never goes away, and the rule is the one of the main list.
- C. A full page with a sortable table. Too much for about 15 processes.

## Order of the panel

1. State: the sentence, then the memory and disk tiles. Swap and Windows memory stay folded.
2. Claude sessions.
3. Tests and dev servers, then Left over.
4. Memory and disk over time: folded. The history loads when it opens.
5. What fills the disk.

## A session row

- All rows show. "Show all" goes away, because a ticked row must never be hidden.
- The name is a link. It closes the panel and opens the session. A process without a session has no link, box or button.
- The order is by memory when the panel opens, and then stays. New processes come at the end. The numbers still refresh every 15 seconds.

| The session is | On Close |
|---|---|
| idle, open in Hwee | Closes at once with the look-then-close call (`closeidle`). If that call says something still runs, the row asks and names it. |
| working or waiting for you | The row asks first, then calls `close`. |
| in the background service | Idle: stops at once (`stop`). Working or waiting: the row asks first. |
| in a terminal or another app | The row always asks, with the same warning text as today (`end`). |

- States of a row: normal, asks, closing, closed, failed.
- "Closed, about 212 MB back" stays in its place, without a button, until the panel closes. The amount is the last measured size.
- A failure shows its text in the row, and the button is back.
- An older session service has no look-then-close call and answers 404. Then the row asks, as the main list does.
- One question is open at a time. Esc closes the question first, and the panel with the next press.
- The keyboard focus stays on the row, never on the Close button of the next one.

## Several at once

- Sessions of Hwee and of the background service have a tick box. Terminal sessions have none.
- Idle for 4 hours or more is ticked when the panel opens. A row that comes later has no tick, because this button asks nothing. Your own ticks win.
- Working sessions and sessions that wait for you can not be ticked. One that gets work loses its tick.
- One button, "Close 7 selected (1.5 GB)", stays visible at the bottom while the list is on the screen. It asks nothing more: the ticks are the choice.
- Before it starts it reads the list again and skips what has new work. Hwee's own sessions go through look-then-close, so one with background tasks stays open and its row asks.
- They close one after the other. One failure does not stop the rest.
- With a session service from before 1.27, nothing can look first. Then one question covers all of them.
- Beside it: a link to the setting for automatic close. When the setting is on, it says after how many hours.

## Left over, and Empty

Both ask in place, with the same text as today. The list of left over processes is open when the question shows, so you see what ends.

## Known limit

A background-service session has no look-then-close call. The page reads the list again just before it stops one. In the moment between the two, it can still get work.

## Where it changes

The Server panel, its styles, the shared words for what a close stops, and the page check with its fixture. No new endpoint and no change to stored data.

## Checks

Page check, on desktop and phone:

- Two idle sessions close with two clicks. The scroll place, "14 days" and the open parts are the same after each.
- A double click closes one session.
- A session with a background task stays open and its row names the task.
- Terminal: asks, Cancel keeps the panel, Close keeps the panel.
- Esc closes the question first, then the panel.
- Selected: one is skipped because it has new work, one fails, the others close.
- 404 from an older session service: the row asks.
- A refused new session, "See what to close": a session row is visible without scrolling.

The fixture must drop a closed session from its list, because now it always returns the same one. The present check presses "Show all" again after a close, so it is changed.
