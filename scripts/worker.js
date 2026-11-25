const prefix = "HomeTV:" + self.registration.scope + ":";
const name = prefix + "__VERSION__";
const shell = __FILES__.map(
  (file) => new URL(file, self.registration.scope).href,
);
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(name).then((cache) => cache.addAll(shell)));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== name) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || !req.url.startsWith(self.registration.scope))
    return;
  const target =
    req.mode === "navigate"
      ? new URL("index.html", self.registration.scope).href
      : req.url;
  if (shell.includes(target))
    event.respondWith(
      caches
        .open(name)
        .then(async (cache) => (await cache.match(target)) || fetch(req)),
    );
});
