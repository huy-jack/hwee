import { siteOf, typedHome } from "./rules.ts";
import type { Me, Order, Question } from "./shared.ts";

/*
 * The small window where you say yes. It shows one question and never changes to another one.
 * No button has the focus, and they work after half a second: a key or a click that was meant for another window says nothing.
 */
const at = <T extends HTMLElement>(id: string) => document.getElementById(id) as T, yes = at<HTMLButtonElement>("yes"), no = at<HTMLButtonElement>("no"), field = at<HTMLInputElement>("site");
const [{ question }, { me }] = await Promise.all([chrome.storage.session.get("question"), chrome.storage.local.get("me")]) as [{ question?: Question }, { me?: Me }];
if (!question) window.close();
else {
  const isUse = question.kind === "use", answer = (is: boolean, site?: string) => { yes.disabled = no.disabled = true; void chrome.runtime.sendMessage({ do: "answer", id: question.id, yes: is, ...(site && { site }) } satisfies Order); };
  at("title").textContent = isUse ? "Let Claude use this Chrome?" : `Allow ${question.site}?`;
  at("who").textContent = question.who; no.textContent = isUse ? "Not now" : "No"; at("first").hidden = !isUse;
  at("note").textContent = isUse ? "Claude gets new tabs of its own, with your logins, on the sites that you allow. Stop is on the button of this extension." : "Claude can do there all that you can do: read, send, buy, delete. Every session of your Hwee can use it, until you press Stop.";
  yes.addEventListener("click", () => { const text = field.value.trim(), site = siteOf(text); const isHwee = typedHome(text, me?.site); if (isUse && text && (!site || isHwee)) { at("wrong").textContent = isHwee ? "This is Hwee itself. Claude cannot use it here." : "This is not the name of a site."; at("wrong").hidden = false; return; } answer(true, isUse ? site ?? undefined : undefined); });
  no.addEventListener("click", () => answer(false));
  field.addEventListener("input", () => { at("wrong").hidden = true; });
  // Also after you come back to this window: the click that brings it to the front must not press a button.
  let wait: ReturnType<typeof setTimeout> | undefined;
  const pause = () => { clearTimeout(wait); yes.disabled = no.disabled = true; wait = setTimeout(() => { yes.disabled = no.disabled = false; }, 500); };
  addEventListener("focus", pause); pause();
}
