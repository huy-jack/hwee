"use strict";
// For notifications, and for one saved page that says why the app does not open. The app itself is never saved:
// it always comes from the server, so an old version cannot stay on a device.
const SAVED = ["/offline.html", "/offline.css", "/icon.svg"], CACHE = "offline-2"; // new name when one of these files changes
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SAVED))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))));
self.addEventListener("fetch", (e) => {
  if (new URL(e.request.url).pathname.startsWith("/api/")) return; // a file that you save can take longer than the 10 seconds below
  if (e.request.mode === "navigate") e.respondWith((async () => {
    try {
      const res = await fetch(e.request, { signal: AbortSignal.timeout(10_000) }); // a computer that sleeps gives no answer at all
      if (res.status !== 502) return res; // 502: Tailscale answers, the dashboard does not
    } catch { /* no connection */ }
    return caches.match("/offline.html");
  })());
  else if (SAVED.includes(new URL(e.request.url).pathname)) e.respondWith(caches.match(e.request).then((saved) => saved ?? fetch(e.request))); // saved first, so the page never waits for the network
});
self.addEventListener("push", (e) => {
  const n = e.data.json();
  // Each push must show something: an iPhone ends a subscription that stays silent. So nothing of the number can hold it up.
  e.waitUntil(Promise.all([show(n, n.ask ? { actions: [{ action: "deny", title: "Deny" }, { action: "allow", title: "Allow" }], data: { url: n.url, title: n.title, tag: n.tag, ask: n.ask } } : {}), number(n.waiting)]));
});
const show = (n, more) => self.registration.showNotification(n.title, { body: n.body, tag: n.tag, renotify: true, icon: "/icon.png", data: { url: n.url }, ...more });
/** On the icon of the installed app. 0 takes it away. Not every browser can do it. */
async function number(waiting) {
  if (typeof waiting !== "number") return;
  try { await self.navigator.setAppBadge?.(waiting); } catch { /* the icon stays as it is */ }
}
/** The button of a notification. Each notification has its own request, so an old one never answers a newer request. When it worked, the notification is gone and that is all. */
async function answer({ ask, title, tag, url }, decision) {
  let problem;
  try {
    const res = await fetch(`/api/sessions/${ask.id}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: ask.requestId, decision }), signal: AbortSignal.timeout(15_000) });
    if (res.ok) return;
    const said = (await res.json().catch(() => ({}))).error;
    if (res.status === 409) problem = said?.replace("in the dashboard", "in Hwee");
    if (res.status === 401) problem = "You are logged out on this device, so your answer did not arrive.";
  } catch { /* no connection */ }
  // With any other error it can have arrived: a service can stop after it had the answer.
  await show({ title, tag, url, body: `${problem ?? "Hwee gave no clear reply, so it is not sure that your answer arrived."} Tap to open the session.` });
}
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { data } = e.notification, { url } = data;
  if (data.ask && (e.action === "allow" || e.action === "deny")) return e.waitUntil(answer(data, e.action));
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ open: url });
    await open.focus();
  })());
});
