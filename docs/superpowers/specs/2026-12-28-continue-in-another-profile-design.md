# Continue a session in another profile

Status: approved on 28 December 2026. Approach A (full copy) with B (brief) in the same dialog.

Words used here: **original** is the session that you leave. **New session** is the one that starts in the other profile. **Source** and **target** are the two profiles.

## Why

One account runs out of its limit, or its plan is refused, while work is open in it. Today the work waits, or you start again by hand in the other profile and lose the conversation.
The saved conversations of one computer show limit stops on several days, once in both accounts for hours, and an account that refused every message for more than a day.

## Goals

- You continue the same work in another profile from the computer or the phone, in one dialog.
- Hwee says why a session stopped, and offers what fits that reason.
- Before you move, you see if the target can take the work.
- When a move fails, the original is as usable as before.

## Not in this change

- Automatic switching. At a limit the session stops and waits for you.
- Continuing by itself after a reset.
- Spreading work over accounts to save quota.
- Moving a session that is open in a terminal, in another app or in the background service. "Take over" brings it into Hwee first; then it can move.
- Going back into the original with the later messages. Going back makes a new copy.

## It fails if

- Anything goes to another account without your click, or in a direction that you did not turn on.
- The original closes before the new session gave a good answer.
- Two sessions with the same id exist in two profiles.
- A message that you wrote is lost.
- Hwee says that a target is ready when it does not know that.

## Approaches

- **A. Full copy. Chosen as the main choice.** The whole conversation goes to the target under a new id. All messages stay. The first message reads all of it again: 150,000 tokens for a middle-sized session here, 300,000 for the largest 10%.
- **B. Brief. Chosen as the second choice.** A new session starts with a short summary that Hwee builds itself. Cheap, but it can miss a detail.
- C. One session folder for both logins. Refused: two programs can write to one conversation, and Hwee uses the folder to know which login owns a session.

## What the tests showed

Tested on 28 December 2026 with Agent SDK 0.3.357 and Haiku 5.5, on one short conversation, with plugins and connections off.

| Fact | Result |
|---|---|
| Acme to Private, full copy with a new id | Works. Claude knew the earlier messages |
| Private to Acme | Not known: the Acme account refused everything |
| `--allow-account-switch` | Not needed. Same result with and without it |
| Claude's hidden reasoning from before | Not usable in the other organization. Claude Code sends an informational message about it |
| First message | 29,697 tokens written to the cache, 855 read from it |
| Second message | 312 written, 30,552 read |
| "Ready" of a new process | Comes after 0.15 s, also for an account that refuses. The refusal comes with the first answer |
| The copied file after the new session has started | Can be deleted: the new session has its own file with everything in it |
| The owner that Claude Code notes in the file | Stays the source organization |
| Usage of a profile with no open session | Can be asked in under 1 s and without tokens. For the refused account the answer has no windows at all |
| Limit state | Comes as its own event in the stream of a session, with kind, state and reset time. A refused message also has a kind (`rate_limit`, `oauth_org_not_allowed`, `authentication_failed`) |
| Limit state in a saved conversation | The refused message keeps the kind of limit, the reset time and, for a limit of one model, its name, all as fields. Seen in saved limit stops of both profiles |

## Permission for each direction

- Settings, Profiles, Edit has a new part "Sessions may continue in": one switch for each other profile. **All are off.** A new profile starts with all off too.
- The text at the switch: "The whole conversation goes to the organization of that account, with code and command output. This cannot be undone."
- A direction counts one way. Acme to Private does not turn on Private to Acme.
- A conversation keeps the limits of every profile that it came from. After a move from A to B, it goes on to C only when A to C is on too. A copy of it follows the same rule. Going back to A needs only B to A.
- It is saved in the entry of the source profile in `profiles.json`. When a profile is removed, it leaves the lists of the others.
- The session service checks it at each move, for a full copy and for a brief. The page alone is not enough.
- A direction that is off still shows in the dialog, without its button, with a link to the setting.
- The folder rule stays: a folder that belongs to one profile does not move to another. The dialog says which profile owns it.

## Why a session stopped

Hwee keeps the reason with the session, and shows it as a card above the message box and as a short line in the list.

| Reason | Card says | Choices, best first |
|---|---|---|
| 5-hour limit | When it resets | Continue in…, or wait |
| Weekly limit | When it resets | Continue in…, or wait |
| Limit of one model | Which model, when it resets | Another model here, Continue in… |
| Plan or seat refused | The text of Claude Code | Continue in…, Try again |
| Login ended | Which profile | The login command. No move: the account itself is fine |

