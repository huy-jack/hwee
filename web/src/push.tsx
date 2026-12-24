import { useEffect, useState } from "react";
import { attempt, call } from "./api.ts";
import { isLogin, store } from "./lib.ts";
import { get, toast, useApp } from "./state.ts";
import { panel, Soft } from "./ui.tsx";

/* Notifications on this device. */
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const subscription = async () => (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
const wantsDone = () => store.get("push:done", "") === "yes", wantsUsage = () => store.get("push:usage", "") !== "no", wantsServer = () => store.get("push:server", "") !== "no";
/** The profile is on for this device. */
export const hears = (p: string) => store.get(`push:${p}`, "") !== "no";
const savePush = (sub: PushSubscription) => call("/api/push/on", { subscription: sub.toJSON(), done: wantsDone(), usage: wantsUsage(), server: wantsServer(), mute: get().profiles.map((p) => p.id).filter((p) => !hears(p)) });
const keyBytes = (key: string) => Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
export const notifiesHere = async () => canPush && isSecureContext && Notification.permission === "granted" && Boolean(await subscription());
export const endpointHere = async () => (canPush && isSecureContext ? (await subscription().catch(() => null))?.endpoint : undefined);
/** The server can lose the address of this device, or the browser can change it. Each visit repairs that. */
export async function keepPush() {
  if (!canPush || Notification.permission !== "granted" || isLogin()) return;
  const sub = await subscription();
  if (sub) await savePush(sub);
}
export const pushPanel = () => void panel("Notifications", <Push />);

/** In the panel of the bell, and in the settings. */
export function Push() {
  const warnAt = useApp((s) => s.settings.warnAt), profiles = useApp((s) => s.profiles), [found, setFound] = useState<{ key: string; sub: PushSubscription | null } | null>(null), [, setAnswer] = useState("");
  const blocked = !isSecureContext ? "Notifications need a secure address. Open the dashboard at its https:// address on this device, and log in there once. On the computer that runs it, \"tailscale serve status\" shows the address."
    : !canPush ? "On an iPhone, notifications work only in the Home Screen app. In Safari, tap Share, then Add to Home Screen. Open Hwee from the Home Screen, log in once, and come back here."
    : Notification.permission === "denied" ? "Notifications are blocked for this page. Allow them in the settings of this device or browser, then come back here." : "";
  const load = () => attempt(null, async () => { const [{ key }, sub] = await Promise.all([call<{ key: string }>("/api/push"), subscription()]); setFound({ key, sub: sub ?? null }); });
  useEffect(() => { if (!blocked) void load(); }, [warnAt]);
  if (blocked) return <Soft>{blocked}</Soft>;
  if (!found) return <Soft>Loading…</Soft>;
  const { key, sub } = found, what = <Soft>This device tells you when Claude needs you. It shows the name of the session, not the request.</Soft>;
  const turnOn = async () => {
    const answer = await Notification.requestPermission(); // first: Safari wants it directly after the tap
    if (answer !== "granted") return setAnswer(answer);
    await navigator.serviceWorker.register("/sw.js");
    await savePush(await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    await load();
  };
  if (!sub) return <>{what}<div className="actions"><button className="btn primary" type="button" onClick={(e) => attempt(e.currentTarget, turnOn)}>Turn on</button></div></>;
  /** Goes back when the server did not save it. */
  const save = (box: HTMLInputElement, key: string, valueOf: (on: boolean) => string) => attempt(box, async () => {
    const put = () => store.set(key, valueOf(box.checked));
    put();
    try { await savePush(sub); } catch (e) { box.checked = !box.checked; put(); throw e; }
  });
  return <>{what}
    {profiles.map(({ id: p, name }) => <label key={p} className="turn"><span>{`Sessions of ${name}`}</span><input className="flip" type="checkbox" role="switch" defaultChecked={hears(p)} onChange={(e) => save(e.currentTarget, `push:${p}`, (on) => (on ? "" : "no"))} /></label>)}
    <label className="turn"><span>When Claude finishes<small>In the profiles that are on. For one session only, in any profile, use “⋯” in that session. Not for sessions that are open in a terminal.</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsDone()} onChange={(e) => save(e.currentTarget, "push:done", (on) => (on ? "yes" : ""))} /></label>
    <label className="turn"><span>{`When ${warnAt || 80}% of the 5-hour limit is used`}<small>{warnAt ? "Once for each 5 hours." : "Off for all devices, in Settings."}</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsUsage()} onChange={(e) => save(e.currentTarget, "push:usage", (on) => (on ? "" : "no"))} /></label>
    <label className="turn"><span>When the server is almost out of memory or disk<small>Once, until it is better again.</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsServer()} onChange={(e) => save(e.currentTarget, "push:server", (on) => (on ? "" : "no"))} /></label>
    <div className="actions">
      <button className="btn" type="button" onClick={(e) => attempt(e.currentTarget, async () => { await call("/api/push/off", { endpoint: sub.endpoint }); await sub.unsubscribe(); await load(); })}>Turn off</button>
      <button className="btn primary" type="button" onClick={(e) => attempt(e.currentTarget, async () => { await savePush(sub); await call("/api/push/test", { endpoint: sub.endpoint }); toast("Sent. It arrives in a few seconds."); })}>Send a test</button>
    </div></>;
}
