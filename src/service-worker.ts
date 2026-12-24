import { build, files, version } from "$service-worker";

const CACHE = `cache-${version}`;
const ASSETS = [...build, ...files];
// Pages that open without a connection. Their HTML holds nothing of the user:
// each page reads the account and its data after it has opened.
const PAGES = [
  "/",
  "/budgets",
  "/reports",
  "/settings",
  "/auth/login",
  "/auth/register",
  "/auth/forgot-password",
  "/auth/reset-password",
];
// These do not exist, so the answer is the error page, which opens for every other
// address. A page names its files relative to its own address, so there is one for
// each number of parts.
const NO_PAGE = ["/no-page", "/no-page/here", "/no-page/here/either"];

// Install - cache static assets and pages. A new version then waits until Refresh
// is tapped or every tab of the app is closed.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.all([
          cache.addAll([
            ...ASSETS,
            ...PAGES.map((path) => new Request(path, { cache: "reload" })),
          ]),
          ...NO_PAGE.map((path) => storeErrorPage(cache, path)),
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

// addAll() refuses an answer with status 404
async function storeErrorPage(cache: Cache, path: string) {
  const answer = await fetch(path, { cache: "reload" });
  if (answer.status === 404) await cache.put(path, answer);
}

// Where the server sends an address on to: the list is on Month now, and no
// address ends with a slash
function movedTo(path: string) {
  if (path === "/transactions") return "/";
  return path.replace(/\/+$/, "") || "/";
}

// The server gets 3 seconds. After that, or without a connection, the stored page
// opens. A page that is not stored keeps waiting for the server, and without a
// connection the error page opens.
async function openPage(request: Request, path: string): Promise<Response> {
  const cache = await caches.open(CACHE);
  const stored = await cache.match(path);
  const fresh = fetch(request);
  if (!stored) {
    return fresh.catch(async () => {
      const goal = movedTo(path);
      if (goal !== path) return Response.redirect(self.location.origin + goal);
      const errorPage = NO_PAGE[path.split("/").length - 2];
      return (errorPage && (await cache.match(errorPage))) || Response.error();
    });
  }
  const tooSlow = new Promise<Response>((resolve) =>
    setTimeout(() => resolve(stored), 3000),
  );
  return Promise.race([fresh, tooSlow]).catch(() => stored);
}
