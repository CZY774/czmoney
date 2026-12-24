// Toast checks: placement above the bottom nav and bottom right on desktop, timing, one toast at a time,
// tap and action, the Z line, reduced motion, the row flash after an add, and screenshots.
// Usage: node toast.cjs <outDir>   (the dev server must be running on :5173)
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];

async function main() {
  const outDir = process.argv[2] || "out/toast";
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE });
  const results = [];
  const check = (name, ok, extra = "") => {
    results.push(!!ok);
    console.log((ok ? "PASS " : "FAIL ") + name + (extra ? " " + extra : ""));
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function newCtx({ width, height, mobile = true, reduced = false, signedOut = false }) {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
      deviceScaleFactor: 1,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    await mock(context);
    // Registered after mock(), so it answers first: a POST gets a saved row back, and later reads have it
    const saved = [];
    await context.route(SUPA + "/rest/v1/transactions**", (route) => (route.request().method() === "GET" ? json(route, [...saved, ...transactions]) : route.fallback()));
    await context.route(BASE + "/api/transactions", async (route) => {
      if (route.request().method() === "POST") {
        const b = JSON.parse(route.request().postData() || "{}");
        const row = { id: "srv-" + Date.now(), user_id: UID, txn_date: b.txn_date, type: b.type, amount: b.amount, description: b.description, category_id: b.category_id || null, created_at: new Date().toISOString() };
        saved.push(row);
        return json(route, { success: true, data: row }, 201);
      }
      return json(route, { success: true, data: {} }, 200);
    });
    if (!signedOut) await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    return { context, page, errors };
  }

  // Triggers a toast through the app's own store module (the instance the layout renders)
  const show = (page, o) => page.evaluate((o) => import("/src/lib/stores/toast.ts").then((m) => {
    window.__t0 = performance.now();
    window.__cb = 0;
    const action = o.action ? { label: o.action, callback: () => { window.__cb += 1; } } : undefined;
    m.toast[o.type](o.message, o.title, action);
  }), o);
  const clearToasts = (page) => page.evaluate(() => import("/src/lib/stores/toast.ts").then((m) => m.toastStore.clear()));

  // Samples the toast every 20ms from the moment show() ran
  const startSampler = (page) => page.evaluate(() => {
    window.__samples = [];
    const iv = setInterval(() => {
      const el = document.querySelector(".toast");
      const line = el && el.querySelector(".pen-line");
      const timer = el && el.querySelector(".timer");
      const tr = timer ? getComputedStyle(timer).transform : "none";
      window.__samples.push({
        dt: Math.round(performance.now() - window.__t0),
        n: document.querySelectorAll(".toast").length,
        text: el ? el.querySelector(".text").textContent.replace(/\s+/g, " ").trim() : "",
        dash: line ? parseFloat(getComputedStyle(line).strokeDashoffset) : null,
        len: line ? line.getTotalLength() : null,
        penOp: line ? parseFloat(getComputedStyle(line).opacity) : null,
        scale: timer ? (tr === "none" ? 1 : new DOMMatrix(tr).a) : null,
      });
    }, 20);
    window.__stopSampler = () => clearInterval(iv);
  });
  const stopSampler = (page) => page.evaluate(() => { window.__stopSampler(); return window.__samples; });
  const at = (samples, dt) => samples.find((s) => s.dt >= dt) || samples[samples.length - 1];

  // ---- 390 wide: placement, overflow, timing, one toast at a time, tap, the line
  const m = await newCtx({ width: 390, height: 844 });
  const page = m.page;
  await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
  await sleep(800);

  // a. placement
  await show(page, { type: "success", message: "1 transaction synced" });
  await sleep(600);
  const geo = await page.evaluate(() => {
    const t = document.querySelector(".toast").getBoundingClientRect();
    const nav = document.querySelector('nav[aria-label="Primary"]').getBoundingClientRect();
    const de = document.documentElement;
    return { bottom: t.bottom, navTop: nav.top, left: t.left, right: innerWidth - t.right, height: t.height, sw: de.scrollWidth, cw: de.clientWidth };
  });
  const gap = geo.navTop - geo.bottom;
  check("a 390: bottom edge 8px (+-1) above the nav top", Math.abs(gap - 8) <= 1, "gap=" + gap.toFixed(2) + " navTop=" + geo.navTop.toFixed(2));
  check("a 390: left and right gaps equal", Math.abs(geo.left - geo.right) <= 1, "left=" + geo.left.toFixed(2) + " right=" + geo.right.toFixed(2));
  check("a 390: success height <= 40", geo.height <= 40, "height=" + geo.height.toFixed(2));
  check("a 390: no horizontal overflow", geo.sw <= geo.cw, "scrollWidth=" + geo.sw + " clientWidth=" + geo.cw);
  await clearToasts(page);

  for (const w of [280, 390]) {
    await page.setViewportSize({ width: w, height: 844 });
    await sleep(200);
    for (const o of [
      { type: "success", message: "1 transaction synced" },
      { type: "error", message: "Failed to save: Network request failed. Please try again.", action: "Settings" },
    ]) {
      await show(page, o);
      await sleep(600);
      const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.querySelector(".toast").getBoundingClientRect().height }));
      check("a " + w + ": no horizontal overflow with a " + o.type + " toast", ov.sw <= ov.cw, "scrollWidth=" + ov.sw + " clientWidth=" + ov.cw + " toastHeight=" + ov.h.toFixed(1));
      await clearToasts(page);
      await sleep(300);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(200);

  // a2. signed out there is no nav: the toast sits 16px above the viewport bottom
  const so = await newCtx({ width: 390, height: 844, signedOut: true });
  await so.page.goto(BASE + "/auth/login", { waitUntil: "networkidle", timeout: 30000 });
  await sleep(800);
  await show(so.page, { type: "success", message: "Signed out toast" });
  await sleep(600);
  const soGap = await so.page.evaluate(() => {
    const t = document.querySelector(".toast").getBoundingClientRect();
    return { gap: innerHeight - t.bottom, navs: document.querySelectorAll('nav[aria-label="Primary"]').length };
  });
  check("a2 signed out (/auth/login): bottom edge 16px (+-1) above the viewport bottom", Math.abs(soGap.gap - 16) <= 1 && soGap.navs === 0, "gap=" + soGap.gap.toFixed(2) + " navs=" + soGap.navs);
  await so.context.close();

  // b. timing: success present at 1.2s and gone by 1.8s; error present at 6s and gone by 8.8s; action toast present at 6s
  await startSampler(page);
  await show(page, { type: "success", message: "Timing success" });
  await sleep(2000);
  const sb = await stopSampler(page);
  check("b success present at 1.2s", at(sb, 1200).n === 1 && at(sb, 1200).text === "Timing success", "n=" + at(sb, 1200).n);
  check("b success gone by 1.8s", at(sb, 1800).n === 0, "n=" + at(sb, 1800).n);
  await sleep(300);

  await startSampler(page);
  await show(page, { type: "error", message: "Timing error" });
  await sleep(9200);
  const sbe = await stopSampler(page);
  check("b error present at 6s", at(sbe, 6000).n === 1, "n=" + at(sbe, 6000).n);
  check("b error gone by 8.8s", at(sbe, 8800).n === 0, "n=" + at(sbe, 8800).n);
  await sleep(300);

  await startSampler(page);
  await show(page, { type: "info", message: "Timing action", action: "Refresh" });
  await sleep(6300);
  const sba = await stopSampler(page);
  check("b action toast present at 6s", at(sba, 6000).n === 1, "n=" + at(sba, 6000).n);
  await clearToasts(page);
  await sleep(300);

  // c. two toasts 100ms apart: one element, showing the second text
  await show(page, { type: "success", message: "First one" });
  await sleep(100);
  await show(page, { type: "success", message: "Second one" });
  await sleep(100);
  const c = await page.evaluate(() => ({ n: document.querySelectorAll(".toast").length, text: document.querySelector(".toast") ? document.querySelector(".toast .text").textContent.trim() : "" }));
  check("c two toasts 100ms apart: one element showing the second", c.n === 1 && c.text === "Second one", JSON.stringify(c));
  await clearToasts(page);
  await sleep(300);

  // d. tap dismisses within 300ms; the action runs its callback and then dismisses
  await show(page, { type: "success", message: "Tap me" });
  await sleep(700);
  // Measured inside the page (click event to removal), so the Playwright round trip is not counted
  await page.evaluate(() => {
    window.__tapAt = null;
    window.__goneAt = null;
    document.addEventListener("click", () => { window.__tapAt = performance.now(); }, { capture: true, once: true });
    new MutationObserver(() => { if (!document.querySelector(".toast") && window.__tapAt && !window.__goneAt) window.__goneAt = performance.now(); })
      .observe(document.body, { childList: true, subtree: true });
  });
  await page.locator(".toast").click();
  await page.waitForFunction(() => window.__goneAt !== null, null, { timeout: 1000, polling: 10 }).catch(() => {});
  const tapMs = await page.evaluate(() => Math.round(window.__goneAt - window.__tapAt));
  check("d tap on a success toast removes it within 300ms", (await page.locator(".toast").count()) === 0 && tapMs <= 300, "ms=" + tapMs);
  await sleep(300);

  await show(page, { type: "info", message: "Refresh me", action: "Refresh" });
  await sleep(700);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const cb = await page.evaluate(() => window.__cb);
  await page.waitForFunction(() => document.querySelectorAll(".toast").length === 0, null, { timeout: 1000, polling: 10 }).catch(() => {});
  check("d action button runs its callback once and dismisses", cb === 1 && (await page.locator(".toast").count()) === 0, "callbacks=" + cb);
  await sleep(300);

  // f. the line: about 200ms after show the pen is part way drawn; at about 600ms it is hidden and the bar is shrinking
  await startSampler(page);
  await show(page, { type: "success", message: "Line check" });
  await sleep(900);
  const sf = await stopSampler(page);
  const f200 = at(sf, 200);
  check("f at ~200ms the pen is part drawn (0 < dashoffset < length)", f200.dash > 0 && f200.dash < f200.len, "dash=" + f200.dash + " len=" + (f200.len || 0).toFixed(1) + " dt=" + f200.dt);
  const f600 = at(sf, 600);
  check("f at ~600ms the pen is hidden", f600.penOp !== null && f600.penOp <= 0.05, "opacity=" + f600.penOp + " dt=" + f600.dt);
  check("f at ~600ms the bar is scaling down (0 < scale < 1)", f600.scale > 0 && f600.scale < 1, "scale=" + (f600.scale || 0).toFixed(3));
  await sleep(300);

  // h. adding a transaction online logs no toast, and the new row flashes
  await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
  await sleep(800);
  await page.locator('a[aria-label="Add transaction"]').first().click();
  await page.locator("#txn-amount").waitFor({ state: "visible", timeout: 10000 });
  await page.locator("#txn-amount").fill("12345");
  await page.locator("#txn-description").fill("Toast check item");
  await page.locator("form:has(#txn-amount) button[type=submit]").click();
  // The row shows once the form has shrunk into its date
  await page.locator("form:has(#txn-amount)").waitFor({ state: "detached" });
  await sleep(100);
  const logged = await page.evaluate(() => window.__toasts || []);
  check("h adding online logs no toast (window.__toasts empty)", logged.length === 0, JSON.stringify(logged.map((x) => x.text)));
  const rowAnims = await page.locator("li", { hasText: "Toast check item" }).first().evaluate((el) => el.getAnimations().map((a) => a.animationName));
  check("h new row has a running animation 100ms after the form is gone", rowAnims.length > 0 && rowAnims.some((n) => /fresh-glow/.test(n)), JSON.stringify(rowAnims));
  check("h no page errors on Month", m.errors.length === 0, JSON.stringify(m.errors));
  await m.context.close();

  // i. screenshots at 390: success, warning, error (two lines), and one frame mid-draw
  const shot = async (p, name, o, waitMs) => {
    await clearToasts(p);
    await sleep(200);
    await show(p, o);
    await sleep(waitMs);
    const file = path.join(outDir, name);
    await p.screenshot({ path: file });
    await clearToasts(p);
    await sleep(250);
    return file;
  };
  const ss390 = await newCtx({ width: 390, height: 844 });
  await ss390.page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
  await sleep(800);
  const SHOTS = [
    ["success", { type: "success", message: "1 transaction synced" }],
    ["warning", { type: "warning", message: "You're offline" }],
    ["error", { type: "error", message: "Failed to save: Network request failed. Please try again." }],
  ];
  for (const [name, o] of SHOTS) {
    const waitMs = name === "error" ? 1000 : 800;
    console.log("   screenshot", await shot(ss390.page, "toast_" + name + "_390.png", o, waitMs));
  }
  // mid-draw: pause the toast's animations 200ms in, then capture
  await clearToasts(ss390.page);
  await sleep(200);
  await show(ss390.page, { type: "success", message: "Mid draw" });
  await sleep(30);
  await ss390.page.evaluate(() => {
    for (const a of document.getAnimations()) {
      const target = a.effect && a.effect.target;
      if (target && target.closest && target.closest(".toast")) { a.pause(); a.currentTime = 200; }
    }
  });
  const midFile = path.join(outDir, "toast_mid_draw_390.png");
  await ss390.page.screenshot({ path: midFile });
  console.log("   screenshot", midFile);
  await clearToasts(ss390.page);
  await ss390.context.close();

  // ---- 1440 wide: bottom right, 24px from the edges, and screenshots
  const d = await newCtx({ width: 1440, height: 900, mobile: false });
  await d.page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
  await sleep(800);
  await show(d.page, { type: "success", message: "1 transaction synced" });
  await sleep(600);
  const de = await d.page.evaluate(() => {
    const t = document.querySelector(".toast").getBoundingClientRect();
    return { right: document.body.getBoundingClientRect().right - t.right, bottom: innerHeight - t.bottom };
  });
  check("e 1440: 24px (+-1) from the right edge of the page", Math.abs(de.right - 24) <= 1, "right=" + de.right.toFixed(2));
  check("e 1440: 24px (+-1) from the bottom edge", Math.abs(de.bottom - 24) <= 1, "bottom=" + de.bottom.toFixed(2));
  await clearToasts(d.page);
  await sleep(300);
  for (const [name, o] of SHOTS) {
    const waitMs = name === "error" ? 1000 : 800;
    console.log("   screenshot", await shot(d.page, "toast_" + name + "_1440.png", o, waitMs));
  }
  await d.context.close();

  // g. reduced motion: no pen or bar animation, but the toast still appears and leaves
  const r = await newCtx({ width: 390, height: 844, reduced: true });
  await r.page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
  await sleep(800);
  await startSampler(r.page);
  await show(r.page, { type: "success", message: "Reduced motion" });
  await sleep(60);
  const penAnims = await r.page.evaluate(() => {
    const line = document.querySelector(".pen-line");
    const timer = document.querySelector(".toast .timer");
    return { line: line ? line.getAnimations().length : -1, timer: timer ? timer.getAnimations().length : -1 };
  });
  await sleep(1950);
  const sg = await stopSampler(r.page);
  check("g reduced motion: the pen path has no running animation", penAnims.line === 0, JSON.stringify(penAnims));
  check("g reduced motion: the toast appears", at(sg, 200).n === 1, "n=" + at(sg, 200).n);
  check("g reduced motion: the toast leaves by 1.8s", at(sg, 1800).n === 0, "n=" + at(sg, 1800).n);
  await r.context.close();

  console.log("pageerrors:", JSON.stringify(m.errors.concat(errorsSafe(ss390), errorsSafe(d), errorsSafe(r))));
  console.log("ALL OK: " + (results.every(Boolean) && m.errors.length === 0));
  await browser.close();
}

function errorsSafe(x) { return x.errors || []; }

eval(src + "\n(" + main.toString() + ")();");
