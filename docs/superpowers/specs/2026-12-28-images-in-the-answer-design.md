# Images, videos and sound: in the answer, in groups, and easy to clean up

Status: approved on 28 December 2026. Approach B.

## Why

You want to see what Claude made without a search for it. Today an answer has only links, and most of them do not open.
The sidebar shows all pictures as one list without names, also the many that Claude only looked at for itself.

Measured on the conversations of the last 30 days:

- 4,082 different pictures in 182 sessions. The largest session has 441, one request up to 45.
- An answer names 6% of the picture files. The rest are checks of Claude.
- 158 of 558 links to media files open (28%). For 89 more, the full path is elsewhere in the conversation. 156 paths were never written, so no page can find them.
- The files that sessions name and that are still there take 2.8 GB. Of what could be deleted, 0.9 GB is older than 30 days. 42 of them are in Git, and finished videos of other projects are among the rest.
- An answer that names media names 2 files in the middle case, 4 or fewer in 90%, at most 12. Nearly always in a list, a sentence or a table.

## Goals

- What Claude wants you to see is in the answer, large enough to judge it.
- With many pictures you still know at once which ones to look at.
- You can free the space of files that you do not need, in one session or in all of them, without a risk for your projects.
- A link opens the file, or says that the file is gone. The full path is always readable, also on a phone.

## Not in this change

- Smaller copies of pictures (no tool for it on the computer). Pictures load only when they come on the screen.
- Pictures from the internet. They stay blocked: loading one can send data out.
- SVG files, a filmstrip, two pictures side by side in the large view, drawing on a picture.
- A jump to an answer that is not on the page yet.
- Markdown files: their links stay as they are.
- Deleting pictures out of a saved conversation (3 GB in all). That file belongs to Claude Code, and a change could break the conversation.
- Deleting by itself after some days. You always press.

## It fails if

- The conversation moves while a picture loads.
- A path is cut off, or only a mouse can see it.
- A picture of Claude's checks shows under "For you" and no answer names it.
- An old answer shows a newer picture and does not say so.
- A file is deleted that is in Git, that was there before the session, that you did not choose, or a video or sound file that a group button ticked for you.

## Approaches

- A. Repair the links, names in the sidebar. You still search.
- **B. Show what is for you. Chosen.** A, and media in the answer, with a rule for Claude.
- C. Show every picture. 94% of them are never named, so mostly noise.

## 1. The rule for Claude

A new rule beside the ones for commands, the browser and diagrams. It reaches only sessions that are open in Hwee:

> The page shows images, videos and sound files right in your answer. When a result can be seen or heard, show the user the few files that prove it: one Markdown image for each, on its own line, as `![short caption](/full/path/file.png)`. Videos and sound files use the same form. Always write the full path, from the first /, never shortened. Put the most important first, and "before" directly in front of "after". Do not show what you only looked at for yourself. When you make a new file only to show it and you can choose its place, save it in FOLDER, not in the project. Else give the path where it is, and do not copy it. This is for your answers here, not for files, commit messages, pull requests, tickets or posts.

FOLDER is `shown/<session>` in Hwee's own folder for files: one for each session, so a second `after.png` never replaces the one of another session. The browser tools cannot save there, so for them the path stays where it is.

## 2. In the answer

- **What counts:** a Markdown image in any text of Claude, and a plain path only in the text that ends a turn of Claude. Between its steps Claude also writes things like "shot-3.png is still wrong", and that is a check.
- Each of these files shows once in that text, below the paragraph, the whole list or the table that names it. Never inside a cell or a sentence. So old answers and terminal sessions get pictures too.
- Lines with Markdown images that follow each other become one set. The caption is the text in the brackets. Without one it is the file name.
- Nothing shows while Claude still writes that answer.
- Code blocks name files too, but never show them.

The set:

- All pictures of a row have one height, and each keeps its shape. So nothing is cut and a wide before-and-after strip gets its own row. Height about 210 px on a computer, 150 px on a phone. One picture alone: up to 420 px, never larger than it is.
- A page more than 2.5 times as high as it is wide shows its top, with the label "Tall page".
- Up to 6 show. Then "Show 6 more" opens the rest in place, and "Show less" folds it again. With 7, all 7 show. When more than 12 are left, the button opens the panel at this group: a phone could not hold 45 large pictures, and the text below would be far away.
- A tile is at least 88 px wide. A caption has at most 2 lines there, and all of it in the large view.
- The order is the one Claude wrote.
- A video is a tile with a play sign and its length. It plays in the large view. A sound file is a line with a player. A video file with only sound gets a sound sign on its tile.
- The server sends width and height, so the space is there before the picture. A video tile is always 16:9. When a session opens, the page waits up to 0.3 s for these sizes. What comes later is drawn in one step, and the line you read stays where it is.
- Below the set: the full folder, never cut, with Copy. It breaks onto new lines. Files from more than one folder: one line for each folder.

Labels on a picture, only when true: "Saved copy", "Changed later".

## 3. How a link finds its file

The server does this, because only it has the whole conversation:

1. The path as written, from the folder of the session at that moment.
2. A full path that ends with this name, from the steps of this conversation and their output, when the file is there. One fits: it is used. Several fit: a tap shows them with full paths, and you choose.
3. For a picture that Claude read: the copy in the conversation, with "Saved copy". It can be smaller than the file was.
4. Else the link is grey and says "File not found". A tap shows the path that Claude wrote.

