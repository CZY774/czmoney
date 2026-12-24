// The service worker on a production build: when may the page reload, and does the
// app open without a connection?
// Usage: npm run build, npx vite preview --port 4173, then node update.cjs
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const http = require("http");
const { readdirSync } = require("fs");
const ROUTES = require("path").join(__dirname, "../../src/routes");

const TARGET = new URL(process.env.BASE_URL || "http://localhost:4173");
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fixtures and mocks of form.cjs, for the address a case uses
const formSource = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
const fixtures = (base) => eval("(() => {" + formSource.replace(/^const BASE = .*$/m, "const BASE = " + JSON.stringify(base) + ";") + "\nreturn { mock, session, STORAGE_KEY, SUPA }; })()");

const results = [];
const errors = [];
const check = (label, ok, extra = "") => { results.push(!!ok); console.log((ok ? "PASS " : "FAIL ") + label + (extra !== "" ? " " + extra : "")); };

// Passes everything on to the preview server. A "deploy" changes the worker
// file, which is how a browser notices a new version. The added lines let the
// test ask a worker which version it is. slow holds back pages, down drops
// every request.
async function serve(port) {
  const state = { deployed: 1, slow: 0, down: false, base: "http://localhost:" + port };
  const server = http.createServer((req, res) => {
    if (state.down) return void req.socket.destroy();
    if (req.url === "/_app/immutable/newer-version.js") return void setTimeout(() => { res.writeHead(200, { "content-type": "text/javascript" }); res.end("export default 1;"); }, 4000);
    const worker = req.url === "/service-worker.js";
    const page = (req.headers.accept || "").includes("text/html");
    const pass = () => {
      const up = http.request({ host: TARGET.hostname, port: TARGET.port, path: req.url, method: req.method, headers: { ...req.headers, host: TARGET.host, "accept-encoding": "identity" } }, (answer) => {
        if (!worker) { res.writeHead(answer.statusCode, answer.headers); return void answer.pipe(res); }
        let body = "";
        answer.setEncoding("utf8");
        answer.on("data", (part) => (body += part));
        answer.on("end", () => {
          res.writeHead(answer.statusCode, { "content-type": "text/javascript", "cache-control": "no-cache" });
          res.end(body + "\n;self.addEventListener('message', (e) => { if (e.data === 'which') e.ports[0].postMessage(" + state.deployed + "); });");
        });
      });
      up.on("error", () => { res.writeHead(502); res.end(); });
      req.pipe(up);
    };
    if (page && state.slow) setTimeout(pass, state.slow);
    else pass();
  });
  await new Promise((r) => server.listen(port, r));
  state.close = () => { server.close(); server.closeAllConnections(); };
  return state;
}

const watch = (page) => {
  page.setDefaultTimeout(15000);
  page.documents = 0;
  page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) page.documents++; });
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
  return page;
};
const controlled = (page) => page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });

/* ---- a new version ---- */

