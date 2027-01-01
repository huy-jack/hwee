<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" width="280" alt="Hwee">
  </picture>
</h1>

**All your Claude Code sessions on one page.**

See what each one does, answer its questions, read its changes and start new ones.<br>On your computer, and on your phone.

[![Release](https://img.shields.io/github/v/release/huy-jack/hwee?label=release&color=1f6b4a)](https://github.com/huy-jack/hwee/releases/latest)
![Works on macOS, Linux and Windows](https://img.shields.io/badge/macOS%20·%20Linux%20·%20Windows-1f6b4a)
![Node.js 24 or newer](https://img.shields.io/badge/Node.js-24%2B-1f6b4a)

[Install](#install) · [What it does](#what-it-does) · [On your phone](#on-your-phone-or-another-computer) · [Help](#help)

English · [Tiếng Việt](README.vi.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.png">
  <img src="docs/home-light.png" alt="The list of sessions on the left: two need you, two are working, four are ready. On the right, the conversation of one session with a diagram and a command to run.">
</picture>

</div>

## Why

Claude Code is one terminal for each session. With five of them, you no longer see which one waits for you.

Hwee puts them all on one page. What needs you is at the top, and one click answers it.

- **Your own login.** A Claude subscription is enough. You need no API key.
- **On your computer.** There is no Hwee account and no Hwee cloud.
- **The real Claude Code.** It uses your own settings, commands and MCP servers.

## What it does

| You can | How |
|---|---|
| **Answer from the list** | Allow a command, choose an option or approve a plan, without opening the session |
| **Go through what waits** | A session needs you when it asks for something, or when its answer ends with a question. After your answer, a button takes you to the next session that needs you. It never goes there by itself |
| **Keep a to-do list** | The start page shows your tasks, each with the sessions that work on it: what you type there, your pull requests and issues on GitHub and Bitbucket, and your tickets in Linear and Jira. Hwee sorts them by who has to act: Your move, In progress, Waiting and Later. Each task says its state in the same words for every service, and its priority as a word: from you, from its ticket, or from a GitHub label such as P1. The Sessions tab is the list of sessions alone. Each profile has its own list, and you can turn it off |
| **Keep the list short** | Close a session when you are finished with it: the cross in its row, `Ctrl X`, or push the row to the left on a phone. It goes to **Earlier**, and your next message opens it again. Hwee asks first only when something still runs in it. The part of a conversation from before `/clear` goes to the end of the list too |
| **Know a session at once** | Put a label on it: an emoji, or up to 3 letters such as PR or 782, with a colour. You see it in the list, in the header and in the search, on every device. Forgot what a session was about? Rest the mouse on its row, or press `⋯` on a phone: your first and last message, the branch and the ticket |
| **See the work of a session** | The right sidebar shows what runs, what ended, the changes, the pull requests, and the screenshots, videos, links and files that Claude made. Click one to see all of it |
| **Read the changes** | Every changed file beside the conversation, with colours for the code in 21 languages. Click a line to comment, and Claude gets your comments as one message |
| **Follow pull requests** | Those of GitHub and Bitbucket in one view: checks, reviews, conversation and files. GitHub uses the login of `gh`. Bitbucket uses the connection that Claude has already, and Hwee only reads there |
| **See the ticket** | The Linear or Jira ticket that the session works on: status, description and comments. Change its status, write a comment, or give it to Claude. Hwee finds it from the branch or your first message. It uses the connection that Claude has already, and you can disconnect it for each profile |
| **Focus on one session** | Focus mode hides everything except the conversation and the message box. A number at the top still says how many other sessions need you. Press `Ctrl Shift .` or `⌘⇧.`, and Esc to leave it |
| **Change your mind** | A message that waits can go now, be edited or be cancelled. Stop gives back what waits. Edit a message that Claude has answered: a new session goes on from there, and your files stay as they are. Copy, use again or save what you wrote |
| **Talk instead of typing** | Hold a key or a button, speak, release. The words are made on your own computer |
| **Hear a short summary** | Press Speak under a long answer, in English or Vietnamese. An AI voice on your own computer says the main points. It can also speak by itself when Claude finishes |
| **Run a command** | Commands in an answer have a Run button. The ones known as risky ask first. You see the output while it comes |
| **Use a real terminal** | The terminal button, or ``Ctrl ` ``, opens a shell in the folder of the session, also on your phone. It goes on when you close the page. A command that asks for a password or needs a full screen goes there with one click, and you press Enter. **Ask Claude** puts what you see in the message box |
| **Open and download files** | A file that Claude names in an answer opens with a tap: PDF, code, tables, logs. Download saves it on the device that you hold. Files that can hold keys stay closed |
| **See pictures in the answer** | Pictures, videos and sound show below the text that names them, with their full path. Click one to see it large, to go through all of them, or to save it on the device that you hold |
| **Find a picture** | "Images and videos" keeps them in groups: one group for each message of yours. What Claude made for you is apart from what it only looked at for its own work |
| **Free the disk** | Delete the pictures and videos of a session, or, for all sessions together, the pictures in temporary folders that Claude only looked at. A file that you gave, that is in Git or that another session uses stays. What you delete can come back for 7 days |
| **See diagrams** | A diagram in an answer is a picture. Zoom in, copy it or save it |
| **Watch the browser** | See the page that Claude has open, and take over for a login |
| **Lend Claude your own Chrome** | Claude works in the Chrome on your computer, where you are logged in. You allow each website there, and one press ends it. See [how it works](#your-own-chrome) |
| **Keep work and private apart** | A profile for each Claude login, with its own folders |
| **Use Codex too** | A profile can also be a login of Codex. Its sessions have the same list, conversation, approvals and diffs. [What is different](#codex) |
| **Go on when a limit stops you** | Hwee says which limit it is and when it resets. A session can continue in another profile, with its whole conversation or a short brief |
| **Choose the look** | Six themes, one of them in the colours of Dracula, and your own main colour, fonts and sizes. Each device keeps its own |
| **Hear when it is done** | A notification when a session needs you, or when one that you chose is finished. On an iPhone, the icon shows how many wait. On Android, you can answer a short command from the notification |

### The changes beside the conversation

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/changes-dark.png">
  <img src="docs/changes-light.png" alt="The changed files of a session beside the conversation">
</picture>

### The same page on your phone

<p align="center">
  <img src="docs/phone-list.png" width="31%" alt="Phone: the list of sessions, with Allow and Deny">
  <img src="docs/phone-ask.png" width="31%" alt="Phone: Claude asks to run the tests">
  <img src="docs/phone-answer.png" width="31%" alt="Phone: an answer with a diagram, in dark mode">
</p>

## Install

You need [Node.js](https://nodejs.org) 24 or newer, and [Claude Code](https://claude.com/claude-code), logged in with `claude auth login`. Good to have: `git`, and `gh` for the pull requests of GitHub.

```sh
npm install -g https://github.com/huy-jack/hwee/releases/download/v1.45.0/hwee-1.45.0.tgz
hwee init
```

`hwee init` asks for your profiles and a password. Then:

| Your computer | What to do |
|---|---|
| **Mac** | Run `hwee start`. Hwee runs as long as that terminal window is open |
| **Windows (beta)** | The same as on a Mac: run `hwee start`, and keep that window open |
| **Linux, WSL 2** | Nothing more. Hwee runs as a service, and starts with the computer |

Open **http://127.0.0.1:5197** and log in with your password.

To talk instead of typing, and to hear a summary of an answer, load the speech models once (0.7 GB): `hwee voice`

<details>
<summary><b>npm says <code>EACCES</code>, or Node.js is too old</b></summary>

Install Node.js with [nvm](https://github.com/nvm-sh/nvm#installing-and-updating), open a new terminal and run `nvm install 24`. Then install Hwee again. Do not use `sudo`.
</details>

<details>
<summary><b>More about a Mac</b></summary>

- Ctrl+C stops Hwee, and with it every session that is open in Hwee. They open again at the next start.
- Use the Terminal of the Mac itself. Over ssh, Claude Code often cannot read its login.
- Hwee does not start by itself with the computer. It has no memory limit for a session, and it does not show memory and disk.
</details>

<details>
<summary><b>More about Windows (beta)</b></summary>

Hwee runs in Windows itself, without WSL. Use it when your projects are on a Windows disk. Are they inside WSL? Then install Hwee there.

- It works like on a Mac: Ctrl+C stops Hwee with every session that is open in it, and they open again at the next start. It does not start with the computer, and a session has no memory limit. Memory and disk are on the page.
- Install [Git for Windows](https://git-scm.com/download/win). Then the **Run** button uses its Bash, as Claude Code does. Without it, commands run in PowerShell.
- PowerShell says that running scripts is disabled? Write `hwee.cmd` in the place of `hwee`, and `npm.cmd` in the place of `npm`.
- To talk and to hear summaries, use Node.js 26 or newer. Windows 11 has an older copy of a library that speech needs, and Node.js 24 takes that one.
- A terminal on the page is PowerShell. Its tab does not show which program runs in it.
- A session that is open in another terminal cannot be closed from the page. Close it there first.
- Your settings are in `.config\hwee` in your user folder.
</details>

<details>
<summary><b>More about Linux and WSL 2</b></summary>

- Only to try it, without a service: `hwee start`.
- With `python3`, the page also shows memory and disk.
- In WSL, turn systemd on if it is off. Put this in `/etc/wsl.conf`, then run `wsl --shutdown` in Windows:

  ```text
  [boot]
  systemd=true
  ```

- WSL stops by itself some time after you close its last window, and Hwee stops with it. Keep one WSL window open. **Settings, Keep awake** stops Windows from sleeping, but not this.
</details>

## Update

A line above the list says when a new version is out. **Settings, Updates** shows what is new and has the button **Update now**. It works on a Mac, on Linux and on Windows. After an update, the start page says once what is new, with a button that takes you there.

To know about a new version, Hwee asks GitHub once a day. Nothing about you goes with it, and **Off** stops it.

- Before the click you see if your open sessions go on or restart. After a restart they open again by themselves; one that works waits for your Continue. With `hwee start`, so always on a Mac and in Windows itself, they restart.
- On Linux your open terminals go on. With `hwee start` they close, and Hwee asks you first.
- Every version is signed. Hwee refuses a file without the right signature.
- When the new version does not answer, the old one comes back, and the page says why.
- **Tell me** is the normal setting. **Automatic** updates by itself when a version is 3 days old, no session works, and no open session has to restart.

<details>
<summary><b>By hand, or when your version has no "Updates" in the settings</b></summary>

Take the install command from the [newest release](https://github.com/huy-jack/hwee/releases/latest) or from this page.

| Your computer | What to do |
|---|---|
| **Mac, Windows** | Press Ctrl+C where Hwee runs, install the new version, then run `hwee start` |
| **Linux, WSL 2** | Install the new version, then run `hwee update` |

When open sessions have to stop for it, `hwee update` says so and changes nothing. `hwee update --sessions` goes on. It also refuses a version that is older than the one that runs: `hwee update --older` goes back to it. On a Mac and on Windows, `hwee start --older` does the same after an update from the page. Run `hwee update` also after you changed your version of Node.js.
</details>

## On your phone or another computer

You do not need this on one computer. Hwee listens only on the computer it runs on. For your phone, run this command there:

```sh
hwee phone
```

It sets up [Tailscale](https://tailscale.com), a private network between your own devices, and asks before each change. Then it shows a QR code. Scan it with your phone: that logs the phone in with your face, your finger or its PIN, and you type no password. The phone then shows you how to put Hwee on the Home Screen and how to turn notifications on.

Do you like a page more than a terminal? **Settings, Phone and devices** shows the same steps, and says later if all of it still works.

| | On the phone | Who can open the login page |
|---|---|---|
| **`hwee phone`** | The Tailscale app, turned on | Only your own devices. **Recommended**: this is the safest |
| **`hwee phone --public`** | Nothing to install | Everybody on the internet, but only a passkey logs in. More risk |
| **With SSH** | For a laptop only | Only who can log in with `ssh` |

You can change it at any time: `hwee phone --public` and `hwee phone --private`.

**Settings, Keep awake** stops the computer from going to sleep by itself, so your phone can open Hwee while you are away. It is one switch, and the line under it says if it really works now.

<details>
<summary><b>What Keep awake does</b></summary>

- It is off at first. While it is on, a small program of Hwee asks the system not to sleep: `caffeinate` on a Mac, `systemd-inhibit` on Linux, and a request to Windows from PowerShell, also in WSL (about 70 MB of memory). Your power settings do not change, and the request ends when Hwee ends.
- It works while the computer is plugged in. On its battery the computer can sleep as before. The screen can still turn off.
- Closing the lid, or choosing Sleep, still puts the computer to sleep. On Linux with the full right, Suspend can be refused while the switch is on.
- Linux does not always give Hwee the full right. Then Hwee stops only the sleep timer of Linux itself, and the page says so.
- Hwee cannot wake a computer that sleeps already.
</details>

<details>
<summary><b>What the public address means</b></summary>

`hwee phone --public` uses [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel). It puts the page on the open internet, at the same `https://` address. The password does not work there. Only a **passkey** does: your face, your finger or the PIN of your device.

> [!WARNING]
> This is the way with more risk. Everybody on the internet can send a request to Hwee, so a mistake in Hwee, or in a package that it uses, is open to all of them before any login. With the private address, only your own devices can send one. Use the public address only when you need it, and keep Hwee up to date.

- Everybody with a passkey has full access, also a person you invited.
- Turn on automatic updates: **Settings, Updates**, **Automatic**. Hwee then updates by itself when the version is 3 days old, no session works, and no open session has to restart. Else it only tells you, so this does not replace you: for a version that fixes a hole, update on that page at once. **Settings, Phone and devices** and `hwee doctor` warn you while a newer version is out.
- On a new device, scan a new code from your computer. Or turn Tailscale on there once and log in with the password.
- A passkey belongs to one address. After you rename the computer in Tailscale, add your devices again.
- Before you go back to a version of Hwee older than 1.19.0, make the page private. Those versions take the password from everybody.
</details>

<details>
<summary><b>What the code does, and a lost phone</b></summary>

- The code works once, for 10 minutes. Who scans it is logged in as you, so show it only to your own phone. Your devices with notifications on get one when a new device comes in.
- An iPhone app on the Home Screen has its own login. It asks once more for the same passkey. Notifications on an iPhone work only there.
- Is a phone lost? In **Settings, Security**, log it out and remove its passkey too.
</details>

<details>
<summary><b>The number on the icon, and buttons in a notification</b></summary>

- With notifications on, the icon of the installed app shows how many sessions wait for you, in all profiles that are on for that device. An iPhone shows it from iOS 16.4. Android shows no number.
- An iPhone changes the number only with a notification, or when you open Hwee there. So it can be too high after you answered on another device.
- **Allow and Deny in the notification** is for Android and for Chrome on a computer. An iPhone has no such buttons. Turn it on for each device: press the bell in Hwee. It is off at first.
- With it on, the notification shows the whole command, also on a locked screen. Somebody who holds the device can perhaps read it and press Allow. The text is encrypted on the way, so Google cannot read it.
- Only a command of at most 120 characters and 3 lines gets the buttons, and none that looks risky: for example one that deletes files, uses `sudo` or pushes with force. Hwee looks for known words, so it cannot know every risky command. Read it before you press Allow.
</details>

<details>
<summary><b>Invite another person</b></summary>

They need no Tailscale and not your password.

> [!WARNING]
> Who you invite can run commands on this computer as you. They see all your sessions, use your Claude logins, and can log out your devices and remove your passkeys. Hwee has no accounts, roles or users with fewer rights.

1. Turn the public address on with `hwee phone --public`. Then open the `https://` address with Tailscale on. The address must stay public for as long as that person uses Hwee, with the risk that the part above says.
2. In **Settings, Security**, press **Invite a person** and type a name.
3. Let them scan the QR code with the camera of their phone, or send them the link. You see it only once.
4. They press **Add a passkey**, and then log in with it. Devices with notifications on get one, and the passkey is in your list with the name you typed.

- The link works once, for 10 minutes. A new link, **Cancel the link**, a restart of Hwee, or the end of the login that made it ends it sooner.
- To open the link does not use it up. But the first person who adds a passkey with it is in, so send it only to that person.
- Does Hwee say that the link was used, but your person could not log in? Then somebody else used it. Remove that passkey at once.
- To take the access away, remove their passkey. That logs out their devices too, but it does not undo what they did. Do you not trust them any more? Look at all passkeys and devices, and change your password.
</details>

<details>
<summary><b>When something does not work</b></summary>

`hwee doctor` looks at the address and at Tailscale, and **Settings, Phone and devices** shows a warning with what to do.

| You see | Do this |
|---|---|
| The command does not go on | It waits for you: open the link that Tailscale shows, and allow what it asks |
| Tailscale was not found on a Mac | In the Tailscale app, open Settings and turn on its command line (CLI) |
| The phone cannot open a new public address | The first time it can take 10 minutes. Then scan again, or make a new code |
| The phone cannot open a private address | Turn Tailscale on there, with the same account as on the computer |
| A password field on the phone | Tailscale is on, so this is the private way. Both ways work |
| No **Add a passkey** or **Invite a person** button | Open the `https://` address, with Tailscale on |
| The link opens in a chat app and makes no passkey | Copy the link, and open it in Safari or Chrome |
| After some months, no device can open Hwee | The Tailscale login of the computer ended. Run `hwee phone`. To stop that for good, choose **Disable key expiry** for this computer in your [Tailscale machines](https://login.tailscale.com/admin/machines) |
</details>

<details>
<summary><b>Windows, WSL 2, a Mac, and Tailscale by hand</b></summary>

- **WSL 2**: Tailscale in Windows and Tailscale in WSL both work. With the one in Windows, `hwee phone` shows the command that you run in PowerShell.
- **Windows**: `hwee phone` shows the command that you run yourself. Keep the window of `hwee start` open, as on a Mac.
- **Mac**: `hwee phone` uses the Tailscale app. Hwee must run while you use the phone, so keep the window of `hwee start` open and turn on **Settings, Keep awake**.
- **By hand**: `tailscale serve --bg 5197` makes the private address, and `tailscale funnel --bg 5197` the public one. On Linux, put `sudo` before it. Did you set Hwee up with `--host`? Put `http://<address>:5197` in the place of `5197`.
- Never use `tailscale funnel --tcp` or `--tls-terminated-tcp` for Hwee. It cannot see then who comes from the internet. While such a Funnel is on, Hwee takes no password at all.
</details>

<details>
<summary><b>With a proxy and a name of your own</b></summary>

Hwee answers only under names that a page of another site cannot take: an address of numbers, `localhost`, a name without a dot, and names that end in `.ts.net`, `.local`, `.lan`, `.home`, `.corp`, `.internal` or `.home.arpa`. Under every other name it says that it does not know the address. Is the name yours? Write it as one line in the file `~/.config/hwee/hosts`. An older setup has `~/.config/claude-dashboard/hosts`: the page that refuses shows the right path. It works at once, without a restart.
</details>

<details>
<summary><b>With another VPN, such as WireGuard</b></summary>

Hwee works over it, but this guide does not cover it. Set Hwee up with `hwee init --host <address of this computer in the VPN>`. Without an `https://` address, passkeys, the microphone and notifications do not work.
</details>

<details>
<summary><b>With SSH: laptop only</b></summary>

Use this when `ssh <name>` already works from your laptop. Run it on the laptop, and keep the window open. It shows nothing while it works:

```sh
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -L 5198:127.0.0.1:5197 <name>
```

Then open http://localhost:5198. The microphone works there too.

- When the connection is lost, the command ends after about a minute. Run it again. The sessions go on, and you stay logged in.
- Ctrl+C closes only the connection, not Hwee.
- Did you set Hwee up with `--host` or `--port`? Put that address and port in the place of `127.0.0.1:5197`. `hwee status` shows them.
- Do you also use Hwee on the laptop itself? Open that one at `http://127.0.0.1:5197` and the remote one at `http://localhost:5198`. With the same name in both addresses, one login ends the other.
</details>

## Safety

> [!IMPORTANT]
> Who has the password can run commands on your computer as you. Choose a long one. Put the page on the open internet only with `hwee phone --public`, as above: a mistake in Hwee would be open to everybody there.

- Hwee refuses to listen on every network.
- After 5 wrong passwords in 15 minutes, that device waits. Your other devices can still log in. After 20 wrong ones from all devices together, everybody waits. At a public address the password never works.
- A page of another site cannot reach Hwee through your browser: Hwee answers only under its own names, and a request with the origin of another site is refused.
- A terminal opens only at home or through Tailscale, never at the public address. Hwee writes down nothing of what you type there, and Claude sees nothing of it until you send it.
- Your own Chrome: the extension in Chrome decides what Claude may do there, not Hwee. Claude can run commands on the computer of Hwee, so a rule there would not hold.
- Your password is saved only as a hash. Hwee never sees the password or the token of your Claude login.
- Linear, Jira and Bitbucket: Hwee uses the connection of Claude and keeps no key. It changes a ticket only when you press a button, and it changes nothing in Bitbucket.
- A device stays logged in for 90 days, or until you do not use it for 30 days.
- **Settings, Security** shows every device that is logged in, and logs out this one, another one, or all others. Log out when you used a computer that is not yours.
- Before a release, the packages that Hwee ships with are checked against the list of known holes. A release with a serious one is not made.
- The code for your own phone logs in one device. Hwee keeps only its hash, in its own folder that only you can read, and the link is in no log.
- An invite link adds one passkey and does nothing else. Its secret is only in the link: Hwee keeps a hash in memory, and the link is in no log.

## Help

**Something does not work?** Run `hwee doctor`. It checks everything and says what to do. Still stuck? [Report the problem](https://github.com/huy-jack/hwee/issues/new?template=problem.yml), in English or Vietnamese, with the text of `hwee doctor --share`. **Settings, Help** has a short guide, in English and Vietnamese.

| Command | What it does |
|---|---|
| `hwee status` | Says if it runs, and where |
| `hwee doctor` | Checks everything it needs. With `--share` for a public report: it leaves out your profile names, email and address |
| `hwee password` | Sets a new password |
| `hwee voice` | Loads the speech models |
| `hwee init --port 6000` | Another port. `--host` sets another address |
| `hwee uninstall` | Linux: removes the services. Settings and conversations stay |
| `npm uninstall -g hwee` | Removes the command |
| `journalctl --user -u hwee -n 50` | Linux: the last lines of the log |

<details>
<summary><b>Profiles: more than one Claude login</b></summary>

A profile is one Claude Code login with its own folder, for example one for work and one for yourself. Everything is in **Settings, Profiles**.

- The first profile uses the normal folder, `~/.claude`.
- A new one gets its own folder, for example `~/.claude-work`. Hwee shows the command that logs you in. Run it in a terminal.
- **Project folders**: sessions in these folders start in that profile only, so work never runs on your private account by mistake.
- **API key or cloud provider**: put the variables in `~/.config/hwee/env`, one `NAME=value` on each line, and turn the switch on for that profile. Then restart Hwee: on a Mac and on Windows, stop `hwee start` and run it again; on Linux, `systemctl --user restart hwee-sessions hwee`. This stops the open sessions for a moment.
- Remove only takes a profile off the page. The folder, the login and the conversations stay.

**Continue a session in another profile**, for example when an account is out of its limit:

1. In **Settings, Profiles**, edit the profile that it leaves. Under **Its sessions may continue in**, turn on the other profile. Each direction is off until you turn it on: the conversation goes to the organization of the other account, with code and command output, and that cannot be undone.
2. In the session, press **Continue in another profile**. The button is on the card that says why the session stopped, and in the menu of every session.
3. Choose what goes along. **The whole conversation**: the other account reads all of it again, so a long one uses many tokens. **A short brief**: a new conversation that starts with the title, the changed files, the open tasks and the last messages. You can read and change it before.

- The first session closes only after Claude has answered in the other profile. When that account refuses, everything goes back, and your message is there again.
- It stays in the first profile as it was. Hwee asks before you write in it again, because two sessions on the same files can undo each other's work.
- Hwee never does this by itself. When one limit stops several sessions, **Continue several…** on the card moves the ones you choose, one after the other.
- If you made the project folder of one profile a link to the other one, Hwee offers to separate them, and only the memory of the project stays shared.
- **Settings, Usage** shows what each account has left.
</details>

<details id="codex">
<summary><b>Codex: what works and what is different</b></summary>

**Settings, Profiles, Add a profile**, then choose Codex. The normal folder is `~/.codex`. Hwee starts the `codex` of your own computer and its `app-server`, with the login that is there. Checked with Codex 0.180 on a Mac. Hwee itself still needs Claude Code on the computer.

- Choose a folder inside your home folder. Saving the profile makes the folder if needed. You can still rename an existing profile on an external drive while it is disconnected. Use the login command shown there. For an OpenAI API key, use the same `CODEX_HOME` with `codex login --with-api-key` and supply the key on standard input. Passing `OPENAI_…` variables is for custom providers configured to read them.
- The list shows the sessions that you started, also those of the Codex app and the terminal. It leaves out `codex exec` and the helpers of Codex. It also reads older user, answer, command and patch events. Some old conversations lack these events or the turn IDs needed to edit or copy them.
- **Copy conversation** includes the whole turn of the answer you choose. To copy an answer from before a copy, go back to the original conversation.
- **Edit** on a message starts a copy just before its turn. Send the same message again for a new answer. Your original conversation stays in the list. This does not undo file changes. You cannot edit a message that steered a running turn.
- **Own worktree** starts a Git branch from HEAD in ~/.local/share/hwee/worktrees. Your uncommitted changes stay in the original folder. The worktree folder and its parents under your home must not be symbolic links. The checkout and branch stay on disk after the session closes. If startup fails, Hwee only cleans up an unchanged checkout. You can manage them with Git. Hwee looks for commits and pull request links in recorded commands and their output.
- Hwee asks Codex which models and effort levels you can choose. **Settings, Usage** shows the 5-hour and weekly limits and reset times when the account reports them. **Context** shows tokens used and remaining after a turn reports them.
- You can see running helpers and their reported results. Codex controls when they stop. **MCP servers** shows connection problems and the tools each server offers.
- **Ask first** asks before every edit and every command that Codex does not know as safe. **Accept edits** lets Codex work in the project folder and asks for more. **Plan only** can only read. **Auto mode** gives the questions to Codex's own reviewer. These win over the sandbox mode and the approvals in your `config.toml`. Its extra writable folders, network access and temporary folders still count when Codex can write.
- A message that you write while Codex works waits until the turn ends. You can take it back. To guide a running turn without stopping it, choose **Steer** instead of queuing the message. A new model, effort or mode also counts from the next turn.
- If the Codex process crashes, Hwee tries once to reopen the same conversation. It does not replay messages, commands or approvals. It marks requests that had no delivery confirmation. Check what ran before choosing **Continue**, which also sends the waiting text. Reattach any photos from the queue.
- Codex lets only one program at a time have a conversation. For one that is open in a terminal, Hwee says so: close it there first.
- Hwee does not open the settings, the saved conversations and the databases in the folder of Codex.
- Not there yet: continuing in another profile, taking over the browser, tickets, spoken summaries, historical token reports in **Settings, Usage**, and the state of a session that runs in a terminal.
</details>

<details>
<summary><b>Linear, Jira and Bitbucket: how to connect them</b></summary>

Hwee uses the connections of Claude Code, and each profile has its own. **Settings, Connections** shows them, with the command for one that is missing. After the command, open `claude` in that profile, type `/mcp` and log in.

- Jira and Bitbucket share one connection to Atlassian. Choose your Bitbucket workspace when you log in: without it Hwee sees only Jira. An admin of your Atlassian site can have to allow it.
- A connection that comes from a plugin of Claude Code does not count. Add it with the command.
- Hwee knows a pull request of Bitbucket when Claude pushed its branch or made it in that session. One that Claude only read about does not show.
- Only bitbucket.org works, not a Bitbucket server of your own (Data Center).
</details>

<a id="your-own-chrome"></a>
<details>
<summary><b>Your own Chrome: what Claude can do there</b></summary>

Connect it in **Settings, Security**. The [guide](docs/guide.md#4-let-claude-use-your-own-chrome) has the steps. Chrome opens the connection to Hwee, so your computer needs no open port and no tunnel.

What the extension holds back:

- Every website that you did not allow, also as a link, a popup or a frame. The names are exact: `accounts.example.com` does not open `mail.example.com`. Only `www.` counts as the same.
- Hwee itself. On its page Claude could answer its own requests, so its address is always closed, also when you allow the name of that computer. Other ports there work.
- Cookies, login headers, files of your computer and its clipboard.
- A page with a password that you or Chrome wrote, until the field is empty. You can press **Continue anyway** on the Hwee button.
- Your other tabs. Claude gets tabs of its own, in a group with the name of the session.

What stays possible, so allow few websites:

- On an allowed website Claude can do all that you can do there: send, buy, delete. A page can also contain false instructions for Claude.
- An allowed website is open to every session, not only to one, until **Stop** or 30 minutes without a step.
- A website with **Always allow** stays in the list of that Chrome. It is closed after **Stop** too, and opens again with your next yes to **Use my Chrome**. That window lists these websites, and you can remove them there.
- A script on an allowed page can read the cookies that the website leaves open to scripts. The cookie of a login is normally closed to them.
- When you give Claude the page back after a login in the panel, what you typed there counts as Claude's. The panel warns you if a password is still in the page.
- A script that Claude put in its tab before you type a password there can copy that password, also after the page is loaded again. The safe way is to log in in a tab of your own: the login then counts in Claude's tab too.
- A popup to another website sends one request, with your cookies for it, before it is closed. Claude reads nothing of the answer.
- What Claude downloads there is saved on your computer.

Good to know:

- Chrome shows a bar that says the extension is debugging this browser. **Cancel** there ends the access too.
- Back in a tab of Claude loads the page again, so text that was typed there is gone.
- Some other extensions, such as a password manager, put a frame of their own in a page. Chrome then stops our extension in that tab, and Claude has to open a new one.
- The extension is off until you turn it on, and again after each start of Chrome.
</details>

<details>
<summary><b>Terminals: what goes on and what ends</b></summary>

- 8 terminals can be open, in all sessions together. Each one has the memory limit of a session (**Settings, Sessions**), on Linux only.
- Close the panel, the page or the browser: the terminal goes on, and you find the same screen again, also on another device.
- The cross on its tab, or `exit`, ends it. On Linux all that it started ends too, also with `nohup`. With `hwee start`, a program with `nohup` goes on, as in every terminal.
- On Linux, `systemctl --user restart hwee-terminals` ends all of them. With `hwee start`, Ctrl+C there ends them too.
- Shift+Esc takes you from the terminal back to the page. Esc alone goes to the program in the terminal.
</details>

<details>
<summary><b>Voice: keys, models and memory</b></summary>

- Hold Alt+V (Option+V on a Mac), speak, and release it: the message is sent.
- The microphone button only writes what you say in the message box.
- On a phone, hold the empty message box and speak.
- English or Vietnamese, 2 minutes at most.
- **Settings, Messages** chooses another key, or writes the words without sending them.
- "Precise" uses about 1.8 GB of memory while you use it, "Fast" about 0.7 GB. For Fast only: `hwee voice small`, then choose it in **Settings, Messages**.
- "Precise" and "Fast" are for English. **Tiếng Việt** is for Vietnamese: `hwee voice vi` (0.04 GB), then choose it in **Settings, Messages**. It uses about 0.35 GB of memory, and it writes English words the way they sound.
</details>

<details>
<summary><b>Hear a short summary of an answer</b></summary>

- Press **Speak** under an answer. Stop or Esc ends it.
- **Settings, Messages** chooses English or Vietnamese, and turns on **Speak by itself**: Hwee then speaks when Claude finishes in the session on the screen. Both are for one device only.
- Claude Haiku writes the summary, about 60 to 80 words. This counts toward your usage limit. A short answer without code is read as it is.
- An AI voice on your computer reads it, so the sound needs no other service. It uses about 0.5 GB of memory while you use it. Only this voice (0.13 GB): `hwee voice speak`.
- A browser plays sound only after you tap or type on the page once.
- It is a summary, and it can leave something out or be wrong. Read the answer before you decide something important.
</details>

<details>
<summary><b>Where Hwee keeps its files</b></summary>

Settings are in `~/.config/hwee`. Files that you add to a message and the speech models are in `~/.local/share/hwee`. Your conversations stay in the folders of Claude Code.
</details>

## Build it yourself

```sh
npm ci
npm run package
```

That writes `out/hwee-<version>.tgz`, the same kind of file as in Releases. For a release of your own: `npm run release:key` once makes the key that signs it, then `npm run release`.

| Command | What it does |
|---|---|
| `npm run check` | Checks the types |
| `npm test` | Runs the tests |
| `npm run check:page` | Checks the page in a browser. Load that once: `npx playwright-core install chromium` |
| `npm run extension` | Builds the extension for your own Chrome, in `out/extension` |
| `npm run check:extension` | Checks that extension in a real Chromium, with a real Hwee |
| `npm run check:pushes` | Checks the notifications and their buttons in a real Chromium, with a real Hwee |
| `npm run check:attack` | Tries to break the rules of the extension: other websites, cookies, files, passwords |
| `npm run check:tools` | Claude's real browser tools, through the extension |
| `npm run check:whole` | Your own Chrome from the first press to Stop, with a real Claude Code and a made-up API. It opens a window: without a screen, put `xvfb-run -a -s "-screen 0 1600x1100x24"` before it |
| `npm run shots` | Draws the pictures of this page again |

---

<sub>Hwee is a personal tool, not a product of Anthropic. You can read the code here, but it has no open licence: ask before you use it in something else. The sessions in the pictures are made up.</sub>
