# My Chrome: Claude works in the browser that you already use

Status: approved on 30 December 2026, with the four answers in "Decided". All three steps of "Release" are built on this branch, not released.
A test outside this repo came first, see "What the test showed". What the build changed is in "What the build showed".

## Why

Claude's own browser runs on the computer of Hwee. It starts without your logins, and some sites block it.
Your own Chrome has the logins, but it is on another computer. Today the only way to it is a tunnel to port 9222. That tunnel must be kept open
by hand, and it gives Claude the whole browser: every tab, every cookie, every site.
Playwright has an extension for this, but it accepts only a server on the same computer.

## Goals

- Claude uses your Chrome on your computer, with your logins, from any session. No tunnel and no open port on your computer.
- You choose which Chrome and which sites. Your OK is given in Chrome, not in Hwee.
- One press ends it, in Chrome or in Hwee.
- The Browser panel shows it as it shows Claude's own browser, also on your phone.

## Not in this change

- Sending something from Chrome to Claude: an element, a text, a picture. This is the next step, when this one is in use.
- The number of "Needs you" on the button of the extension.
- Firefox, Safari, Chrome on a phone, and a conversation inside the extension.
- Tabs that you opened yourself. Claude gets new tabs in a group of its own.
- Changing the answers of a site for a test (`browser_route`). Claude's own browser does this.

## It fails if

- Claude opens or reads a page of a site that you did not allow: by address, link, redirect, popup, frame or a raw browser command.
- Claude gets a login cookie that is closed to scripts, a file of your computer, or its clipboard.
- Claude looks at a page while there is a password in it that Claude did not type.
- Claude can give the OK itself.
- Anything still works after Stop, or after Cancel on Chrome's debug bar.
- A Chrome that sleeps or is closed leaves Claude waiting without an error.

## Approaches

- **A. Keep the tunnel to port 9222.** No work. No limit on sites, and the tunnel breaks.
- **B. An extension of our own, made from Playwright's.** Chosen. It is about 1,500 lines, Apache 2.0, and its new version already speaks the
  browser's own protocol over a WebSocket. Claude keeps the Playwright tools that it uses today, so the hold and the panel stay as they are.
- **C. Claude in Chrome, from Anthropic.** Nothing to build, but its documentation says that it does not work with WSL.
- **D. Playwright's extension without a change, and a small program on your computer that passes everything on.** One more program to install and to
  keep running, and no limit on sites.

## What you see

### Connect a Chrome, once

1. Settings, Security, "Connect a Chrome" makes a line. It works once, for 5 minutes.
2. Press the Hwee button in this Chrome. It reads the line from the page, so there is nothing to copy. For another Chrome you can still copy it.
   Give this Chrome a name, such as "Mac, private". Each Chrome profile is a Chrome of its own.
3. Settings, Security lists each Chrome with its name, when it was last here, and "Remove".

The name shows everywhere. In the test the wrong profile was connected first, and nothing said so.

### Use it in a session

| Moment | In Hwee | In Chrome |
|---|---|---|
| You press "Use my Chrome" in the Browser panel | "Say yes in Chrome: Mac, private" | A small window: the session, the sites that you always allow, Not now, **Allow** |
| You said yes | The panel shows the tab, and the name of this Chrome | A tab group with the name of the session, and Chrome's debug bar |
| Claude wants another site | Claude's question: "Allow shop.example.com in Chrome" | A small window: the site and the session, No, Always allow, **Allow** |
| Claude needs a login | The handoff, as today | You log in there, or in the panel |
| A password is in a page | "A password is in the page. Claude waits" | The same, on the button of the extension |
| Chrome is closed or asleep | "Mac, private is not connected" | |
| You stop | "Stop using my Chrome" | Stop, or Cancel on the debug bar. Both end it for every session |