async function updates(browser) {
  const proxy = await serve(4174);
  const context = await browser.newContext(PHONE);
  const open = async (path) => {
    const page = watch(await context.newPage());
    await page.goto(proxy.base + path, { waitUntil: "load" });
    return page;
  };
  const which = (page) => page.evaluate(() => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = (e) => r(e.data); navigator.serviceWorker.controller.postMessage("which", [c.port2]); }));
  const deploy = async (page) => { proxy.deployed++; await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); }); };
  const toast = (page) => page.locator(".toast").filter({ hasText: "Update ready" });
  const refresh = (page) => toast(page).getByRole("button", { name: "Refresh" }).click();

  const a = await open("/auth/register");
  await a.locator("#email").fill("uji@example.com");
  await controlled(a);
  await sleep(1500);
  check("first visit: the worker takes over without a reload", a.documents === 1 && (await a.locator("#email").inputValue()) === "uji@example.com", "documents=" + a.documents + " email=" + (await a.locator("#email").inputValue()));

  const slow = await a.evaluate(async () => { const r = await fetch("/_app/immutable/newer-version.js"); return r.status + " " + (await r.text()); });
  check("a file of a newer version may take longer than 3 seconds", slow === "200 export default 1;", slow);

  await a.locator("#email").fill("uji@example.com");
  const before = a.documents;
  await deploy(a);
  await toast(a).waitFor();
  await sleep(1500);
  check("new version: says so, waits, and leaves the form alone", a.documents === before && (await a.locator("#email").inputValue()) === "uji@example.com" && (await which(a)) === 1, "documents=" + a.documents + " version=" + (await which(a)));
  await refresh(a).catch(() => {});
  await sleep(2500);
  check("Refresh reloads once, into the new version", a.documents === before + 1 && (await which(a)) === 2, "documents=" + a.documents + " version=" + (await which(a)));

  const b = await open("/auth/login");
  await controlled(b);
  const [openA, openB] = [a.documents, b.documents];
  await deploy(b);
  await Promise.all([toast(a).waitFor(), toast(b).waitFor()]);
  await refresh(a).catch(() => {});
  await sleep(2000);
  check("two tabs: Refresh in one does not reload the other", a.documents === openA + 1 && b.documents === openB, "a=" + a.documents + " b=" + b.documents);
  await refresh(b).catch(() => {});
  await sleep(2000);
  check("two tabs: Refresh in the other one still works", b.documents === openB + 1 && (await which(b)) === 3, "b=" + b.documents);

  await deploy(b);
  await b.waitForFunction(async () => (await navigator.serviceWorker.getRegistration()).waiting, null, { timeout: 15000 }).catch(() => {});
  await a.close();
  await b.close();
  await sleep(1500);
  const c = await open("/");
  await controlled(c);
  await sleep(1500);
  check("closed and opened again: the new version is there without a tap", (await which(c)) === 4 && c.documents === 1, "documents=" + c.documents + " version=" + (await which(c)));
  await context.close();
  proxy.close();
}

/* ---- without a connection ---- */

const arrives = (self, path) => self.page.waitForURL((u) => u.pathname === path, { timeout: 12000 }).then(() => true, () => false);

// A phone with its own server. cut drops every Supabase and /api request, since
// a mocked route would still answer. Playwright's setOffline is not used: a page
// opened after it still reports navigator.onLine as true, so that is set here.
async function phone(browser, port, size = {}) {
  const proxy = await serve(port);
  const { mock, session, STORAGE_KEY, SUPA } = fixtures(proxy.base);
  const context = await browser.newContext({ ...PHONE, ...size });
  // ahead: whether Month can read the other pages ahead of their first visit
  const net = { cut: false, rejected: false, posts: 0, ahead: true };
  await mock(context);
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => !localStorage.getItem("test-offline") }));
  await context.route(proxy.base + "/api/transactions", (r) => { net.posts++; return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: {} }) }); });
  await context.route(SUPA + "/auth/v1/token**", (r) => (net.rejected ? r.fulfill({ status: 400, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" }) }) : r.fallback()));
  await context.route((url) => url.hostname.endsWith("supabase.co") || url.pathname.startsWith("/api/"), (r) => (net.cut ? r.abort("internetdisconnected") : r.fallback()));
  const ofOtherPages = (url) => url.pathname.endsWith("/investment_snapshots") || url.searchParams.get("select")?.includes("monthly_limit") || /^\/api\/(reports|insights|ai-summary)/.test(url.pathname);
  await context.route(ofOtherPages, (r) => (net.ahead ? r.fallback() : r.abort("internetdisconnected")));

  const self = { proxy, net, context, page: null };
  // Every open is a new tab, as after closing the app
  self.open = async (path) => {
    if (self.page) await self.page.close();
    self.page = watch(await context.newPage());
    const started = Date.now();
    const answer = await self.page.goto(proxy.base + path, { waitUntil: "load", timeout: 20000 }).catch((e) => e.message.split("\n")[0]);
    self.took = Date.now() - started;
    self.answer = typeof answer === "string" ? answer : answer.status() + (answer.fromServiceWorker() ? " worker" : " server");
    return self.page;
  };
  self.offline = async (on) => {
    net.cut = on;
    proxy.down = on;
    await self.page.evaluate((off) => { if (off) localStorage.setItem("test-offline", "1"); else localStorage.removeItem("test-offline"); window.dispatchEvent(new Event(off ? "offline" : "online")); }, on);
  };
  self.field = () => self.page.locator("#email").waitFor({ timeout: 5000 }).then(() => true, () => false);
  self.header = (says, timeout = 5000) => self.page.waitForFunction((yes) => (document.querySelector("header")?.innerText ?? "").includes("Offline") === yes, says, { timeout }).then(() => true, () => false);
  self.figure = (timeout = 12000) => self.page.waitForFunction(() => { const f = document.querySelector(".figure"); const m = f && /Rp ([\d.]+)/.exec(f.innerText); return m && m[1] !== "0" && m[1]; }, null, { timeout }).then((h) => h.jsonValue(), () => null);
  self.shows = (text, timeout = 6000) => self.page.getByText(text, { exact: false }).first().waitFor({ timeout }).then(() => true, () => false);
  self.path = () => self.page.url().replace(proxy.base, "");
  self.signedIn = () => self.page.evaluate((k) => !!localStorage.getItem(k), STORAGE_KEY);
  // Months and other data of the account kept on this device
  self.kept = () => self.page.evaluate(() => new Promise((r) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const g = q.result.transaction("keyval").objectStore("keyval").getAllKeys(); g.onsuccess = () => r(g.result.filter((k) => /^(month:|page:|targets:)/.test(String(k))).length); }; }));
  // After signing out: on Sign in, with nothing left, and still so when opened again
  self.isOut = async (label, extra = "") => {
    const login = await arrives(self, "/auth/login");
    await self.field();
    await sleep(500);
    const left = { session: await self.signedIn(), months: await self.kept() };
    await self.open("/");
    const landing = await self.shows("Create account", 8000);
    check(label, login && landing && !left.session && left.months === 0 && !(await self.signedIn()), JSON.stringify(left) + (extra && " " + extra));
  };
  self.expire = () => self.page.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k)); v.expires_at = Math.floor(Date.now() / 1000) - 60; localStorage.setItem(k, JSON.stringify(v)); }, STORAGE_KEY);
  // Signs in, opens Month once with a connection and returns its figure
  self.signIn = async () => {
    await self.open("/auth/login");
    await self.page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
    await self.open("/");
    await controlled(self.page);
    const figure = await self.figure();
    await sleep(1500);
    return figure;
  };
  self.close = async () => { await context.close(); proxy.close(); };
  return self;
}

