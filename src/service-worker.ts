import { build, files, version } from "$service-worker";

const CACHE = `cache-${version}`;
const ASSETS = [...build, ...files];
// Pages that open without a connection. Their HTML holds nothing of the user:
// each page reads the account and its data after it has opened.
const PAGES = ["/", "/budgets", "/reports", "/settings", "/auth/login"];

// Install - cache static assets and pages. A new version then waits until Refresh
// is tapped or every tab of the app is closed.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll([
          ...ASSETS,
          ...PAGES.map((path) => new Request(path, { cache: "reload" })),
        ]),
      ),
  );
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

  if (request.mode === "navigate") {
    event.respondWith(openPage(request, url.pathname));
    return;
  }

  // Files of a newer version are not in this cache: the browser loads them itself
  if (!ASSETS.includes(url.pathname)) return;

  // Static assets: cache-first
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            cache.put(request, response.clone());
            return response;
          }),
      ),
    ),
  );
});

// The server gets 3 seconds. After that, or without a connection, the stored page
// opens. A page that is not stored keeps waiting for the server.
async function openPage(request: Request, path: string): Promise<Response> {
  const cache = await caches.open(CACHE);
  const stored = await cache.match(path);
  const fresh = fetch(request);
  if (!stored) return fresh;
  const tooSlow = new Promise<Response>((resolve) =>
    setTimeout(() => resolve(stored), 3000),
  );
  return Promise.race([fresh, tooSlow]).catch(() => stored);
}
