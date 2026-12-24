// Add form and queue on a flaky connection: network failures, timeouts, gateway
// errors and an unrefreshable session are queued; server rejections roll the row back;
// the timer retries only items that can be retried; queued rows survive a list reload
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src + `
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const results = [];
  const allErrors = [];
  const check = (name, ok, extra = "") => { results.push(!!ok); console.log((ok ? "PASS " : "FAIL ") + name + (extra ? " " + extra : "")); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Records every toast message as it is added, since toasts leave the DOM after a few seconds
  const toastRecorder = function () {
    window.__toastLog = [];
    const seen = new WeakSet();
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        const ps = n.matches("p") ? [n] : Array.from(n.querySelectorAll("p"));
        for (const p of ps) {
          if (!p.closest("[role=status]") || seen.has(p)) continue;
          seen.add(p);
          window.__toastLog.push({ text: p.textContent.trim(), t: Date.now() });
        }
      }
    }).observe(document, { childList: true, subtree: true });
  };

  async function newCase() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await mock(context);
    await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
    await context.addInitScript(toastRecorder);

    // mode: ok | abort | hang | 400 | 500 | 503. extra holds rows the API accepted, so the list shows them after a sync
    const api = { mode: "ok", authMode: "ok", reqs: [], hangs: 0, release: null, extra: [] };
    await context.route(BASE + "/api/transactions", async (route) => {
      const req = route.request();
      api.reqs.push({ method: req.method(), key: req.headers()["idempotency-key"] || null, body: req.postData() });
      if (api.mode === "abort") return route.abort("failed");
      if (api.mode === "hang") {
        api.hangs++;
        await new Promise((r) => { api.release = r; });
        // The client gave up at 15s, so this answer goes nowhere
        return route.abort("failed").catch(() => undefined);
      }
      if (api.mode === "400") return json(route, { error: "test" }, 400);
      if (api.mode === "500") return json(route, { error: "test" }, 500);
      if (api.mode === "503") return json(route, { error: "test" }, 503);
      if (req.method() === "POST") {
        const body = JSON.parse(req.postData() || "{}");
        api.extra.push(Object.assign({}, body, { id: "srv-" + api.extra.length, categories: null }));
      }
      return json(route, { success: true, data: {} }, 200);
    });

    // Registered after mock(), so these take precedence over it
    await context.route(SUPA + "/rest/v1/transactions**", async (route) => {
      const req = route.request();
      if (req.method() !== "GET" || api.extra.length === 0) return route.fallback();
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range", "content-range": "0-" + (api.extra.length + transactions.length - 1) + "/" + (api.extra.length + transactions.length) }, body: JSON.stringify(api.extra.concat(transactions)) });
    });
    // mode for the token endpoint: ok (valid session) or abort (network failure)
    await context.route(SUPA + "/auth/v1/token**", async (route) => {
      if (api.authMode === "abort") return route.abort("failed");
      return json(route, session);
    });

    const page = await context.newPage();
    // Fake clock with time still running, so the 15s form and send timeouts and the
    // retry backoff can be skipped with fastForward
    await page.clock.install();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    allErrors.push(errors);
    return { context, page, api };
  }

  const headerText = async (page) => (await page.locator("header").first().innerText()).replace(/\\s+/g, " ").trim();
  const shown = (page, text, timeout = 8000) => page.waitForFunction((t) => (window.__toastLog || []).some((x) => x.text.indexOf(t) !== -1), text, { timeout, polling: 100 }).then(() => true, () => false);
  const toastCount = (page, text) => page.evaluate((t) => (window.__toastLog || []).filter((x) => x.text.indexOf(t) !== -1).length, text);
  const queueItems = (page) => page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open("keyval-store");
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("keyval")) { db.close(); resolve([]); return; }
      const out = [];
      const c = db.transaction("keyval").objectStore("keyval").openCursor();
      c.onerror = () => reject(c.error);
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) { db.close(); resolve(out); return; }
        if (String(cur.key).startsWith("pending_")) out.push({ key: cur.value.idempotencyKey, action: cur.value.action, retryCount: cur.value.retryCount || 0, lastFailure: cur.value.lastFailure ?? null, description: cur.value.data.description });
        cur.continue();
      };
    };
  }));
  const postsOf = (api, from = 0) => api.reqs.slice(from).filter((r) => r.method === "POST");
  const openAdd = async (page) => {
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    await sleep(800);
    await page.locator('a[aria-label="Add transaction"]').first().click();
    await page.locator("#txn-amount").waitFor({ state: "visible", timeout: 15000 });
    // The list loads once more about 300ms after mount; let that finish before a row is added
    await sleep(1000);
  };
  const submit = async (page, description) => {
    await page.locator("#txn-amount").fill("12345");
    await page.locator("#txn-description").fill(description);
    await page.locator("form:has(#txn-amount) button[type=submit]").click();
  };
  const rowCount = (page, description) => page.getByText(description, { exact: true }).count();
  const goOffline = async (context) => { await context.setOffline(true); await sleep(800); };
  const expireSession = (page) => page.evaluate(() => {
    const k = "sb-vtrbewfceeihzhmuwxeh-auth-token";
    const v = JSON.parse(localStorage.getItem(k));
    v.expires_at = Math.floor(Date.now() / 1000) - 60;
    localStorage.setItem(k, JSON.stringify(v));
  });

  // a. Online, the request fails at the network level
  {
    const { context, page, api } = await newCase();
    api.mode = "abort";
    await openAdd(page);
    await submit(page, "Flaky item A");
    const saved = await shown(page, "Saved on this device");
    await sleep(500);
    const q = await queueItems(page);
    const errs = await toastCount(page, "Failed to save");
    const h = await headerText(page);
    const rows = await rowCount(page, "Flaky item A");
    const aborted = postsOf(api)[0];
    check("a toast Saved on this device", saved);
    check("a no error toast", errs === 0, "errorToasts=" + errs);
    check("a one item queued with lastFailure network", q.length === 1 && q[0].lastFailure === "network", JSON.stringify(q.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))));
    check("a optimistic row still listed", rows === 1, "rows=" + rows);
    check("a header label 1 not synced", h.includes("1 not synced"), JSON.stringify(h));

    // b. The API recovers; the 15s retry sends the same item with the same key
    api.mode = "ok";
    const before = api.reqs.length;
    await page.clock.fastForward(16000);
    const synced = await shown(page, "1 transaction synced", 6000);
    await sleep(500);
    const sent = postsOf(api, before);
    const q2 = await queueItems(page);
    const h2 = await headerText(page);
    check("b retry POST carries the same Idempotency-Key as the aborted attempt", sent.length === 1 && !!aborted && sent[0].key === aborted.key, "posts=" + sent.length + " keys=" + JSON.stringify([aborted && aborted.key, sent[0] && sent[0].key]));
    check("b toast 1 transaction synced and queue empty", synced && q2.length === 0, "queueLeft=" + q2.length);
    check("b header label gone", !h2.includes("not synced"), JSON.stringify(h2));
    await context.close();
  }

  // c. The request hangs past the 15s form timeout
  {
    const { context, page, api } = await newCase();
    api.mode = "hang";
    await openAdd(page);
    await submit(page, "Flaky item C");
    for (let i = 0; i < 50 && api.hangs < 1; i++) await sleep(100);
    await page.clock.fastForward(15500);
    const saved = await shown(page, "Saved on this device");
    await sleep(500);
    const q = await queueItems(page);
    const errs = await toastCount(page, "Failed to save");
    const rows = await rowCount(page, "Flaky item C");
    const h = await headerText(page);
    check("c hung request: toast Saved on this device", saved, "hangs=" + api.hangs);
    check("c no error toast", errs === 0, "errorToasts=" + errs);
    check("c one item queued with lastFailure network", q.length === 1 && q[0].lastFailure === "network", JSON.stringify(q.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))));
    check("c optimistic row still listed", rows === 1, "rows=" + rows);
    check("c header label 1 not synced", h.includes("1 not synced"), JSON.stringify(h));
    if (api.release) api.release();
    await context.close();
  }

  // d. The server rejects the request with 400
  {
    const { context, page, api } = await newCase();
    api.mode = "400";
    await openAdd(page);
    await submit(page, "Flaky item D");
    const err = await shown(page, "Failed to save");
    await sleep(500);
    const q = await queueItems(page);
    const rows = await rowCount(page, "Flaky item D");
    const saved = await toastCount(page, "Saved on this device");
    check("d error toast", err);
    check("d nothing queued", q.length === 0, "queued=" + q.length);
    check("d optimistic row removed", rows === 0, "rows=" + rows);
    check("d no saved toast", saved === 0, "savedToasts=" + saved);
    await context.close();
  }

  // e. Gateway error 503: queued as network, and the timer retries it with the same key
  {
    const { context, page, api } = await newCase();
    api.mode = "503";
    await openAdd(page);
    await submit(page, "Flaky item E");
    const saved = await shown(page, "Saved on this device");
    await sleep(500);
    const q = await queueItems(page);
    const errs = await toastCount(page, "Failed to save");
    const rows = await rowCount(page, "Flaky item E");
    const h = await headerText(page);
    const first = postsOf(api)[0];
    check("e 503: toast Saved on this device", saved);
    check("e 503: no error toast", errs === 0, "errorToasts=" + errs);
    check("e 503: one item queued with lastFailure network, optimistic row listed", q.length === 1 && q[0].lastFailure === "network" && rows === 1, "queued=" + JSON.stringify(q.map((x) => x.lastFailure)) + " rows=" + rows);
    check("e 503: header label 1 not synced", h.includes("1 not synced"), JSON.stringify(h));
    api.mode = "ok";
    const before = api.reqs.length;
    await page.clock.fastForward(16000);
    const synced = await shown(page, "1 transaction synced", 6000);
    await sleep(500);
    const sent = postsOf(api, before);
    check("e 503: timer retry uses the same key and syncs", synced && sent.length === 1 && !!first && sent[0].key === first.key, "posts=" + sent.length);
    await context.close();
  }

  // f. A server failure (500) is not retried by the timer
  {
    const { context, page, api } = await newCase();
    await openAdd(page);
    await goOffline(context);
    await submit(page, "Flaky item F");
    const savedOffline = await shown(page, "Saved on this device");
    api.mode = "500";
    await context.setOffline(false);
    const errShown = await shown(page, "could not sync", 10000);
    await sleep(500);
    const postsAfterFail = postsOf(api).length;
    const q = await queueItems(page);
    check("f offline add saved on device", savedOffline);
    check("f 500 on reconnect shows the error toast", errShown);
    check("f item kept with lastFailure server and retryCount 1", q.length === 1 && q[0].lastFailure === "server" && q[0].retryCount === 1, JSON.stringify(q.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))));
    for (let i = 0; i < 10; i++) { await page.clock.fastForward(30000); await sleep(300); }
    await sleep(500);
    const postsAfter5m = postsOf(api).length;
    const errCount = await toastCount(page, "could not sync");
    check("f no POST during the 5 minutes", postsAfter5m === postsAfterFail, "posts before=" + postsAfterFail + " after=" + postsAfter5m);
    check("f only one error toast", errCount === 1, "errorToasts=" + errCount);
    await context.close();
  }

  // g. Expired session and the token endpoint unreachable: queued, then synced after the refresh works
  {
    const { context, page, api } = await newCase();
    await openAdd(page);
    await expireSession(page);
    api.authMode = "abort";
    api.mode = "ok";
    await submit(page, "Flaky item G");
    // The app stops waiting for the session after 5s
    const saved = await shown(page, "Saved on this device", 8000);
    await sleep(500);
    const q = await queueItems(page);
    const errs = await toastCount(page, "Failed to save");
    const rows = await rowCount(page, "Flaky item G");
    check("g expired session, token endpoint unreachable: Saved on this device", saved);
    check("g no error toast", errs === 0, "errorToasts=" + errs);
    check("g one item queued with lastFailure network, row listed", q.length === 1 && q[0].lastFailure === "network" && rows === 1, JSON.stringify(q.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))) + " rows=" + rows);
    api.authMode = "ok";
    const before = api.reqs.length;
    await page.clock.fastForward(16000);
    const synced = await shown(page, "1 transaction synced", 10000);
    await sleep(500);
    const sent = postsOf(api, before);
    check("g refresh works: timer retry POST uses the queued Idempotency-Key", synced && sent.length === 1 && q.length === 1 && sent[0].key === q[0].key, "posts=" + sent.length);
    await context.close();
  }

  // g2. The same on a page that has been open for a while, where the realtime heartbeat asks for the
  // session too: a save, a timer retry and a delete each stop waiting after 5s
  {
    const { context, page, api } = await newCase();
    await openAdd(page);
    await page.clock.fastForward(20000);
    await sleep(500);
    await expireSession(page);
    api.authMode = "abort";
    await submit(page, "Flaky item G2");
    const saved = await shown(page, "Saved on this device", 8000);
    await sleep(500);
    const q = await queueItems(page);
    check("g2 page open for a while: saved on this device within 8s", saved && q.length === 1 && q[0].lastFailure === "network", JSON.stringify(q.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))));
    await page.clock.fastForward(16000);
    await sleep(7000);
    const q2 = await queueItems(page);
    check("g2 timer retry while unreachable: item kept and counted as tried", q2.length === 1 && q2[0].lastFailure === "network" && q2[0].retryCount >= 1, JSON.stringify(q2.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))));
    await page.getByRole("button", { name: /^Sepatu/ }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await sleep(450); // sooner is the second half of a double click
    await page.getByRole("button", { name: "Delete Sepatu" }).click();
    const failed = await shown(page, "Failed to delete transaction", 8000);
    await sleep(500);
    check("g2 delete while unreachable: error toast and the row is back", failed && (await rowCount(page, "Sepatu")) === 1);
    await context.close();
  }

  // h. A 503 on the timer retry keeps lastFailure network and schedules the next step (30s)
  {
    const { context, page, api } = await newCase();
    api.mode = "abort";
    await openAdd(page);
    await submit(page, "Flaky item H");
    await shown(page, "Saved on this device");
    await sleep(500);
    const first = postsOf(api)[0];
    api.mode = "503";
    const before = api.reqs.length;
    await page.clock.fastForward(16000);
    await sleep(800);
    const q1 = await queueItems(page);
    check("h 503 on the timer retry keeps lastFailure network, retryCount 1", q1.length === 1 && q1[0].lastFailure === "network" && q1[0].retryCount === 1, JSON.stringify(q1.map((x) => ({ lastFailure: x.lastFailure, retryCount: x.retryCount }))));
    const afterFirst = postsOf(api, before).length;
    const total15 = postsOf(api).length;
    await page.clock.fastForward(31000);
    await sleep(800);
    const more = postsOf(api).length - total15;
    check("h another retry POST after the 30s step, same key", afterFirst === 1 && more === 1 && postsOf(api).every((r) => r.key === first.key), "posts in first 15s retry=" + afterFirst + " in next 30s step=" + more);
    check("h no error toast", (await toastCount(page, "could not sync")) === 0);
    await context.close();
  }

  // i. A send that stalls is cut off after 15s, and the next retry still happens
  {
    const { context, page, api } = await newCase();
    api.mode = "abort";
    await openAdd(page);
    await submit(page, "Flaky item I");
    await shown(page, "Saved on this device");
    await sleep(500);
    api.mode = "hang";
    await page.clock.fastForward(16000);
    for (let i = 0; i < 50 && api.hangs < 1; i++) await sleep(100);
    const hung = api.hangs;
    await page.clock.fastForward(15500);
    await sleep(800);
    const q1 = await queueItems(page);
    check("i stalled retry cut off after 15s: lastFailure network", hung === 1 && q1.length === 1 && q1[0].lastFailure === "network", "hangs=" + hung + " lastFailure=" + JSON.stringify(q1.map((x) => x.lastFailure)));
    api.mode = "ok";
    const before = api.reqs.length;
    await page.clock.fastForward(31000);
    const synced = await shown(page, "1 transaction synced", 6000);
    await sleep(500);
    check("i autoSync is free again: a later retry POST happens and syncs", synced && postsOf(api, before).length === 1, "posts=" + postsOf(api, before).length);
    if (api.release) api.release();
    await context.close();
  }

  // j. Returning to the app does not resend a server-rejected item
  {
    const { context, page, api } = await newCase();
    await openAdd(page);
    await goOffline(context);
    await submit(page, "Flaky item J");
    await shown(page, "Saved on this device");
    api.mode = "500";
    await context.setOffline(false);
    await shown(page, "could not sync", 10000);
    await sleep(500);
    const postsBefore = postsOf(api).length;
    const errBefore = await toastCount(page, "could not sync");
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await sleep(800);
    }
    const postsAfter = postsOf(api).length;
    const errAfter = await toastCount(page, "could not sync");
    check("j three visibility changes: no POST", postsAfter === postsBefore, "posts before=" + postsBefore + " after=" + postsAfter);
    check("j three visibility changes: no new error toast", errAfter === errBefore, "errors before=" + errBefore + " after=" + errAfter);
    await context.close();
  }

  // k. A queued add stays in the list after a client-side navigation while offline, and turns into one server row after a sync
  {
    const { context, page, api } = await newCase();
    api.mode = "ok";
    // The dev server cannot send route chunks offline, so Budgets is opened once online
    await page.goto(BASE + "/budgets", { waitUntil: "networkidle" });
    await page.locator('a[aria-label="Add transaction"]').first().click();
    await page.locator("#txn-amount").waitFor({ state: "visible", timeout: 15000 });
    await sleep(1000);
    await goOffline(context);
    await submit(page, "Flaky item K");
    await shown(page, "Saved on this device");
    await page.locator("nav a", { hasText: "Budgets" }).first().click();
    await page.waitForURL((u) => u.pathname === "/budgets", { timeout: 10000 });
    await sleep(800);
    await page.locator("nav a", { hasText: "Month" }).first().click();
    await page.waitForURL((u) => u.pathname === "/", { timeout: 10000 });
    const rowK = page.locator("li", { hasText: "Flaky item K" });
    await rowK.first().waitFor({ state: "visible", timeout: 10000 }).catch(() => undefined);
    await sleep(800);
    const rowsOffline = await rowCount(page, "Flaky item K");
    const meta = rowsOffline ? await rowK.first().innerText() : "";
    // The row's own button opens its category and actions
    await rowK.getByRole("button").first().click();
    const editN = await rowK.getByRole("button", { name: "Edit", exact: true }).count();
    const deleteN = await rowK.getByRole("button", { name: "Delete", exact: true }).count();
    check("k offline reload: row listed once with Not synced", rowsOffline === 1 && meta.indexOf("Not synced") !== -1, "rows=" + rowsOffline + " text=" + JSON.stringify(meta.slice(0, 120)));
    check("k no edit or delete buttons on the unsynced row", editN === 0 && deleteN === 0, "edit=" + editN + " delete=" + deleteN);
    await context.setOffline(false);
    const synced = await shown(page, "1 transaction synced", 8000);
    await sleep(1500);
    const rowsOnline = await rowCount(page, "Flaky item K");
    const metaOnline = rowsOnline ? await rowK.first().innerText() : "";
    check("k after sync: one row, no Not synced", synced && rowsOnline === 1 && metaOnline.indexOf("Not synced") === -1, "rows=" + rowsOnline + " text=" + JSON.stringify(metaOnline.slice(0, 120)));
    await context.close();
  }

  // l. Settings "Sync now" with the server unreachable shows the retry warning
  {
    const { context, page, api } = await newCase();
    api.mode = "abort";
    await openAdd(page);
    await submit(page, "Flaky item L");
    await shown(page, "Saved on this device");
    await sleep(500);
    await page.locator('a[aria-label="Settings"]').first().click();
    await page.getByRole("heading", { name: "Settings" }).waitFor({ timeout: 10000 });
    // Not there when nothing is queued; the check then fails instead of stopping the run
    await page.getByRole("button", { name: "Sync now" }).click({ timeout: 5000 }).catch(() => undefined);
    const warned = await shown(page, "Server unreachable, retrying", 8000);
    const errs = await toastCount(page, "could not sync");
    check("l Sync now while unreachable: warning toast", warned);
    check("l no error toast", errs === 0, "errorToasts=" + errs);
    await context.close();
  }

  // m. The Supabase read fails while the queue keeps retrying: the rows on screen stay,
  // and a revisit still shows the full list from the stored month
  {
    const { context, page, api } = await newCase();
    let dbMode = "ok";
    await context.route(SUPA + "/rest/v1/transactions**", (route) => {
      if (dbMode === "abort") return route.abort("failed");
      if (dbMode === "hang") return new Promise(() => undefined);
      return route.fallback();
    });
    api.mode = "ok";
    await page.goto(BASE + "/", { waitUntil: "networkidle" });
    await sleep(1500);
    const fixtureRows = await page.locator("section li").count();
    await page.locator('a[aria-label="Add transaction"]').first().click();
    await page.locator("#txn-amount").waitFor({ state: "visible", timeout: 15000 });
    await sleep(1000);
    api.mode = "abort";
    await submit(page, "Flaky item M");
    await shown(page, "Saved on this device");
    await sleep(500);
    const queuedBefore = (await queueItems(page)).length;
    dbMode = "abort";
    const postsBefore = postsOf(api).length;
    await page.clock.fastForward(16000);
    await sleep(2000);
    const postsAfter = postsOf(api).length;
    const afterRows = await page.locator("section li").count();
    const notSynced = await page.locator("li", { hasText: "Not synced" }).count();
    check("m timer retry sent while the transactions read fails", postsAfter > postsBefore, "posts before=" + postsBefore + " after=" + postsAfter);
    check("m fixture rows still listed after the failed read, plus the Not synced row", afterRows === fixtureRows + 1 && notSynced === 1, "fixtureRows=" + fixtureRows + " rowsNow=" + afterRows + " notSynced=" + notSynced + " queued=" + queuedBefore);

    dbMode = "ok";
    await page.locator("nav a", { hasText: "Budgets" }).first().click();
    await page.waitForURL((u) => u.pathname === "/budgets", { timeout: 10000 });
    await sleep(500);
    // Hold the read open so only the stored month can fill the list on this visit
    dbMode = "hang";
    await page.locator("nav a", { hasText: "Month" }).first().click();
    await page.waitForURL((u) => u.pathname === "/", { timeout: 10000 });
    await sleep(1000);
    const revisitRows = await page.locator("section li").count();
    check("m revisit shows the full list from the stored month", revisitRows === fixtureRows + 1, "revisitRows=" + revisitRows + " fixtureRows=" + fixtureRows);
    await context.close();
  }

  const pageErrors = allErrors.flat();
  console.log("pageerrors:", JSON.stringify(pageErrors));
  console.log("ALL OK:", results.every(Boolean) && pageErrors.length === 0);
  await browser.close();
})();`);
