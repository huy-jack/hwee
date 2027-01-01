# Guide

The things you do most, in short. Hwee shows this guide too, in **Settings**, **Help**. Everything else is in the [README](../README.md), also how to install Hwee.

Words in bold are always words that you see on the screen.

## 1. Your first session

1. In the box under the list, choose the folder of your project. Is it not there? Choose **Another folder…**
2. Write what Claude should do.
3. Press Enter, or the button with the arrow.

The list puts your sessions in groups:

| Group | What it means |
|---|---|
| **Needs you** | Claude waits for your answer |
| **Working** | Claude works now |
| **Ready** | Claude is finished, and you can write again |
| **Earlier** | The session is closed. Your next message opens it again |

When you do not need a session any more, press the × in its row. Nothing in the conversation is deleted. It only goes to **Earlier**.

## 2. Answer Claude

A session that needs you is at the top, under **Needs you**. You can answer it in the list.

| What Claude wants | What you press |
|---|---|
| To run a command or change a file | **Allow once** for this time, or **Deny**. In the list, the first one is called **Allow** |
| The same thing many times | **Always allow in this session**, and Claude does not ask for that again in this session |
| An answer to a question | Choose one or write your own, then press **Send answers**. **Skip** goes on without an answer |

Read a command before you allow it. Do you not understand it? Press **Deny**, and ask Claude what it does.

To hear a short summary of an answer:

1. Run `hwee voice speak` once. It loads the voice (0.13 GB).
2. In **Settings**, **Messages**, choose the language under **Spoken summary**: English or **Tiếng Việt**.
3. Press **Speak** under an answer of Claude. The summary counts toward your Claude usage limit.

You can also talk instead of typing, in English or Vietnamese. For Vietnamese, run `hwee voice vi` once (0.04 GB), then choose **Tiếng Việt** under Speech to text, also in **Messages**.

## 3. Use it on your phone

Hwee must run on your computer. Run this command there:

```sh
hwee phone
```

1. It installs and turns on [Tailscale](https://tailscale.com), a private network between your own devices. It asks before each change.
2. On the phone, install the Tailscale app, log in with the same account as on the computer, and turn it on.
3. Scan the QR code in the terminal with the camera of the phone. It works once, for 10 minutes. Show it to nobody else.
4. Press **Go on**, and use your face, your finger or your PIN. You need no password.
5. On an iPhone, the page shows you how to put Hwee on the Home Screen. Then open it from there. Notifications on an iPhone work only that way.
6. Press **Turn on notifications**, to hear when Claude needs you.

The icon of Hwee on the Home Screen of an iPhone then shows how many sessions wait for you. When you answer on your computer, the number on the phone stays until the next notification, or until you open Hwee there.

On Android and in Chrome, a notification can also have the buttons **Allow** and **Deny**. Press the bell in Hwee and turn on **Allow and Deny in the notification**. It is off at first, because you then see the command on a locked screen too. Only a short command that does not look risky gets the buttons.

Do you like a page more than a terminal? Open **Settings**, **Phone and devices**.

Your phone can open Hwee only while the computer is awake. Open **Settings**, **Keep awake**, and turn on **Keep the computer awake**. Do it before you leave: Hwee cannot wake a computer that sleeps already.

Is the phone lost? Open **Settings**, **Security**, log it out and remove its passkey too.

> [!WARNING]
> With `hwee phone --public` the phone needs no Tailscale, but everybody on the internet can open the login page. This is the way with more risk. Read [the README](../README.md#on-your-phone-or-another-computer) first.

## 4. Let Claude use your own Chrome

Claude has a browser of its own, without your logins. When it needs a website where you are logged in, it can work in the Chrome on your computer.

Connect that Chrome once:

1. Open Hwee in the Chrome that Claude should use. Go to **Settings**, **Security**, and add the extension with the four steps there: download it, unpack it, turn on Developer mode in Chrome, and load the folder. The file must come from `github.com/huy-jack/hwee`: look at the address of the download. For a new version of the extension, put the new files into the same folder, and press the round arrow on its card at `chrome://extensions`. Hwee tells you when there is one.
2. Press **Connect a Chrome**. Then press the Hwee button at the top right of Chrome, and give this Chrome a name.

Then, in a session:

1. Open the browser panel and press **Use my Chrome**.
2. A small window opens in Chrome. Press **Allow**. You type nothing.
3. Claude opens tabs of its own there. For each website that it needs, the small window asks you. **Allow** counts until you stop. **Always allow** also counts the next time that you let Claude use this Chrome.

To take a website away again, press the Hwee button in Chrome, then **Remove**. There you can also allow the page that you look at, before Claude asks.

To end it, press **Stop**, in the panel or on the Hwee button in Chrome. It also ends after 30 minutes without a step of Claude.

> [!WARNING]
> On a website that you allow, Claude can do all that you can do there: send, buy and delete. A page can also contain false instructions for Claude. Allow few websites, and no mail or bank without a good reason.

- An allowed website is open to every session that runs on this Hwee, until you stop. This is also true for the ones that you always allow, after you pressed **Allow** in the first window.
- The cookies of your logins and the files of your computer stay closed to Claude. While there is a password in a page that you or Chrome wrote, Claude cannot look at that page.

## 5. When something does not work

Run this first. It checks everything, and a line with `!!` is one to look at.

```sh
hwee doctor
```

| What you see | What to do |
|---|---|
| npm says `EACCES`, or Node.js is too old | Install Node.js with [nvm](https://github.com/nvm-sh/nvm#installing-and-updating), open a new terminal, run `nvm install 24`, and install Hwee again. Do not use `sudo` |
| PowerShell says that running scripts is disabled | Write `hwee.cmd` in the place of `hwee` |
| The page does not open on a Mac or on Windows | Run `hwee start` again, and keep that terminal window open |
| The page does not open on Linux or WSL 2 | Run `hwee status` to see if Hwee runs |
| You forgot the password | Run `hwee password` to set a new one |
| 5 wrong passwords | Wait 15 minutes, then try again |
| The phone cannot open Hwee | Turn on Tailscale on the phone, with the same account as on the computer |
| The phone cannot open Hwee after some time | The computer went to sleep. Wake it, then turn on **Keep the computer awake** in **Settings**, **Keep awake** |
| The QR code is too old | Run `hwee phone` again for a new one |
| Claude is out of its limit | Hwee says when the limit resets |

A line above the list tells you about a new version. Open **Settings**, **Updates**, and press **Update now**.

### Still stuck?

1. Run `hwee doctor --share`. It leaves out your profile names, email and address.
2. Open the [report form](https://github.com/huy-jack/hwee/issues/new?template=problem.yml) and put that text in it. You need a GitHub account, and you can write in English or Vietnamese.

Everybody can read a report on GitHub. Do not put passwords, keys or private code in it, also not in a picture.
