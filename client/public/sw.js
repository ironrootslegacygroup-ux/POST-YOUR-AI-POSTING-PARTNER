/* POST service worker — web push for "your clip is ready" alerts. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_e) { data = {}; }
  const title = data.title || "POST";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag,
      data: { url: data.url || "/" },
      icon: "/manus-storage/post-icon-192x192_2cc81e59.png",
      badge: "/manus-storage/post-favicon-32_3fad65fc.png",
      vibrate: [80, 40, 80],
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) { c.navigate(url); return c.focus(); }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});

// Background uploads (Android Chrome): chunks keep uploading with POST closed.
self.addEventListener("backgroundfetchsuccess", (event) => {
  event.waitUntil(event.updateUI ? event.updateUI({ title: "Uploaded — POST is editing your video" }) : Promise.resolve());
});
self.addEventListener("backgroundfetchfail", (event) => {
  event.waitUntil(event.updateUI ? event.updateUI({ title: "Upload paused — open POST to finish" }) : Promise.resolve());
});
