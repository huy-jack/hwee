import { attempt, call } from "./api.ts";
import { plural } from "./lib.ts";
import type { Mine } from "./types.ts";
import { Soft } from "./ui.tsx";

/* Claude in your own Chrome (src/my-chrome.ts), in the Browser panel. The yes comes from that Chrome itself, never from this page. */
const ask = (id: string, button: HTMLButtonElement | null, body: object) => attempt(button, () => call(`/api/sessions/${id}/chrome`, body));
export const useMine = (id: string, chrome: string, button: HTMLButtonElement | null = null) => ask(id, button, { do: "use", chrome });
const Stop = ({ id, label }: { id: string; label: string }) => <button className="btn" type="button" onClick={(e) => void ask(id, e.currentTarget, { do: "stop" })}>{label}</button>;
/** With one Chrome its name says nothing new. */
export const useWords = (all: Mine["chromes"], name: string) => (all.length > 1 ? `Use my Chrome: ${name}` : "Use my Chrome");

/** No page is open, and this session has your Chrome or waits for your yes. Null: neither. */
export function MineGuide({ id, mine }: { id: string; mine: Mine }) {
  if (mine.asks) return <div className="guide" role="status"><h4>{`Say yes in Chrome: ${mine.asks}`}</h4><p>A small window asks you there. It waits 5 minutes.</p><Stop id={id} label="Cancel" /></div>;
  if (mine.has && !mine.has.on) return <div className="guide" role="status"><h4>{`${mine.has.name} is not connected`}</h4><p>Open that Chrome on its computer. It connects by itself. If not, press the Hwee button there.</p><Stop id={id} label="Stop using my Chrome" /></div>;
  return null;
}
/** Under the start of Claude's own browser: or yours. */
export function MineOffer({ id, mine }: { id: string; mine: Mine }) {
  if (mine.has) return <div className="guide"><Stop id={id} label="Stop using my Chrome" /></div>;
  const on = mine.chromes.filter((c) => c.on), off = mine.chromes.filter((c) => !c.on);
  return <div className="guide own"><h4>Or your own Chrome</h4><p>You are logged in there already. You allow each website, and you can stop it at any time.</p>
    {mine.text && <p role="status">{mine.text}</p>}
    {on.map((c) => <button key={c.id} className="btn" type="button" onClick={(e) => void useMine(id, c.id, e.currentTarget)}>{useWords(mine.chromes, c.name)}</button>)}
    {off.length > 0 && <Soft>{`${off.map((c) => c.name).join(", ")}: not connected now.`}</Soft>}
    {!mine.chromes.length && <a className="btn" href="#/settings/security">Connect a Chrome</a>}
  </div>;
}
/** Over the picture: whose browser this is. */
export function MineLine({ id, mine: { has, asks, text } }: { id: string; mine: Mine }) {
  if (asks) return <div className="shared own" role="status"><p><b>{`Say yes in Chrome: ${asks}`}</b><small>A small window asks you there.</small></p><Stop id={id} label="Cancel" /></div>;
  if (has) return <div className="shared own"><p><b>{has.on ? `Your own Chrome: ${has.name}` : `${has.name} is not connected`}</b><small title={has.sites.join(", ")}>{!has.on ? "Open that Chrome on its computer." : has.sites.length ? `Claude can use ${has.sites.length > 2 ? plural(has.sites.length, "site") : has.sites.join(" and ")}` : "No site is allowed yet."}</small></p><Stop id={id} label="Stop" /></div>;
  return text ? <div className="shared own" role="status"><p>{text}</p></div> : null;
}