- In the small window no button has the focus, and the buttons work after half a second. So a key that you were just typing cannot say yes.
- While a session uses your Chrome, its own browser is refused, so it is always clear which one Claude means.
- Pressed on the phone, it waits for your yes at the computer.
- The window says "Hwee says this is for:" before the name of the session, because Chrome cannot check that name.
- No answer in 5 minutes counts as no. After 30 minutes without a step of Claude the access ends, as Claude's own browser closes today.
- The extension is off until you turn it on, and also after a restart of Chrome.

## How it works

The path: Claude's Playwright tools, a local port of the page service, the WebSocket that the extension opened, the extension, the tab.

### The connection

- The extension opens a WebSocket to the address that you use for Hwee. The first message has its secret, so the secret is in no address and in no log.
- Hwee keeps only a hash of the secret, as for logins. A removed Chrome is cut off at once. It then turns itself off and does not try again.
- The rules of a terminal hold here too: refused on the public address, and while a Funnel hides who comes. The origin must be the extension that this Chrome was connected with.
  Any extension can try to connect, but only with your line. An extension that is loaded by hand has a number of its own on each computer, so Hwee cannot know it before.
- The extension gives a sign of life every 5 seconds, and Hwee answers. Hwee cuts the line after 16 seconds without one. Claude then gets a clear error.
  Never the other way round: in the first build Hwee asked, and a sleeping Mac woke up for it, 8 seconds of every 10.
- After a break the extension tries again, first after half a second, then slower, up to 30 seconds. It finds its tab group by its number, not by its name.
- Both sides say which version of the messages they speak. An extension that is too old says "Update both".

### The session

- "Use my Chrome" adds one more Playwright server to the session, with a name of its own. So an "always allow" for the other browser does not count here.
- It joins a port that only this computer can reach. The port stays the same after a restart, so an open session goes on after an update of Hwee.
- The name of its tools fits the rule for browser tools, so taking control, "Done, continue" and the rule about passwords work without a change.
- The panel already knows a browser that Playwright did not start: it never closes it and never changes its size.

### Who decides

**The extension decides, never Hwee.** Claude has a shell on the computer of Hwee. So it can change Hwee, and it can write to the local port without
Playwright. It cannot change your Chrome. Everything that Hwee checks is only for a better message.

1. **A list of permitted commands.** What is not on it is refused. Playwright's extension has it the other way round: a list of 9 forbidden ones. In the test
   one command that it forgot read a page of a site that was not allowed. Others wrote and deleted cookies of any site.
   A permitted command can still carry something bad, so some are also looked into: a file in a drag, a paste, the answer of another site.
2. **The sites, three times.** Chrome itself blocks every other site in these tabs, for the page and for frames. The extension also looks at each
   address that Claude opens, and answers nothing about a tab that is on another site.
3. **Exact names**, see "Decided". "accounts.example.com" does not open "mail.example.com". Only "www." counts as the same site.
   **Hwee itself is always closed:** on its page Claude could press "Allow once" on its own requests. It is the address of the line, with its port, and no yes opens it.
   Another port of the same computer works, so Claude can still test an app there. If you use Hwee under a second address too, that one is closed only until you allow it.
4. **No secrets.** Commands that read cookies are not on the list. Cookies and `Authorization` are taken out of all headers, and so is the body of every request.
5. **No files and no clipboard of your computer.** The command that gives a path to a page is not on the list. A drag with a path and a paste are refused.
   An upload still works: Playwright sends the content of a file from the computer of Hwee.
6. **The password.** While a password field has a text that Claude did not type, Claude gets no picture, no text, no script and no console of that tab.
   This includes a password that Chrome filled in by itself. It ends when the field is empty or the page is gone. The user can also press
   "Continue anyway".
7. **Stop means off.** Cancel on the debug bar turns the extension off. Without this, Playwright opened a new tab by itself and went on.

### Pages that need care

- **A site that is not allowed:** Claude reads "is blocked" at once, not after 30 seconds, and its instructions say to ask you.
- **A frame of another site** stays empty until you allow that site. Some logins, captchas and payment forms are such frames. The button of the extension lists
  what was blocked in this page, each with "Allow". It does not ask by itself, because of the many frames with advertising.
