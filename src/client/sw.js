// Minimal service worker so Chrome can offer to install the app.
// It stores nothing: every page still comes from the server (no offline use).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Only page loads of the app itself; admin and data calls are left to the browser.
  if (request.mode !== "navigate" || new URL(request.url).pathname.startsWith("/admin")) return;
  event.respondWith(fetch(request));
});
