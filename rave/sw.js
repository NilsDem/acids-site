// The RAVE engine shares memory between threads, which browsers only allow on pages sent with the two
// headers below. GitHub Pages can't send them, so this service worker adds them, for /rave/ only
// (on the rest of the site they would block the YouTube and Vimeo players).

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (new URL(request.url).origin !== self.location.origin) return; // models hosted elsewhere
  event.respondWith(fetch(request).then((response) => {
    if (!response.status) return response;
    const headers = new Headers(response.headers);
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
    const body = [204, 205, 304].includes(response.status) ? null : response.body;
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  }));
});
