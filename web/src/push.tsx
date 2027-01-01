import { useEffect, useState } from "react";
import { attempt, call } from "./api.ts";
import { isLogin, store } from "./lib.ts";
import { get, needsYou, toast, useApp } from "./state.ts";
import { panel, Soft } from "./ui.tsx";

/* Notifications on this device. */
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const subscription = async () => (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
const wantsDone = () => store.get("push:done", "") === "yes", wantsUsage = () => store.get("push:usage", "") !== "no", wantsServer = () => store.get("push:server", "") !== "no", wantsButtons = () => store.get("push:buttons", "") === "yes";
/** An iPhone shows no buttons in the notification of a web app. */
const canButtons = canPush && ((Notification as { maxActions?: number }).maxActions ?? 0) >= 2;
/** The profile is on for this device. */
export const hears = (p: string) => store.get(`push:${p}`, "") !== "no";
const savePush = async (sub: PushSubscription) => { await call("/api/push/on", { subscription: sub.toJSON(), done: wantsDone(), usage: wantsUsage(), server: wantsServer(), mute: get().profiles.map((p) => p.id).filter((p) => !hears(p)), buttons: canButtons && wantsButtons() }); isOn = true; showNumber(); };
/** Notifications are on here. Only then the icon has a number: a push must be able to change it while Hwee is closed. */
let isOn = false;
/** How many sessions wait for you, on the icon of the installed app: of every profile that is on for this device. The shown profile is counted here, the others by the server. */
export function showNumber() {
  const { profile, profiles, sessions, listLoaded, listErrors, waiting } = get(), nav = navigator as { setAppBadge?: (n: number) => Promise<void> };
  if (isLogin()) return noNumber(); // logged out: nothing changes it any more
  if (!isOn || !nav.setAppBadge || !listLoaded || listErrors.length) return;
  const all = profiles.map((p) => p.id).filter(hears).map((p) => (p === profile ? sessions.filter(needsYou).length : waiting[p]));
  if (!all.some((n) => n === undefined)) nav.setAppBadge(all.reduce<number>((sum, n) => sum + n!, 0)).catch(() => {});
}
const noNumber = () => { isOn = false; (navigator as { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => {}); };
const keyBytes = (key: string) => Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
export const notifiesHere = async () => canPush && isSecureContext && Notification.permission === "granted" && Boolean(await subscription());
export const endpointHere = async () => (canPush && isSecureContext ? (await subscription().catch(() => null))?.endpoint : undefined);
/** The server can lose the address of this device, or the browser can change it. Each visit repairs that. */
export async function keepPush() {
  if (isLogin()) return;
  const sub = canPush && Notification.permission === "granted" ? await subscription() : null;
  if (sub) await savePush(sub); else noNumber(); // turned off in the browser: the last number would stay
}
/** This browser or this address cannot do it. */
export const isBlocked = () => !isSecureContext || !canPush;
/** False: you said no. */
export async function turnOnPush(key: string): Promise<boolean> {
  if (await Notification.requestPermission() !== "granted") return false; // first: Safari wants it directly after the tap
  await navigator.serviceWorker.register("/sw.js");
  await savePush(await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  return true;
}
/** Asked before you press the button, for the same reason. */
export const pushKey = async (): Promise<string> => (await call<{ key: string }>("/api/push")).key;
export const pushPanel = () => void panel("Notifications", <Push />);

/** In the panel of the bell, and in the settings. */
export function Push() {
  const warnAt = useApp((s) => s.settings.warnAt), profiles = useApp((s) => s.profiles), [found, setFound] = useState<{ key: string; sub: PushSubscription | null } | null>(null), [, setAnswer] = useState("");
  const blocked = !isSecureContext ? "Notifications need an https:// address. In Settings, Phone and devices shows how to get one. Then open Hwee there and log in once."
    : !canPush ? "On an iPhone, notifications work only in the Home Screen app. In Safari, tap Share, then Add to Home Screen. Open Hwee from the Home Screen, log in once, and come back here."
    : Notification.permission === "denied" ? "Notifications are blocked for this page. Allow them in the settings of this device or browser, then come back here." : "";
  const load = () => attempt(null, async () => { const [key, sub] = await Promise.all([pushKey(), subscription()]); setFound({ key, sub: sub ?? null }); });
  useEffect(() => { if (!blocked) void load(); }, [warnAt]);
  if (blocked) return <Soft>{blocked}</Soft>;
  if (!found) return <Soft>Loading…</Soft>;
  const { key, sub } = found, what = <Soft>This device tells you when Claude needs you. {canButtons && wantsButtons() ? "It shows the name of the session, and a short command with its buttons." : "It shows the name of the session, not the request."}</Soft>;
  const turnOn = async () => {
    if (await turnOnPush(key)) await load(); else setAnswer(Notification.permission);
  };
  if (!sub) return <>{what}<div className="actions"><button className="btn primary" type="button" onClick={(e) => attempt(e.currentTarget, turnOn)}>Turn on</button></div></>;
  /** Goes back when the server did not save it. */
  const save = (box: HTMLInputElement, key: string, valueOf: (on: boolean) => string) => attempt(box, async () => {
    const put = () => store.set(key, valueOf(box.checked));
    put();
    try { await savePush(sub); } catch (e) { box.checked = !box.checked; put(); throw e; }
    setAnswer(`${key} ${box.checked}`); // the text above can be another one now
  });
  return <>{what}
    {profiles.map(({ id: p, name }) => <label key={p} className="turn"><span>{`Sessions of ${name}`}</span><input className="flip" type="checkbox" role="switch" defaultChecked={hears(p)} onChange={(e) => save(e.currentTarget, `push:${p}`, (on) => (on ? "" : "no"))} /></label>)}
    {canButtons && <label className="turn"><span>Allow and Deny in the notification<small>Only for a short command that does not look risky. You then see the whole command in the notification, also on a locked screen. Somebody who holds this device can perhaps read it and press Allow.</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsButtons()} onChange={(e) => save(e.currentTarget, "push:buttons", (on) => (on ? "yes" : ""))} /></label>}
    <label className="turn"><span>When Claude finishes<small>In the profiles that are on. For one session only, in any profile, use “⋯” in that session. Not for sessions that are open in a terminal.</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsDone()} onChange={(e) => save(e.currentTarget, "push:done", (on) => (on ? "yes" : ""))} /></label>
    <label className="turn"><span>{`When ${warnAt || 80}% of the 5-hour limit is used`}<small>{warnAt ? "Once for each 5 hours." : "Off for all devices, in Settings."}</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsUsage()} onChange={(e) => save(e.currentTarget, "push:usage", (on) => (on ? "" : "no"))} /></label>
    <label className="turn"><span>When the server is almost out of memory or disk<small>Once, until it is better again.</small></span><input className="flip" type="checkbox" role="switch" defaultChecked={wantsServer()} onChange={(e) => save(e.currentTarget, "push:server", (on) => (on ? "" : "no"))} /></label>
    <div className="actions">
      <button className="btn" type="button" onClick={(e) => attempt(e.currentTarget, async () => { await call("/api/push/off", { endpoint: sub.endpoint }); await sub.unsubscribe(); noNumber(); await load(); })}>Turn off</button>
      <button className="btn primary" type="button" onClick={(e) => attempt(e.currentTarget, async () => { await savePush(sub); await call("/api/push/test", { endpoint: sub.endpoint }); toast("Sent. It arrives in a few seconds."); })}>Send a test</button>
    </div></>;
}
