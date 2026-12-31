import { isHome, homesOf, namesIn, siteOf, typedHome } from "./rules.ts";
import { parseLine, row, type Access, type Asked, type Me, type Order, type Status } from "./shared.ts";

const at = <T extends HTMLElement>(id: string) => document.getElementById(id) as T, line = at<HTMLTextAreaElement>("line"), name = at<HTMLInputElement>("name");
const say = (state: Status["state"], text: string) => { at("status").dataset.state = state; at("status").textContent = text; };
const order = (m: Order) => void chrome.runtime.sendMessage(m);
function button(text: string, label: string, press: () => void): HTMLButtonElement { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.ariaLabel = label; b.addEventListener("click", press); return b; }
let was = "";
/** The page behind this window. Chrome gives its address because you pressed the button. */
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }), page = /^https?:/.test(tab?.url ?? "") ? tab!.url! : null;
async function show(): Promise<void> {
  const [{ me, always }, { on, status, access, newer }] = await Promise.all([chrome.storage.local.get(["me", "always"]), chrome.storage.session.get(["on", "status", "access", "newer"])]) as [{ me?: Me; always?: unknown }, { on?: boolean; status?: Status; access?: Access; newer?: string }];
  at("connect").hidden = Boolean(me); at("known").hidden = !me;
  say(status?.state ?? "off", status?.text ?? (me ? "Off" : "Not connected yet"));
  if (!me) return;
  at("who").textContent = me.name; at("site").textContent = me.site; at("turn").textContent = on ? "Stop" : "Turn on"; at("used").hidden = !access?.used; at("forget").hidden = Boolean(access?.used);
  at("newer").hidden = !newer; at("newer").textContent = newer ? `There is a new version of this extension: ${newer}. The steps are in Hwee: Settings, Security.` : "";
  // Only when it is another one: else a list moves under your finger.
  const stay = namesIn(always), now = JSON.stringify([access, stay]), remove = (site: string): Parameters<typeof row>[1] => ["Remove", `Remove ${site}`, () => order({ do: "disallow", site })];
  if (now === was) return;
  was = now;
  // While Claude works here, these are in the list of what it can use.
  at("stay").hidden = !stay.length || Boolean(access?.used); at("kept").replaceChildren(...stay.map((s) => row(s, remove(s))));
  if (!access) return;
  const here = isHome(page ?? undefined, homesOf(me.site)) ? null : siteOf(page), isNew = here !== null && !access.sites.includes(here);
  at("this").hidden = !isNew; at("here").replaceChildren(...(isNew ? [row(here, ["Allow", `Allow ${here}`, () => order({ do: "allow", site: here })], ["Always", `Always allow ${here}`, () => order({ do: "allow", site: here, always: true })])] : []));
  at("none").hidden = access.sites.length > 0; at("stopped").hidden = !access.blocked.some((s) => s !== here);
  at("sites").replaceChildren(...access.sites.map((s) => { const li = row(s, remove(s)); if (stay.includes(s)) li.firstElementChild!.append(Object.assign(document.createElement("small"), { textContent: " always" })); return li; }));
  at("blocked").replaceChildren(...access.blocked.filter((s) => s !== here).map((s) => row(s, ["Allow", `Allow ${s}`, () => order({ do: "allow", site: s })])));
  at("passwords").replaceChildren(...access.sessions.filter((s) => s.password).map((s) => {
    const box = document.createElement("div"), text = document.createElement("span"); box.className = "says";
    text.textContent = `A password is in the page of "${s.title}". Claude waits until you send it or empty the field.`;
    box.append(text, button("Continue anyway", "Continue anyway, Claude can then see this page", () => order({ do: "anyway", key: s.key }))); return box;
  }));
}
/** The line of the Hwee page that you look at, so you copy nothing. Chrome lets us look into this one page because you pressed the button. */
async function find(): Promise<void> {
  if (!tab?.id || !page) return;
  const [got] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.querySelector("[data-hwee-line]")?.getAttribute("data-hwee-line") }), text = got?.result, parsed = typeof text === "string" ? parseLine(text) : null;
  if (!parsed || parsed.site !== new URL(page).origin || line.value) return; // a page can only offer itself
  line.value = text!; at("paste").hidden = true; at("found").hidden = false; at("where").textContent = new URL(parsed.site).host;
  if (!name.value) { name.value = `Chrome, ${(navigator as { userAgentData?: { platform: string } }).userAgentData?.platform || "computer"}`; name.select(); }
}
at("connect").addEventListener("submit", (e) => {
  e.preventDefault();
  const parsed = parseLine(line.value);
  if (!parsed) return say("bad", "This is not the line from Hwee. Copy it again, as a whole.");
  // The background part does it: this window closes when you click beside it.
  void chrome.storage.session.set({ asked: { ...parsed, name: name.value } satisfies Asked });
});
// While you correct it, the old error is not true any more.
at("connect").addEventListener("input", () => { if (at("status").dataset.state === "bad") say("off", "Not connected yet"); });
at("more").addEventListener("input", () => at<HTMLInputElement>("more").setCustomValidity(""));
at("add").addEventListener("submit", (e) => {
  e.preventDefault(); const field = at<HTMLInputElement>("more"), site = siteOf(field.value);
  if (typedHome(field.value, at("site").textContent!)) { field.setCustomValidity("This is Hwee itself. Claude cannot use it here."); return void field.reportValidity(); }
  if (!site) return field.select();
  field.value = ""; order({ do: "allow", site });
});
at("turn").addEventListener("click", async () => { const { on } = await chrome.storage.session.get("on"); await chrome.storage.session.set({ on: !on }); });
at("forget").addEventListener("click", () => order({ do: "forget" }));
chrome.storage.onChanged.addListener(() => void show());
await show();
if (!at("connect").hidden) await find().catch(() => {}); // a page of Chrome itself