async function signedOut(browser) {
  const p = await phone(browser, 4175);
  await p.open("/");
  await controlled(p.page);
  await p.offline(true);
  await p.open("/");
  const landing = await p.shows("Create account");
  check("offline, signed out: the landing page opens", landing && p.answer === "200 worker", p.answer);
  await p.open("/auth/login");
  check("offline, signed out: Sign in opens", (await p.field()) && p.answer === "200 worker", p.answer);
  // A page that is added later has to be stored too
  const pages = readdirSync(ROUTES, { recursive: true }).filter((file) => file.endsWith("+page.svelte")).map((file) => "/" + file.replace(/\/?\+page\.svelte$/, ""));
  const missing = [];
  for (const path of pages) {
    await p.open(path);
    if (p.answer !== "200 worker") missing.push(path + " " + p.answer);
  }
  check("offline: every page in src/routes opens", pages.length >= 8 && missing.length === 0, pages.length + " pages " + missing.join(", "));
  await p.open("/auth/logn");
  check("offline, signed out: an address that does not exist gets the error page", p.answer === "404 worker" && (await p.shows("Sign in is the closest.")), p.answer);
  await p.close();
}

// Addresses that are not a page of the app, signed in
async function otherAddresses(browser) {
  const p = await phone(browser, 4184);
  const figure = await p.signIn();
  await p.offline(true);
  await p.open("/budgtes");
  const closest = await p.shows("Budgets is the closest.");
  await p.page.locator(".way-out").click().catch(() => {});
  check("offline: a mistyped address offers the closest page, and a tap opens it", closest && (await p.shows("in all budgets")) && p.path() === "/budgets", p.answer + " " + p.path());
  const deep = [];
  for (const parts of [2, 3, 4, 9, 30]) {
    await p.open("/old".repeat(parts - 1) + "/budgtes");
    if (p.answer !== "404 worker" || !(await p.shows("Budgets is the closest."))) deep.push(parts + ": " + p.answer);
  }
  check("offline: also with 2, 3, 4, 9 and 30 parts", deep.length === 0, deep.join(", "));
  await p.open("/transactions");
  check("offline: /transactions opens Month", (await p.figure(4000)) === figure && p.path() === "/", p.answer + " " + p.path());
  await p.open("/budgets/");
  check("offline: a slash at the end does no harm", (await p.shows("in all budgets")) && p.path() === "/budgets", p.answer + " " + p.path());
  await p.close();
}

