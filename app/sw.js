// Keeps the app's own files on the phone so it opens fast and without signal.
//
// CHANGE THE VERSION whenever any file listed below changes. That is what tells every phone
// there is something new: it fetches a fresh copy of everything, then offers "update".
const VERSION = "2026-12-22.1";

const CACHE = "teleios-crm-" + VERSION;
const SHELL = [
  "/app/", "/app/app.css", "/app/config.js", "/app/main.js", "/app/db.js", "/app/ui.js",
  "/app/signin.js", "/app/clients.js", "/app/client.js", "/app/team.js", "/app/vendor/supabase-js-2.121.0.js",
  "/app/manifest.webmanifest", "/app/icons/icon-192.png", "/fonts/anton.woff2", "/fonts/host-grotesk.woff2", "/favicon.svg"
];

self.addEventListener("install", e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" }))))));

self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith("teleios-crm-") && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener("message", e => { if (e.data === "take over") self.skipWaiting(); });

// Only the files above are ever answered from here. Everything else, above all anything from
// Supabase, goes straight to the network and is never stored.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const path = url.pathname === "/app/index.html" ? "/app/" : url.pathname;
  if (SHELL.includes(path)) e.respondWith(caches.open(CACHE).then(c => c.match(path)).then(r => r || fetch(e.request)));
});
