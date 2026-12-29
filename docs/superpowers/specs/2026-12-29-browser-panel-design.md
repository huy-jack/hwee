# Browser panel: one page, one bar, one button

Status: approved on 29 December 2026, from a clickable prototype.

## Why

Claude opens a website and needs you for a login. Today that is split over two places. You open the panel, take control,
log in, then go back to the question in the conversation, choose "Done" and send it: 4 presses, or 5 with "Give back".
Around the page are up to 6 rows of controls. On a phone a page of 1280 px is squeezed into 350 px, so nobody can read the form.

## Goals

- A login takes 2 presses in Hwee: "Take control" and "Done, continue".
- The page is the largest thing in the panel, on every device.
- One bar at the bottom always says who has the browser and what happens now, with at most two buttons.
- A login form is readable on a phone.
- "No browser is open" shows only when that is true.

## Not in this change

- A pointer that shows where Claude clicks. The bar says it in words.
- A small live picture of the browser in the list or in the question. Each one needs a process of its own, and there are at most 4.
- Marking a place on the page with a comment for Claude.

## It fails if

- Claude can look at the page before a password is out of it, or before you said that you are done.
- Claude's page keeps the width of your phone after you gave it back.
- Your answer goes to Claude but the browser stays yours, or the other way round.
- A question from Claude that is no handoff loses its choices.

## Approaches

- **A. Hide the buttons that a computer does not need.** Little work. The login stays split over two places.
- **B. One bar, and the question and the browser act together.** Chosen: it is what the tools for this do. Cloudflare Browser Run
  hands over with instructions and takes back a "Done" or "Failed". BetterWright has the reason and "Done, resume agent" in one bar.
- **C. Control on every click in the page, as in the dashboard of Playwright.** No button at all. But a click while Claude works
  would stop Claude. So B takes this only for the moment when Claude waits for you anyway.

## What you see

### The bar

| Moment | Text | Buttons |
|---|---|---|
| Claude asks for you | Its question, and "Click the page to start" | Skip this, **Take control** |
| You asked for control, a step still runs | Claude finishes its step first | Cancel |
| You have control | You have control. Claude waits and cannot look at the page | **Done, continue**, or "Give back" when Claude did not ask |
| A password is still in the page | A password may still be in the page | Continue anyway, **Back to the page** |
| Claude works | What it does now, and its step before that | Take control |
| Nothing runs | You are watching, and its last step | Take control |
| The connection broke | Connection lost. Trying again | none |

"Done, continue" gives the browser back first, and only then answers "Done". When a password is left, nothing is answered.

### A handoff

A question is a handoff when the session has a browser open, it is the only question, and it has the choices "Done" and "Skip this".
Claude's instructions already ask for exactly these two. Its card in the conversation has "Take control", "Skip this" and a way to write
an own answer. Every other question looks as before.

Claude's instructions now ask for a short question ("shop.example.com needs your login"), because the page explains the buttons itself.

### Above the page

Tabs, only when there are two or more. Then one row: Back, Reload, the address, a menu, and the button that closes the panel.
The menu has: Copy address, Open in my own browser, Larger, phone width or computer width, Write the text first (phone),
Close Claude's browser, Clear logins. On a phone, Back and Reload are in the menu.

### On a phone

- The panel fills the screen.
- When you take control, the page gets the width and the height of the panel. When you give it back, it gets its own size again.
  A menu row turns this off. Chrome on your own computer keeps its size.
- The keys Tab, Enter, Paste, Up and Down show only on a device without a mouse, and only while you have control.

### No page to show

- **No browser:** one field, "Ask Claude" sends it. What you wrote in the message box stays there.
- **Claude's browser should be open, but Hwee cannot find it:** says so, and offers to ask Claude to open it again.
- **Hwee restarted:** as before.

## How it works

- The page service already knows who has control. New: the process of a panel can give the page another size, and notes the size it had.
- The order when you give back: look for a password, put the size back, release the browser, answer the question.
- The browser of Playwright's MCP server has no fixed size that Playwright knows. There Chrome's debug protocol sets the size, for the
  connection of the panel only.
- When the browser closes, the size of the phone is forgotten, so Claude's next browser has its own size.
- After each change of the size the pictures start again, because a page that stands still often sends no new one.
- The size also goes back when the connection breaks, when you close the panel and when the page service stops.
  While that happens Claude is still kept out, because your control lasts 2 minutes without a sign of life.
- Only one panel at a time can change the size: a second one would note the changed size as the own size of the page.
- Hwee notes for each session if Claude has a browser open. When that is so, the last step is older than 10 seconds and no browser
  is found, the panel says that it cannot find it.

## Tests

- The real browser: another size, a second tab, the size after giving back and after a lost connection, and no change without control.
- The page, on a computer and on a phone: every row of the table above, the login in 2 presses, the password that is left,
  a question that is no handoff.

## Release

Claude's instructions are in the session part. So this update restarts open sessions once.
