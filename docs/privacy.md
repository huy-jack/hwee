# Privacy of the Hwee extension for Chrome

Last changed: 31 December 2026

The extension connects one Chrome to your own Hwee, a program that you run on your own computer. Claude can then work in that Chrome, on the websites that you allow. That is its only purpose.

The makers of Hwee get no data from the extension. It has no analytics, no advertisements and no server of ours.

## What it handles

| Data | When | Where it goes |
|---|---|---|
| The pages that Claude opens on websites that you allowed: address, text, pictures, and what the page loads | Only while the extension is on and a session uses it | To your Hwee, through the connection that you made. Hwee gives Claude what it needs for the task |
| What Claude does there: clicks, typed text, new addresses | The same | From your Hwee to the page |
| The names of the websites that you allowed or that were blocked | While it is on | To your Hwee, to show them to you. They are gone from Chrome when you stop, or when you close Chrome |
| The names of the websites that you always allow | From "Always allow" until you press "Remove" or "Forget this Chrome" | In the storage of the extension on this computer. While a session uses this Chrome, they are in the list above |
| The address of your Hwee, the name that you gave this Chrome, and a secret that proves it is this Chrome | From connecting until you press "Forget this Chrome" | In the storage of the extension on this computer. The secret goes only to your Hwee, with the version number of the extension |

Text that you type on a website in a tab of Claude is part of that page, so Claude can see it. This does not hold for a password that you or Chrome wrote: Claude cannot look at the page until the field is empty, or until you press "Continue anyway".

## What it does not send

- Your other tabs, your history and your bookmarks.
- Websites that you did not allow.
- Cookies as Chrome keeps them, login headers, the files of your computer and its clipboard. A script on an allowed page can read cookies that this website leaves open to scripts.

## Who else gets data

Hwee works with Claude, a service of Anthropic. What Claude reads on an allowed page goes to Anthropic under the terms and the privacy settings of your own Claude account. See the [privacy policy of Anthropic](https://www.anthropic.com/legal/privacy). Your Hwee keeps the conversation on the computer where it runs.

Nobody else gets data from the extension. It is not sold, not used for advertisements, not used to judge credit, and no person of Hwee reads it.

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## How to end it

- **Stop**, in Hwee or on the button in Chrome, ends the access at once and empties the list of websites, but not the names that you always allow. It also ends after 30 minutes without a step of Claude.
- **Forget this Chrome**, on the button in Chrome, deletes the address, the name, the secret and the websites that you always allow. So does removing the extension.
- **Remove**, in Hwee under Settings, Security, closes the door for this Chrome.
- The conversations in Hwee stay on its computer until you delete them there.

## Questions

Open an issue at [github.com/huy-jack/hwee](https://github.com/huy-jack/hwee/issues). The code of the extension is in the folder `extension` there. When this page changes, the date above changes too.