- **A popup** to an allowed site joins the group. Another one is closed.
- **A page with a bad certificate:** Chrome lets no extension in, and Claude would wait for ever. The tab goes to an empty page, and Claude gets the error.

## What stays possible

Say this in the guide, in plain words:

- On an allowed site Claude can do all that you can do there: send, buy, delete. A page can also contain false instructions for Claude. So allow few sites,
  and no mail or bank without a reason.
- Claude sees what is on an allowed page. In the test this was a message about a payment.
- **An allowed site is open to every session, not only to one.** The local port takes every program that runs as you on the computer of Hwee, and each can give
  the name of another session. So the sites belong to the Chrome. Stop ends them for all.
- An allowed page can load pictures and scripts of other sites, as every page can. Claude sees such a picture on the page. It cannot read the answer itself.
- A script on an allowed page can read the cookies that the site leaves open to scripts. The important ones are normally not.
- A popup to a site that is not allowed still sends one request, with its cookie, before it is closed. Claude reads nothing of the answer. No way to stop it was found.
- A script that Claude left in a tab before the password came can copy the password, also after the page is loaded again. A login in a tab of your own is safe from this. Text in a closed shadow root is not seen by the rule either.
- What you type through the panel of Hwee counts as Claude's, because it comes over the same line. The panel itself warns about a password that is still there.
- A site that already has the right to read the clipboard keeps it.
- A download goes to your computer.
- Invited people can use a session that has your Chrome. They cannot connect it, and they cannot allow a site.

## What the test showed

"Mac" is Chrome 159 with 15 ms to Hwee. "Here" is Chromium on the computer of Hwee.

| What | Result | Where |
|---|---|---|
| Your logins are used, without a new login | Yes, in the normal profile | Mac |
| Open, click, type | 343, 941, 235 ms | Mac |
| Cancel on the debug bar, and a second session after it | Access ends | Both |
| Stop in the extension | Access ends | Here |
| Hwee stopped for 3 and for 38 seconds | Back 4.6 and 1.6 s after it ran again, same tab | Here |
| Chrome frozen | An error after about 14 s, and back after it woke | Here |
| The panel shows a tab, also in the background | Yes, and a click works. One run on the Mac gave one empty picture | Both |
| Address and popup to another site | Claude reads nothing | Both |
| Link and redirect to another site | Claude reads nothing | Here |
| Frame of another site | Was readable. Closed with the rule for frames | Here |
| Login cookie in the headers | Was readable. Closed | Here |
| Raw commands: write and delete cookies, load another site, clear its data | All got through. All refused with the list | Here |
| Raw command: a file of the computer, by path | Refused, the page got nothing | Here |
| Raw command: a file of the computer, by drag | Was readable. Closed | Here |
| Raw command: the answer of a picture or script of another site | Came empty for a web page. Refused now | Here |
| Speed with the list: open, click, type | 56, 575, 20 ms, as before | Here |

### Not tested yet

- The finished extension on a Mac through the `https` address of Tailscale. The way itself is open: a WebSocket with the origin of an extension came
  through that address to Hwee, with its origin unchanged. A long connection, and sleep and wake, are still to be tried there.
- The password rule. It was not built in the test. A password that Chrome filled in is the hard case.
- Taking the body out of every request. Also not built.
- The clipboard. A paste is refused, but the test could not show that it leaked before.
- A login with a captcha or a payment frame, when frames are blocked.
- On the Mac: every row that says "Here". The Mac had an older version, with none of the fixes for frames, headers, names, the list and the drag.

### Known fault without a cause

While the panel showed the tab, Claude's picture of the page was cut to its top left quarter, on a screen with double density. In the run where the
panel showed no picture, it was whole. Find the cause before the release: Claude would work with a wrong picture.

The build did not show it again: with the panel open, on a screen with double density, Claude's picture was whole. That was Chromium on the computer of Hwee, so look once on a Mac.

## What the build showed

- **Back.** Chrome keeps a page in its memory and shows it again complete, without the usual messages. Playwright then waited for ever, and the password rule
  did not hear of the page. The extension now loads such a page again. Chrome keeps only pages that came by GET, so no form is sent twice. Text that was typed there is gone.