A file that changed after your next message gets "Changed later". When the conversation has a copy from the time of the answer, that copy shows, and the large view has a button for the file as it is now. The computer also counts a Git checkout as a change, so the label can be there for the same picture.

## 4. The sidebar: groups that follow the answers

One group is one request: your message, and what came out of it. It is the order in which you remember the work, and it needs no names from Claude. Groups by folder or by file type were the other options: one request often uses many folders (61 in one session), and a type says nothing about the content.

- The card "For you": the newest group with its first 4 pictures and the first line of your message. The two groups before it are one line each, with their number. A tap opens the panel at that group. Then "All images and videos" with the number and the size on the disk.
- It replaces the lines for screenshots and for sound and video. Without anything for you there is only the last line.
- The panel "Images and videos" has two views, "For you" and "All", and a field to find a name. It starts with "For you" when there is something.
- The heading of a group has the numbers, the size and the time. The newest is open, the others are folded and load nothing. In "For you", groups are open up to 30 pictures.
- In "All", a group shows "For you" first, then "Claude's checks".
- When Claude looked at one file several times and it was different each time, the older ones are there too, as saved copies.
- Each picture has a name: the caption, the file name, or where it came from ("Browser", "Slack"). A check also has its time.
- All pictures of the session are in it, not only 200. Those of subagents are not, as today.
- A file that is named in two requests is in both groups, each with its own version when there is one. In one group a file shows once: under "For you" if it is there.

## 5. The large view

The window that diagrams use today, now also for pictures and videos. It replaces both views for pictures.

- It lies on top of what is open. Closing it, also with Esc or Back, leaves the panel, its open groups and its place as they were.
- The caption, "2 of 4", Previous and Next inside the same set or group, zoom, Save, and "Go to the answer" when that answer is on the page.
- The full path below, never cut, with Copy and the size in pixels.
- Arrow keys and, on a phone, a swipe go to the next one. Zoomed in, they move the picture.
- The next picture of the same size keeps the zoom and the place, so you see what changed between "before" and "after".
- A tall page starts at its top and at a width that you can read.
- The focus goes back to the picture you came from.
- A picture opened from a Markdown file or from a step of Claude uses the same window, and goes through its folder as today.

## 6. Clean up

**In one session** (the panel "Images and videos"):

- "Select" puts a tick box on each picture. A group has "Select the checks", never everything at once. Nothing is ticked at the start.
- "Select the checks" ticks only pictures. A video or sound file can be finished work that no answer named, so you tick each one yourself.
- The bar below says "Delete 14 (23 MB)". The question comes in the same place and names what is in it: "Delete 14 files, 23 MB? 2 of them are for you." The large view has Delete too.
- After it: "14 deleted. Undo".

**In all sessions** (the Server panel, "What fills the disk"): a row "Images and videos of sessions" with its size. It opens a list of the sessions, the largest first, each with "checks" and "for you" apart, and a choice of age: all, older than 7 days, older than 30 days. A tick there means only the pictures under "Claude's checks" of that session, never a video or a sound file. The first count reads all conversations (6 GB), so it runs only when you open it, shows how far it is, and is remembered. Only pictures in temporary folders count here: `/tmp`, the cache folder, the folder `.playwright-mcp`, and the `tmp` of a background job of Claude Code. A project of Git in such a folder is still a project. A look at the real data showed that about 770 of 2,127 checks (310 MB) were in project folders, for example proof for a ticket. Those go only by hand, in their session, where you see each one. What the answers show is read again at the moment of the press.

**Deleted files are not gone at once.** They go to "Recently deleted" in Hwee's own folder. Undo brings them back to their place for 7 days. After that they go for good. The row "Recently deleted" in "What fills the disk" has "Empty", as the other places have, and that frees the space at once.

**What can never be deleted here.** The server decides this again for each file, at the moment you press:

- a file in Git, or one that was there before the session started. It has a lock sign that says why.
- anything that is not a picture, video or sound file of this list. The page sends the numbers of the items, never a path.
- the target of a link: only a real file counts.
- a file that you gave: one that you attached, or named in a message.
- a file that changed since the list was made, or that another open session named. It stays, and the list says so.

After deleting, the answer shows the saved copy when the conversation has one. Else it says "Deleted" with the path.

## What it costs

- The first look at a conversation of 527 MB takes about 0.4 s longer (1.4 s today). After that only the new part is read.
- The rule is in the service that runs the sessions. So the update restarts the open sessions once.
- A phone loads the whole files: 0.3 MB in the middle case, 1.7 MB or more for one of ten.
- Deleted files need their space until the 7 days are over, or until you press Empty.

## How we know that it works

- The count of links again, through the new code: at least 44% open or show a copy (28% today).
- Tests for the rules of deleting: in Git, older than the session, behind a link, changed since, named by another session, a video among the checks, Undo when the place is taken again.
- Tests for: each step of the search, two files with one name, a file that is gone, a file that changed later, a list and a table, 45 pictures in one request, 441 in one session.
- Page checks on the five screen sizes: nothing is wider than the screen, the end of the conversation stays in place while pictures come in, no path is cut.
- One real session with the new rule, to see that Claude follows it. A real phone with 45 pictures, before the release.

## Order of the work

1. Links, the rule, pictures in the answer, the large view.
2. The groups in the sidebar and the panel.
3. Clean up: first in one session, then in all.

Each step works without the next one. They come in one release, so your sessions restart once.

## Calls of the builder

Names, file layout, the exact sizes within 20%, and how the server sends the lists.
