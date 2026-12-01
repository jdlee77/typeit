// Lets the phone page open with no signal. Every request goes to the network first, so a new version
// arrives as soon as the phone is online; the saved copy is used only when the network fails.
// (Linking itself always needs internet.)
const CACHE = "typeit";
const FILES = [
  "./", "index.html", "help.html", "manifest.webmanifest", "src/app.css", "src/phone.js", "src/link.js", "src/entries.js",
  "src/scanner.js", "src/scan-reading.js", "src/dom.js", "vendor/peerjs-1.5.5.min.js",
  "vendor/zxing-wasm-reader-3.1.6.js", "vendor/zxing_reader-3.1.6.wasm", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request);
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    } catch {
      return (await cache.match(event.request, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});
