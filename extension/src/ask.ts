import { namesIn } from "./rules.ts";
import { row, type Order, type Question } from "./shared.ts";

/*
 * The small window where you say yes. It shows one question and never changes to another one.
 * No button has the focus, and they work after half a second: a key or a click that was meant for another window says nothing.
 */
const at = <T extends HTMLElement>(id: string) => document.getElementById(id) as T, buttons = ["no", "always", "yes"].map((id) => at<HTMLButtonElement>(id)), [no, always, yes] = buttons;
const order = (m: Order) => void chrome.runtime.sendMessage(m), work = (is: boolean) => { for (const b of buttons) b.disabled = !is; };
const [{ question }, { always: kept }] = await Promise.all([chrome.storage.session.get("question"), chrome.storage.local.get("always")]) as [{ question?: Question }, { always?: unknown }];
if (!question) window.close();
else {
  const isUse = question.kind === "use", stay = isUse ? namesIn(kept) : [], answer = (is: boolean, stays = false) => { clearTimeout(wait); removeEventListener("focus", pause); work(false); order({ do: "answer", id: question.id, yes: is, always: stays }); };
  at("title").textContent = isUse ? "Let Claude use this Chrome?" : `Allow ${question.site}?`;
  at("who").textContent = question.who; no.textContent = isUse ? "Not now" : "No"; always.hidden = at("times").hidden = isUse; at("stay").hidden = !stay.length;
  at("note").textContent = isUse ? `Claude gets new tabs of its own, with your logins. This window asks you for each ${stay.length ? "other " : ""}site when Claude needs it. Stop is on the button of this extension.` : "Claude can do there all that you can do: read, send, buy, delete. Every session of your Hwee can use it.";
  // The line stays in its place, else the next one moves under your finger.
  at("sites").replaceChildren(...stay.map((site) => row(site, ["Remove", `Remove ${site}`, (b) => { b.disabled = true; b.textContent = "Removed"; order({ do: "disallow", site }); }])));
  yes.addEventListener("click", () => answer(true)); always.addEventListener("click", () => answer(true, true)); no.addEventListener("click", () => answer(false));
  // Also after you come back to this window: the click that brings it to the front must not press a button.
  let wait: ReturnType<typeof setTimeout> | undefined;
  const pause = () => { clearTimeout(wait); work(false); wait = setTimeout(() => work(true), 500); };
  addEventListener("focus", pause); pause();
}