- **A tab in the background** is drawn about once in a second, or not at all. A click took 2 seconds and a picture had no end. While Claude does a step, the extension
  asks Chrome for a live picture of 16 by 16 points, and throws it away. The slowest step went from 3.0 to 0.6 seconds, and a middle one takes about 30 ms.
- **A frame of another extension**, for example of a password manager, throws our extension out of that tab. Chrome gives no way around it. Claude gets an error, and opens a new tab.
- **A password in the page** made Claude's step wait 30 seconds and end with only "Timeout". Hwee now refuses the step at once and gives the reason.
- **Who the session uses is asked every 2 seconds** by the panel. While the session service restarts, the panel keeps the last picture.

## Decided

1. **How it is installed.** By hand, from a folder (changed on 31 December 2026: the store costs money). The other way was the Chrome Web Store: one press, and it updates by itself.
   The file is on the page of each release, and never comes from a Hwee: Claude can change the files there, and the extension is what holds Claude back.
   Nothing updates it. So it tells Hwee its version, and both say when there is a newer one. The release stops when the extension changed and its number did not.
2. **How long an allowed site stays allowed.** Until Stop, or 30 minutes without a step of Claude. "Always" would be fewer presses, but then
   every later session has the site without a question.
   **Changed on 31 December 2026:** the field for the first site is gone, because Claude knows which site it needs and the window asks for it. "Always allow" is there too, beside "Allow".
   It is kept in Chrome, never in Hwee, and opens nothing by itself: a session still needs your yes to use this Chrome, and that window lists these sites. Stop, 30 minutes and a restart
   of Chrome end the access, not the list. "Remove" and "Forget this Chrome" do. Hwee does not hear which sites are kept.
3. **Exact names, or everything under a name.** Exact names. With "everything", an OK for a login at a big company would also open its mail.
   The cost: a login that goes over two or three names asks two or three times.
4. **Port 9222.** It stays until this has worked for two weeks, then remove it from your settings. Two ways to the same Chrome means that one has no limits.

## Tests

- **The attack**, for every change of the extension: raw commands on the local port, without Playwright. Each command that is not on the list must be
  refused, and nothing of the other site may arrive. The permitted ones are tried with bad content: a path, a paste, the number of another tab.
- **The sites:** address, link, redirect, popup, frame, a name under an allowed one, a site that you take off the list while Claude is on it.
- **The password:** typed by you, filled in by Chrome, in a frame, and typed by Claude. The body of the login request.
- **The connection:** a wrong secret, a removed Chrome, the public address, another origin, an old extension, a frozen Chrome, a restart of Hwee.
- **The session:** two sessions at once, two Chromes, Stop in each place, no answer to the question.
- **The page**, on a computer and on a phone: every row of the table above.
- **Where they are:** `test/chromes.test.ts` for the connection, `test/chrome-rules.test.ts` for the names and the list, `test/my-chrome.test.ts` with a real Claude Code,
  `check:extension`, `check:attack`, `check:tools` and `check:whole` with a real Chromium and a real Hwee, and the scenarios `chromes` and `myChrome` of the page check.
- **By hand on a Mac, before the release:** a password that Chrome fills in, a login with a captcha, Cancel on the debug bar, sleep and wake, and Claude's picture on a screen
  with double density while the panel is open.

## Release

1. The connection through the `https` address, connecting a Chrome, and the list in Settings.
2. The extension with all rules of "Who decides", and the attack as a test.
3. The panel and the question of Claude.

All three go out as one version. The code of the extension is in this repo, in a
folder of its own, with the licence of Playwright and a note of what was changed.
Claude's instructions and the session part change, so this update restarts open sessions once.

If it goes to the Chrome Web Store later, this is what the store asks for: a clear word about the data before you agree (on the button, above "Agree and connect"), a page about privacy ([docs/privacy.md](../../privacy.md)),
icons of 16 to 128 points, and a reason for each permission.
