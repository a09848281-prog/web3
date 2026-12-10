const CACHE = "remote-camera-web3-shell-v3.11.0";
const SHELL = ["./", "./index.html", "./app.css", "./app.js", "./config.json", "./manifest.webmanifest", "./audio-utils.js", "./motion-core.js", "./history-buffer.js", "./icon.svg", "./bookmarklet/bookmarklet.txt"];
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async path => {
      const response = await fetch(path, { cache: "reload" });
      if (!response.ok) throw new Error("App shell fetch failed: " + path);
      await cache.put(path, response);
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("remote-camera-web3-shell-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const isConfig = url.pathname.endsWith("/config.json");
  const isShell = request.mode === "navigate" || /\/(index\.html|app\.js|app\.css|history-buffer\.js|bookmarklet\/bookmarklet\.txt)$/.test(url.pathname);
  if (isConfig || isShell) {
    event.respondWith(fetch(request, { cache: "no-store" }).then(response => {
      if (response.ok) caches.open(CACHE).then(cache => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request, { ignoreSearch: true })));
    return;
  }
  event.respondWith(caches.match(request, { ignoreSearch: true }).then(cached => cached || fetch(request)));
});
