const CACHE = "remote-camera-web3-shell-v3.3.0";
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

self.addEventListener("push",event=>{
  event.waitUntil((async()=>{
    let payload={};
    try{payload=event.data?event.data.json():{};}catch(_){}
    const notification=payload.notification||payload.extras?.push?.notification||{};
    const data=payload.data||payload.extras?.push?.data||{};
    await self.registration.showNotification(String(notification.title||"Remote Camera"),{
      body:String(notification.body||"Androidカメラが動きを検知しました。"),
      icon:notification.icon||"./icon.svg",
      badge:notification.badge||"./icon.svg",
      tag:"remote-camera-motion-"+String(data.deviceId||"camera"),
      renotify:false,
      data:{url:data.url||"./",deviceId:data.deviceId||""}
    });
  })());
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const target=event.notification.data?.url||"./";
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for(const client of clients){if("focus" in client){await client.focus();return;}}
    if(self.clients.openWindow)await self.clients.openWindow(target);
  })());
});
