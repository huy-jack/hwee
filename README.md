# Hwee

One page for all your Claude Code sessions, on your own computer. You see what each one does, answer its questions, read its changes and start new ones.

Claude Code does the work with your own login: a Claude subscription is enough, and you need no API key. Everything stays on your computer. Only you can open the page, at `http://127.0.0.1:5197`. Hwee is a personal tool, not a product of Anthropic.

## What you need

- A Mac, Linux, or Windows with WSL 2
- [Node.js](https://nodejs.org) 24 or newer. Check with `node -v`
- [Claude Code](https://claude.com/claude-code), logged in: run `claude auth login` once
- Good to have: `git`, and `gh` for pull requests

## Get the file

Open **Releases** on the right side of this page and download the newest `hwee-<version>.tgz`. Open a terminal in the folder with that file for the install. To hear about new versions: **Watch**, **Custom**, **Releases**.

If `node -v` shows less than 24, or npm says `EACCES: permission denied`, install Node.js with [nvm](https://github.com/nvm-sh/nvm#installing-and-updating), open a new terminal and run `nvm install 24`. Do not use `sudo`.

## Install on a Mac

```text
npm install -g ./hwee-1.2.2.tgz
hwee init
hwee start
```

`hwee init` asks for your profiles and a password. `hwee start` runs Hwee in that terminal window. Open http://127.0.0.1:5197. Ctrl+C stops it, and with it every session that is open in Hwee. They open again at the next start.

Use the Terminal of the Mac itself. Over ssh, Claude Code often cannot read its login.

On a Mac, Hwee does not start by itself with the computer. It also has no memory limit for a session. It shows memory and disk, and it warns when macOS itself says that memory is low.

## Install on Linux or WSL

```text
npm install -g ./hwee-1.2.2.tgz
hwee init
```

`hwee init` asks for your profiles and a password. Then it starts Hwee as a service, and starts it again with the computer. Only to try it, without a service: `hwee start`. With `python3`, the page also shows memory and disk. It shows only what your computer has: in WSL also the memory of Windows and the Windows drive that holds your Linux. A memory limit for each session needs systemd.

In WSL, turn systemd on if it is off. Put this in `/etc/wsl.conf`, then run `wsl --shutdown` in Windows:

```text
[boot]
systemd=true
```

WSL stops by itself some time after you close its last window, and Hwee stops with it. Keep one WSL window open.

## When something does not work

Run `hwee doctor`. It checks everything and says what to do.

## Talk instead of typing

Hold Alt+V (Option+V on a Mac), speak, and release it: the message is sent. The microphone button only writes what you say in the message box. On a phone, hold the empty message box and speak. English only, 2 minutes at most. Your voice stays on your computer. **Settings, Messages** chooses another key, or writes the words without sending them. The speech models are not in the package, so load them once:

```text
hwee voice
```

That loads 0.6 GB. "Precise" uses about 1.8 GB of memory while you use it, "Fast" about 0.7 GB. For Fast only: `hwee voice small`, then choose it in **Settings, Messages**.

## Profiles

A profile is one Claude Code login with its own folder, for example one for work and one for yourself. Everything is in **Settings, Profiles**: add, change, remove, and see who is logged in.

- The first profile uses the normal folder, `~/.claude`.
- A new one gets its own folder, for example `~/.claude-work`. Hwee shows the command that logs you in. Run it in a terminal. Hwee never sees your password or your token.
- **Project folders**: sessions in these folders start in that profile only, so work never runs on your private account by mistake.
- **API key or cloud provider**: put the variables in `~/.config/hwee/env`, one `NAME=value` on each line, and turn the switch on for that profile. Then restart Hwee: on a Mac, stop `hwee start` and run it again; on Linux, `systemctl --user restart hwee-sessions hwee`. This stops the open sessions for a moment.
- Remove only takes a profile off the page. The folder, the login and the conversations stay.

## Update

On a Mac: press Ctrl+C where Hwee runs, then

```text
npm install -g ./hwee-<new version>.tgz
hwee start
```

On Linux:

```text
npm install -g ./hwee-<new version>.tgz
hwee update
```

When open sessions have to stop for it, `hwee update` says so and changes nothing. `hwee update --sessions` goes on; the sessions open again by themselves. When the new version does not answer, the old one comes back by itself. Run `hwee update` also after you changed your version of Node.js.

## Safety

- **Who has the password can run commands on your computer as you.** Choose a long one, and never put the page on the open internet.
- After 5 wrong passwords in 15 minutes nobody can log in for a while. `hwee password` sets a new one.
- In Settings, Security you can log out every other device.

## Other commands

| Command | What it does |
|---|---|
| `hwee status` | Says if it runs, and where |
| `hwee doctor` | Checks everything it needs |
| `hwee init --port 6000` | Another port. `--host` sets another address |
| `hwee uninstall` | Linux: removes the services. Settings and conversations stay |
| `npm uninstall -g hwee` | Removes the command |
| `journalctl --user -u hwee -n 50` | Linux: the last lines of the log |

Settings are in `~/.config/hwee`. Files that you add to a message and the speech models are in `~/.local/share/hwee`.

## Build it from the source

With [Node.js](https://nodejs.org) 24 or newer, in a clone of this repo:

```text
npm ci
npm run package
```

That writes `out/hwee-<version>.tgz`, the same kind of file as in Releases. `npm run check` checks the types, and `npm test` runs the tests. `npm run check:page` checks the page in a browser: load that once with `npx playwright-core install chromium`.

You can read the code here, but it has no open licence. Ask before you use it in something else.

## Optional: from another computer or your phone

You do not need this on one computer. Install Hwee on the computer that has your code and Claude Code, for example a Linux server. The other device needs only a browser. Hwee listens only on its own computer, so choose one of these ways to reach it.

### With Tailscale: laptop and phone

Install [Tailscale](https://tailscale.com) on both, with the same account. Then run this on the computer with Hwee:

```text
tailscale serve --bg 5197
```

It prints an `https://` address that only your own devices can open. Notifications on the phone and "Install as an app" need this address.

### With SSH: laptop only

Use this when `ssh <name>` already works from your laptop. Run it on the laptop, and keep the window open. It shows nothing while it works:

```text
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -L 5198:127.0.0.1:5197 <name>
```

Then open http://localhost:5198. The microphone works there too.

- When the connection is lost, the command ends after about a minute. Run it again. The sessions go on, and you stay logged in.
- Ctrl+C closes only the connection, not Hwee.
- Did you set Hwee up with `--host` or `--port`? Put that address and port in the place of `127.0.0.1:5197`. `hwee status` shows them.
- Do you also use Hwee on the laptop itself? Open that one at `http://127.0.0.1:5197` and the remote one at `http://localhost:5198`. With the same name in both addresses, one login ends the other.