- The reason comes from the typed events and error kinds, never from searching the text.
- When Claude Code waits for a reset by itself, the card shows too, with "Claude Code tries again by itself at 14:00". The session must not look like normal work.
- Extra usage: when the account pays for more and goes on, there is no card.
- The card goes away with the next good answer, or when the reset time has passed. Then it says "The limit has reset. Send a message to go on."
- A stopped session whose last saved line is such a refusal shows the same card. So it also works for one that ran in a terminal. When the fields are missing, the card says "Stopped by a limit. The reset time is not known." and offers Continue in… and Try again.
- A push notification says "Stopped: 5-hour limit, resets 14:00" in place of "Claude finished". It follows the switch for limit warnings and the quiet hours. One notification for each profile and reset, not one for each session. A session with "Tell me when Claude finishes" always tells you that it stopped, also when the limit warnings are off or another session told you already.

## The dialog "Continue in…"

It opens from the card, from the menu of a session and from the command palette. It is not there when only one profile exists.

```text
Continue "Fix export bug" in

  (•) Private      5-hour 12%    weekly 40%
  ( ) Team       not turned on                    Settings

  (•) Whole conversation     reads about 150,000 tokens again
  ( ) Short brief            about 3,000 tokens

  Message
  [ Go on from where you stopped.                            ]

  Goes to:   the organization of Private, with code and output
  Changes:   skills, plugins and connections of Private apply.
             The CLAUDE.md of Acme stays in the conversation.
  Stops:     1 background command

                                  [Cancel]  [Continue in Private]
```

- **Message.** A move always sends one, because only an answer proves that the target works. The box has what you were writing, else "Go on from where you stopped." You can change it. Messages that Claude has not read yet go along before it. The session service adds them itself, so none is lost or sent twice, and the dialog says how many there are.
- **Usage** is asked when the dialog opens and is kept for 5 minutes. Not known shows "usage not known", never a number.
- **Blocked** means: the direction is off, the folder belongs to another profile, the project folder is shared by a link, no login, or a limit that is used up. A blocked target cannot be chosen, and says why.
- **Warning only:** usage not known, 90% or more used, or a used-up limit in an account with paid extra usage. That last one says "This uses paid extra usage" and is never preselected.
- **Model.** The new session gets the model and effort of the original. When the target does not have that model, or its own limit for that model is used up, the dialog says so and offers the models of the target.
- **Numbers.** The tokens are those of the conversation alone. The instructions, skills and plugins of the target come on top, and the dialog says so. In a real move of a short conversation they were about as many again.
- **Preselected:** the only target that is not blocked, and the whole conversation. Claude Code does not say how long a conversation a model can take. So with a model other than the one of the original, and more than 180,000 tokens, the dialog warns that it can be too long. When it is, the target refuses, and the failed path runs.
- **Stops** names what ends in the original, with the words that the close question uses today. Without such work the line is not there.
- It obeys the memory guard for new sessions, and the maximum of 20 open sessions. The original counts too, until it closes.

## How a move runs

```mermaid
flowchart TB
  A["Check everything again"] --> B["Stop the turn of the original, take back unsent messages"]
  B --> C["Note the move as: starting"]
  C --> D["Copy, or build the brief"]
  D --> E["Start the new session, send the message"]
  E --> F{"First good answer?"}
  F -->|"Yes"| G["Close the original, move the marks, note: done"]
  F -->|"No"| H["Close the new session, delete what was made, note: failed"]
  H --> I["Original open, your text in its box, reason on the card"]
```

- This is a saga: ordered steps, each with an undo. The pattern is the one of "edit an earlier message": the new one first, then the old one ends.
- **A good answer** is the first text or tool call from Claude itself. An error message in the form of an answer is not one. Hidden reasoning is not one either.
- There is no fixed time limit, because a large conversation can need minutes. You can press "Cancel the move" until the first good answer; that runs the failed path.
- The page goes to the new session at once. Until the first good answer it says "Starting in Private. The original stays until Claude answers."
- The original is locked during this time: it takes no messages, and says why.
- **Tool calls:** the new session asks for permission as usual. The first tool call counts as a good answer, so a question that waits does not hold the move.
- What cannot be undone: the turn that Claude was working on in the original stays stopped. The dialog said so before.
- **Restart in the middle.** The note of the move is on disk. After a restart Hwee looks in the saved conversation of the new session: with a good answer it finishes the move, else it runs the failed path.
- **Pressed twice, or from two devices:** one move for each original at a time. The second one gets the state of the first.
- The first copy is written under the target's folder with a fresh id of its own, and deleted at the end of the move. So no id is ever in two profiles. The session list must not show it.
- The new session saves the whole conversation before the first answer. So the failed path deletes that file too, with everything else that was made.
- The note of the move keeps the time of the start. Only an answer after it counts: a copy has good answers from before.
- The space on the disk is checked first: it needs two times the size of the conversation. The largest one here has 527 MB.

