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
  // Each push must show something: an iPhone ends a subscription that stays silent.
  e.waitUntil(self.registration.showNotification(n.title, { body: n.body, tag: n.tag, renotify: true, icon: "/icon.png", data: { url: n.url } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { url } = e.notification.data;
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ open: url });
    await open.focus();
  })());
});