async function offline(browser) {
  const p = await phone(browser, 4176);
  // The signal went before Month had read the other pages
  p.net.ahead = false;
  const figure = await p.signIn();
  await p.expire();
  await p.offline(true);
  p.net.ahead = true;

  await p.open("/");
  const stored = await p.figure(4000);
  check("offline, session expired: Month opens with the stored month", !!figure && stored === figure, p.answer + " " + stored + " of " + figure);
  check("offline: the header says so", await p.header(true));
  await sleep(1500);
  check("offline: still signed in after supabase-js reported no session", (await p.figure(1000)) === figure && (await p.signedIn()));

  await p.open("/reports");
  check("offline: Reports shows the month that Month kept on this device", (await p.shows("Everything")) && (await p.page.getByText("Couldn't load").count()) === 0 && p.path() === "/reports", p.path());
  await p.page.locator("#month-pick").fill("2020-01");
  check("offline: Reports says that a month it does not have could not be loaded", await p.shows("Couldn't load January 2020"));
  await p.open("/settings");
  check("offline: Settings says so and shows no empty fields", (await p.shows("Couldn't load your income and target")) && (await p.shows("Couldn't load your investments")) && (await p.page.locator("#monthly-income").count()) === 0 && (await p.page.getByText("Nothing written down yet").count()) === 0, p.path());

  await p.open("/");
  await p.figure(4000);
  await p.page.locator('a[aria-label="Add transaction"]').first().click();
  await p.page.locator("#txn-amount").fill("12345");
  await p.page.locator("#txn-description").fill("Tanpa sinyal");
  await p.page.locator("form:has(#txn-amount) button[type=submit]").click();
  check("offline: a transaction is saved on this device", await p.shows("Saved on this device"));

  await p.open("/budgets");
  check("offline: Budgets says so instead of No category has a limit", (await p.shows("Couldn't load your budgets")) && (await p.page.getByText("No category has a limit yet").count()) === 0, p.path());
  await p.offline(false);
  const back = Date.now();
  // supabase-js may be waiting up to 13 seconds for its next try
  const budgets = await p.page.locator("button.budget", { hasText: "FOOD & DRINK" }).first().waitFor({ timeout: 45000 }).then(() => true, () => false);
  check("back online: Budgets loads by itself", budgets && (await p.page.getByText("Couldn't load your budgets").count()) === 0 && p.page.documents === 1, "after " + (Date.now() - back) + " ms");
  while (!p.net.posts && Date.now() - back < 45000) await sleep(200);
  await sleep(1000);
  check("back online: the saved transaction is sent once", p.net.posts === 1, "posts=" + p.net.posts + " after " + (Date.now() - back) + " ms");
  check("back online: the header no longer says Offline", await p.header(false));
  await p.close();
}

// Budgets, Reports and Settings: first only read ahead by Month, then opened once with a connection
async function pagesKept(browser) {
  const p = await phone(browser, 4183);
  await p.signIn();
  const whole = async (when, path, ...texts) => {
    await p.open(path);
    const shown = [];
    for (const text of texts) shown.push(await p.shows(text));
    check("offline, " + when + ": " + path + " shows what this device kept", shown.every(Boolean) && (await p.page.getByText("Couldn't load").count()) === 0, JSON.stringify(shown));
  };
  const all = async (when) => {
    await p.offline(true);
    await whole(when, "/budgets", "in all budgets", "No limit yet");
    await whole(when, "/reports", "Everything", "Saved this month", "Transport is steady", "Pengeluaran bulan ini");
    await whole(when, "/settings", "To spend each month", "3 September 2026");
  };
  await all("only Month opened");
  await p.offline(false);
  for (const path of ["/budgets", "/reports", "/settings"]) {
    await p.open(path);
    await p.page.waitForLoadState("networkidle");
    await sleep(500);
  }
  await all("opened before");
  check("offline, opened before: Settings has the income in its field", (await p.page.locator("#monthly-income").inputValue()) === "15.750.000");

  // The answer of the server arrives after signing out
  await p.offline(false);
  let answered = 0;
  await p.context.route((url) => url.pathname === "/rest/v1/budgets", async (r) => { await sleep(3000); await r.fallback().catch(() => {}); answered++; });
  await p.open("/budgets");
  await p.shows("in all budgets");
  await p.page.locator('a[aria-label="Settings"]').first().click();
  const before = await p.kept();
  await p.page.getByRole("button", { name: "Log out", exact: true }).click();
  await arrives(p, "/auth/login");
  await sleep(4000);
  const after = await p.kept();
  check("an answer that arrives after Log out is not kept", before > 0 && answered > 0 && after === 0, "kept " + before + " > " + after + ", answers " + answered);
  await p.isOut("Log out removes what the pages kept");
  await p.close();
}