## What goes along

| Thing | Whole conversation | Brief |
|---|---|---|
| Messages, answers, tool results | Yes | A few, see below |
| Title | Same title | Same title |
| Pin, "tell me when finished", ticket | Moves to the new session | Same |
| Model, effort, permission mode | Yes | Yes |
| Task list | Yes | Open tasks, as text |
| Records of subagents | Yes | No |
| Large tool results saved beside the conversation | They stay in the source folder. The new session may read that one folder, and it asks before it changes something there | No |
| Folder, branch and changed files | The same files on the computer | Same |
| Undo history of files, "always allow" answers | No | No |
| Running commands, background work | No. They stop | No |
| Open browser of the session | No. It closes | No |

## The brief

Hwee builds it without Claude, because the source account can be out. At most 12,000 letters:

1. The title, the folder, the branch and the names of changed files.
2. The ticket and the pull requests.
3. Tasks that are not done.
4. Your last 5 messages and Claude's last 3 answers, cut when they are long.
5. The path of the saved conversation, with the instruction to search in it for details and not to read it whole. The new session may read that one file.

The dialog can show the brief before you send it, and you can change it.

## After a move

- The original is closed and stays in its profile, unchanged, with "Continued in Private" and a link. The new session has "Continued from Acme" and a link. The links work across profiles.
- A message in the original asks first: "This work goes on in Private. Continue here anyway?" Both could change the same files.
- "Continue in…" works in the new session too, also back to the first profile. That makes a third session.
- Claude Code deletes old conversations, after 30 days if you did not change that. When the original is gone, the new session goes on, but its link, the large tool results and the file behind the brief are gone too. Hwee does not copy them: that would put more data in the other organization.
- The right to read the source folder stays with the new session, also after a restart of Hwee.
- Token counts: the copied messages keep their old times, so everything before the start of the move does not count as use of the target.

## Usage of every profile

Settings, Usage gets a part at the top with one line for each profile: 5-hour, weekly and the limits of single models, each with its reset time. It uses the same answer as the dialog. Hwee never asks in the background for a profile that nobody looks at.

## Move several

When a limit stops more than one session of a profile, the card says "4 sessions stopped by this limit" and opens a list with tick boxes. It has the same dialog with one target, one choice of whole or brief, and the sum of the tokens.

- Nothing is ticked at the start.
- They move one after the other. The first one that the target refuses stops the rest, because the others would be refused too.
- Each one that failed says why in its row.

## A shared project folder

The folder of one project in the Private profile is a link to the one in Acme. Everything that Private saves there lands in Acme, so a move from Acme to Private would not leave Acme.
Hwee finds such a link before the move, blocks that target and names the link. The dialog offers "Separate the folders", which asks first:

- The link becomes a real folder of the target. Inside it, only `memory` is still a link, so both profiles share the notes of the project.
- Nothing in the folder of the other profile changes. Sessions that the target saved there before stay there.
- It refuses while a session of the target runs in this project: its file would end up in two parts.
- Going back is one command, which the dialog shows after it is done.
- Tested with the real Claude Code: with only `memory` linked, it reads the notes, and it saves the session in its own folder.

## Order of work

Each step can be released alone.

1. Reason card, list line and notification.
2. Permission for each direction, and the whole-conversation move of one session.
3. The brief.
4. Usage of every profile in Settings.
5. Move several.

## Left to the builder

- How the two services share the work. Fixed rules: the session service starts and closes sessions, the page service alone writes your marks, and a page or a service from before this change must not break.
- The names of routes and files, and the look of the parts that have no sketch.
- The copy of subagent records and of the task list is a step of Hwee: the fork of Claude Code brings neither.

## Checks

Automatic, with the real Claude Code and a made-up API on this computer, so without an account:

- Each reason gives its card. A model limit offers a model first.
- A direction that is off is refused by the service itself, also for the brief.
- "Ready" and then a refusal: the original is open, the text is back, nothing is left in the target.
- A restart before and after the first good answer.
- Two presses make one session.
- No id is in two profiles after a move that worked, and after one that failed.
- A linked project folder and a folder of another profile are blocked.
- The page check for the card, the dialog and the list, on desktop and phone.

By hand, with your yes, because they use real accounts. The first three must pass before step 2 is released:

- A long session with tool calls, subagents and pictures.
- With normal plugins and connections on. Claude names the skills of the target.
- What a terminal says when it continues the new session, because the owner in the file is still the source.
- Private to Acme, as soon as Acme answers again. This one does not hold the release: a refusal runs the failed path, and the original stays.
