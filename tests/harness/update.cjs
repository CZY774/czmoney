// The service worker on a production build: when may the page reload?
// Usage: npm run build, npx vite preview --port 4173, then node update.cjs
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const http = require("http");

const TARGET = new URL(process.env.BASE_URL || "http://localhost:4173");
const PORT = 4174;
const BASE = "http://localhost:" + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Passes everything on to the preview server. A "deploy" changes the worker
// file, which is how a browser notices a new version. The added lines let the
// test ask a worker which version it is.
let deployed = 1;
const server = http.createServer((req, res) => {
  if (req.url === "/_app/immutable/newer-version.js") return void setTimeout(() => { res.writeHead(200, { "content-type": "text/javascript" }); res.end("export default 1;"); }, 4000);
  const worker = req.url === "/service-worker.js";
  const up = http.request({ host: TARGET.hostname, port: TARGET.port, path: req.url, method: req.method, headers: { ...req.headers, host: TARGET.host, "accept-encoding": "identity" } }, (answer) => {
    if (!worker) { res.writeHead(answer.statusCode, answer.headers); return void answer.pipe(res); }
    let body = "";
    answer.setEncoding("utf8");
    answer.on("data", (part) => (body += part));
    answer.on("end", () => {
      res.writeHead(answer.statusCode, { "content-type": "text/javascript", "cache-control": "no-cache" });
      res.end(body + "\n;self.addEventListener('message', (e) => { if (e.data === 'which') e.ports[0].postMessage(" + deployed + "); });");
    });
  });
  up.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(up);
});

async function main() {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE || undefined });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const results = [];
  const errors = [];
  const check = (label, ok, extra = "") => { results.push(!!ok); console.log((ok ? "PASS " : "FAIL ") + label + (extra !== "" ? " " + extra : "")); };

  async function open(path) {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.documents = 0;
    page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) page.documents++; });
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    await page.goto(BASE + path, { waitUntil: "load" });
    return page;
  }
  const controlled = (page) => page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
  const which = (page) => page.evaluate(() => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = (e) => r(e.data); navigator.serviceWorker.controller.postMessage("which", [c.port2]); }));
  const deploy = async (page) => { deployed++; await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); }); };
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

  await browser.close();
  server.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log("ALL OK: " + (results.length > 0 && results.every(Boolean) && errors.length === 0));
}

main().catch((e) => { console.log("CRASH", e.message); process.exit(1); });
