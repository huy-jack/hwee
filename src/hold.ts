/*
 * Who has Claude's browser: you or Claude. One for each session. It only decides; live.ts asks it before each step in the browser.
 */
/** The tools of every Playwright server, whatever its name is in the settings. */
export const BROWSER_TOOL = "mcp__.*__browser_.*";
const IS_BROWSER = new RegExp(`^${BROWSER_TOOL}$`), IS_CLOSE = /^mcp__.*__browser_close$/;
/** Your control ends by itself when the page service does not renew it. Long enough to look up a code in another app. */
export const HOLD_MS = 120_000;
export const HELD = "The user has control of the browser now, for example to log in. Do not try again now, and do not use the browser in another way. Wait with AskUserQuestion until the user is done. Nobody tells you when the browser is free: after each new answer or message of the user, try your step again.";
export const LEFT = "The user had control of the browser and did not give it back, so a password can still be in a page. Ask with AskUserQuestion, with exactly the options Done and Skip this, to look at the browser once more: the page shows the user how to give it back. Without the user, you can only close the browser with browser_close and open it again, which can lose a login. Do not look at the page in another way. Nobody tells you when the browser is free: after each new answer or message of the user, try your step again.";
export const SHUT = "The dashboard closes this browser now. Wait a few seconds, then do this step again. It opens a new browser.";
/** Only one browser at a time, so it is always clear which one Claude means. */
export const OTHER = "The user lets you work in their own Chrome now, with their logins. Use the browser tools of the server my-chrome, such as mcp__my-chrome__browser_navigate. Get them with ToolSearch when you do not have them yet. This other browser is refused as long as that is so.";
export const ENDED = "The user ended the access to their own Chrome. Do not look for another way to it. Use the other browser tools if you have some, or ask the user.";
/** The extension refuses these steps itself. Playwright then tries again for 30 seconds and says only "Timeout", so Claude hears it here first, with the reason. */
export const PASSWORD = "A password is in this page of the user's Chrome, and you did not type it, so you get no picture, no text and no script of this tab. The user must send it or empty the field. Do not try another way. Ask with AskUserQuestion, with exactly the options Done and Skip this, that the user finishes this in Chrome. Then try again.";
/** These work also then: they leave the page or show none of it. */
export const LEAVES = /__browser_(navigate|navigate_back|tabs|close|handle_dialog)$/;
/** Long enough to close a browser. It ends by itself when the page service stops in the middle. */
const SHUT_MS = 30_000;
export const SENT = "The user had control of this browser, so what a page sent can hold a password. Only the parts response-headers and response-body can be read, until you close the browser. Do not read it in another way.";

export class Hold {
  #until = 0;
  /** You did not give it back yet. When the time is over, the pages are still as you left them. */
  #open = false;
  /** You had control since this browser opened. The browser keeps what a page sent, also the password of a login. */
  #helped = false;
  /** Claude's steps in the browser that run now. */
  #steps = new Set<string>();

  /** The browser is being closed. */
  #shut = 0;
  shut(now = Date.now()): void { this.#shut = now + SHUT_MS; }
  unshut(): void { this.#shut = 0; }
  /** You have control, or you left without giving it back. */
  isTaken(now = Date.now()): boolean { return now < this.#until || this.#open; }

  take(now = Date.now()): void { this.#until = now + HOLD_MS; this.#open = this.#helped = true; }
  giveBack(): void { this.#until = 0; this.#open = false; }
  /** Why Claude may not do this now. Null when it may. */
  refuses(tool: string, input: unknown, now = Date.now()): string | null {
    if (!IS_BROWSER.test(tool)) return null;
    if (now < this.#shut) return SHUT;
    if (now < this.#until) return HELD;
    if (this.#open) return IS_CLOSE.test(tool) ? null : LEFT;
    return this.#helped && tool.endsWith("__browser_network_request") && !/^response-/.test(String((input as { part?: unknown } | null)?.part)) ? SENT : null;
  }
  begin(step: string): void { this.#steps.add(step); }
  end(step: string): void { this.#steps.delete(step); }
  /** No turn runs, so no step does. */
  endAll(): void { this.#steps.clear(); }
  /** A step that waits for your permission does not run: it is refused later. */
  isFree(waiting: string[]): boolean { return [...this.#steps].every((s) => waiting.includes(s)); }
  /** Claude closed the browser, and with it the pages and what they sent. */
  closed(now = Date.now()): void { if (now >= this.#until) this.#open = this.#helped = false; }
}