// The phone has a signal, but nothing answers
async function silent(browser) {
  const p = await phone(browser, 4177);
  const figure = await p.signIn();
  await p.expire();
  p.net.cut = true;
  p.proxy.down = true;
  const started = Date.now();
  await p.open("/");
  const stored = await p.figure();
  const took = Date.now() - started;
  check("no answer, session expired: Month opens after one wait of 5 seconds", !!figure && stored === figure && took < 8000, stored + " of " + figure + " after " + took + " ms");
  await p.page.locator('nav a[href="/budgets"]').first().click();
  await sleep(1500);
  check("no answer: Budgets does not go to Sign in", p.path() === "/budgets", p.path());
  await p.close();
}

async function slowServer(browser) {
  const p = await phone(browser, 4178);
  const figure = await p.signIn();
  p.proxy.slow = 6000;
  await p.open("/");
  check("server slower than 3 seconds: the stored page opens", p.answer === "200 worker" && p.took >= 2900 && p.took < 5000 && (await p.figure()) === figure, p.answer + " after " + p.took + " ms");
  await p.open("/budgtes");
  check("an address that is not stored waits for the server", p.answer.startsWith("404") && p.took >= 5900, p.answer + " after " + p.took + " ms");
  await p.close();
}

async function rejected(browser) {
  const p = await phone(browser, 4179);
  await p.signIn();
  await p.expire();
  p.net.rejected = true;
  await p.open("/");
  const landing = await p.shows("Create account");
  check("session rejected by the server: signed out", landing && !(await p.signedIn()));
  await p.close();
}

async function logOutOffline(browser) {
  const p = await phone(browser, 4180);
  await p.signIn();
  const before = await p.kept();
  await p.expire();
  await p.offline(true);
  await p.open("/settings");
  await p.page.getByRole("button", { name: "Log out", exact: true }).click();
  await p.isOut("offline, session expired: Log out removes the session and the months", "months before=" + before);
  await p.close();
}

// On a wide screen. The answer that comes back later must not bring the session back.
async function logOutSilent(browser) {
  const p = await phone(browser, 4181, { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });
  await p.signIn();
  await p.page.locator('nav a[href="/settings"]').click();
  await p.page.getByRole("button", { name: "Log out", exact: true }).waitFor();
  await p.expire();
  p.net.cut = true;
  const started = Date.now();
  await p.page.getByRole("button", { name: "Log out", exact: true }).click();
  const login = await arrives(p, "/auth/login");
  const took = Date.now() - started;
  p.net.cut = false;
  await sleep(4000);
  check("no answer from the server: Log out within 8 seconds", login && took < 8000, "after " + took + " ms");
  await p.isOut("no answer from the server: the session does not come back");
  await p.close();
}

async function idleOffline(browser) {
  const p = await phone(browser, 4182);
  await p.signIn();
  await p.page.clock.install();
  await p.page.reload({ waitUntil: "load" });
  await p.figure();
  await p.offline(true);
  await p.page.clock.fastForward(31 * 60 * 1000);
  await p.isOut("offline: 30 minutes without a touch removes the session and the months");
  await p.close();
}

async function main() {
  // Nothing may reach the real Supabase, also when a mock is missing
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE || undefined, args: ["--host-resolver-rules=MAP *.supabase.co ~NOTFOUND"] });
  const cases = { updates, signedOut, otherAddresses, offline, pagesKept, silent, slowServer, rejected, logOutOffline, logOutSilent, idleOffline };
  await Promise.all(Object.entries(cases).map(([name, run]) => run(browser).catch((e) => check(name + " stopped", false, e.message.split("\n")[0]))));
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log("ALL OK: " + (results.length > 0 && results.every(Boolean) && errors.length === 0));
  // A case that stopped early leaves its server open
  process.exit(0);
}

main().catch((e) => { console.log("CRASH", e.message); process.exit(1); });
