# Session labels: know a session without reading its title

Status: approved on 28 December 2026. Approach B.

## Why

You lose track of which session is which, because you forget its name or it still has a default one.
Measured on 28 December 2026: 103 sessions in the lists, 14 of them live. 18 share their title with another session.
6 have the same title in 5 different folders.

## Goals

- You put a label on a session, and see it wherever you choose a session.
- Setting one takes two clicks: open the picker, choose.
- When you forgot what a session is about, the list tells you without opening it.

## Not in this change

- Labels that Hwee sets by itself. You chose to set them by hand.
- Labels in notifications and in the browser tab.
- Filters or groups by label. Uploaded pictures.
- Names that Claude suggests.

## It fails if

- A label looks like a status. Round dot: status. Square tile: which session.
- A label is lost after /clear or after a move to another profile.
- The computer and the phone show different labels.
- A list without any label looks different from today.

## Approaches

- A. Hwee gives every session an icon and a colour by itself, and you can change it. Nothing to remember, but you must learn random icons.
- **B. You set a label by hand. Chosen:** each label means something to you. A session that you do not label looks as it does today.
- C. A colour from the folder or the ticket. 29 of the 54 sessions of one profile are in one folder, so they would look the same.

## The label

- A small square tile. It holds one emoji, or 1 to 3 letters or digits, such as 🚀, PR or 782.
- An optional colour: one of the 6 that profiles use. They follow the theme. Without one the tile is grey.
- Two sessions may have the same label. The picker says which listed session has it already.
- The word in the page is "Label". "Colour mark" in Settings is about profiles already.

## Set it

- The picker: a field for the text, 24 ready emoji, 6 colours and "None", then Save and Remove. A press on a ready emoji saves at once, with the chosen colour. The keyboard of the device can type any other emoji.
- It opens from the header of the open session, the session menu, the More panel of a row, and the command search.
- As soon as one session in the list has a label, the list has a column for tiles. There, a row without one shows an empty tile when the mouse is on it. A click opens the picker.
- It works for every session, also for one that a terminal holds or that is stopped.

## See it

- Rows of the list, cards of "Needs you", the header, the "Next" button, the command search and the Server panel.
- The search of the list also finds the text of a label.
- On a phone the tile is before the title. The status dot keeps its place.
- A screen reader says the label before the title.

## The recall card

- With a mouse or the keyboard: after half a second on a row, a card beside it. On a phone: the same lines in the More panel.
- It shows your first message, your last message, the folder and branch, the ticket and the pull requests. Each part at most 3 lines.
- It is asked for when it opens, never with the list. While it loads, the card shows what the list knows. If it fails, it stays with that.
- It never covers the row that you point at, and Esc closes it.

## Rename

- The More panel of a row gets Rename, for sessions that Hwee controls. Today it is only in the menu of the open session.

## Data

- In the marks file of the page service, beside pins and tickets: for each session ID, the text and the colour. The newest 1,000 stay.
- After /clear, and after a move to another profile, the new session gets the label. The old one keeps it, as with tickets.
- A session made with Copy or Edit starts without a label. Two live sessions with the same tile would be the problem again.

| Request | What it does |
|---|---|
| `POST /api/sessions/{id}/label` with `{ text, colour }` | Saves it. An empty text removes it. Answers 400 for a text that is too long or an unknown colour. |
| `GET /api/sessions` | Also gives `labels`: by session ID, only for the listed sessions. |
| `GET /api/sessions/{id}/recall` | The lines of the recall card. |

- The page shows a new label at once. If the save fails, the old one comes back with a message.

## Tests

- Saving: limits of the text, emoji made of several code points, unknown colour, removal, the 1,000 limit.
- The label after /clear, after a move, after Copy and after Edit.
- Pages: list with and without labels, phone, header, light and dark, all six themes.

## Left to the builder

- The 24 emoji, the size of the tile and the exact place of the recall card.
