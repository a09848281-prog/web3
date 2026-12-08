const CACHE = "remote-camera-web3-shell-v3.4.0";
const SHELL = [
  "./", "./index.html", "./app.css", "./app.js", "./config.json",
  "./manifest.webmanifest", "./audio-utils.js", "./motion-core.js", "./icon.svg"
];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith("remote-camera-web3-shell-") && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // GAS URL and app-version settings may be changed after installation.
  // Always refresh config.json from the network; use cache only when offline.
  if (url.pathname.endsWith("/config.json")) {
    event.respondWith(fetch(request, { cache: "no-store" }).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(() => caches.match(request, { ignoreSearch: true })));
    return;
  }

  event.respondWith(caches.match(request, { ignoreSearch: true }).then(cached => cached || fetch(request)));
});

