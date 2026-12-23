import { build, files, version } from "$service-worker";

const CACHE = `cache-${version}`;
const ASSETS = [...build, ...files];

// Install - cache static assets only. A new version then waits until Refresh is
// tapped or every tab of the app is closed.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

// Activate - clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()), // Take control immediately
  );
});

// Listen for skip waiting message
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Fetch - minimal caching strategy
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== "GET") return;

  // Skip Supabase API calls - always fresh
  if (url.hostname.includes("supabase.co")) return;

  // Skip local API calls - always fresh
  if (url.pathname.startsWith("/api/")) return;

  // Files of a newer version are not in this cache. Without this they got the 3
  // second limit for pages, and a slow line received an error instead of code.
  if (request.mode !== "navigate" && !ASSETS.includes(url.pathname)) return;

  event.respondWith(
    caches.open(CACHE).then((cache) => {
      // Static assets: cache-first
      if (ASSETS.includes(url.pathname)) {
        return cache.match(request).then(
          (cached) =>
            cached ||
            fetch(request).then((response) => {
              cache.put(request, response.clone());
              return response;
            }),
        );
      }

      // Pages: network-first with fast timeout
      return fetch(request, {
        signal: AbortSignal.timeout(3000),
      }).catch(
        () => cache.match("/") || new Response("Offline", { status: 503 }),
      );
    }),
  );
});
