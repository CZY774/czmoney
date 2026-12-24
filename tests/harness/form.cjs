// Responsive check for czmoney with mocked Supabase and API responses.
// Usage: node shoot.cjs <outDir> [widths,comma] [pages,comma]
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const fs = require("fs");
const path = require("path");

const BASE = process.env.BASE_URL || "http://localhost:5173";
const SUPA = "https://vtrbewfceeihzhmuwxeh.supabase.co";
const STORAGE_KEY = "sb-vtrbewfceeihzhmuwxeh-auth-token";
// Only passed to launch() when CHROME_EXE is set; otherwise playwright-core uses its own headless shell.
const EXE = process.env.CHROME_EXE || undefined;

const outDir = process.argv[2];
const DEVICES = {
  280: [280, 653, true], // Galaxy Fold cover (1st gen)
  320: [320, 568, true], // iPhone SE 1st gen
  344: [344, 882, true], // Galaxy Z Fold5 cover
  360: [360, 800, true],
  390: [390, 844, true],
  430: [430, 932, true],
  600: [600, 960, true],
  673: [673, 841, true], // Z Fold inner, portrait
  768: [768, 1024, true],
  820: [820, 1180, true],
  841: [841, 701, true], // Pixel Fold inner, landscape
  1024: [1024, 768, true],
  1119: [1119, 800, false],
  1120: [1120, 800, false],
  1280: [1280, 800, false],
  1440: [1440, 900, false],
  1920: [1920, 1080, false],
};
const widths = (process.argv[3] || Object.keys(DEVICES).join(",")).split(",").map(Number);
const AUTH_PAGES = ["/", "/budgets", "/reports", "/settings"];
const ANON_PAGES = ["/", "/auth/login", "/auth/register", "/auth/forgot-password"];
const pageFilter = process.argv[4] ? process.argv[4].split(",") : null;

// ---- fixtures ----
const now = new Date();
const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const thisMonth = ym(now);
const day = (n) => `${thisMonth}-${String(n).padStart(2, "0")}`;
const UID = "00000000-0000-4000-8000-000000000001";
const cats = [
  ["c1", "Salary", "income"], ["c2", "Freelance", "income"],
  ["c3", "Food & Drink", "expense"], ["c4", "Transport", "expense"],
  ["c5", "Shopping", "expense"], ["c6", "Bills & Utilities", "expense"],
  ["c7", "Entertainment", "expense"], ["c8", "Healthcare", "expense"],
  ["c9", "Personal Care", "expense"], ["c10", "Education", "expense"],
  ["c11", "Other", "expense"],
].map(([id, name, type]) => ({ id, user_id: UID, name, type, color: null, created_at: "2026-01-01" }));
const catName = Object.fromEntries(cats.map((c) => [c.id, c.name]));
const txSpec = [
  [22, "c1", "income", 12500000, "Gaji bulanan PT Contoh Sejahtera Abadi"],
  [21, "c3", "expense", 87500, "Makan siang nasi padang"],
  [21, "c4", "expense", 25000, "Gojek ke kampus"],
  [20, "c6", "expense", 1250000, "Pembayaran langganan internet rumah bulan Oktober plus biaya pemasangan ulang router"],
  [19, "c5", "expense", 459000, "Sepatu"],
  [18, "c2", "income", 3250000, "Proyek landing page klien"],
  [17, "c7", "expense", 150000, "Bioskop"],
  [16, "c8", "expense", 320000, "Obat dan konsultasi dokter"],
  [15, "c9", "expense", 20000, "Potong rambut"],
  [14, "c11", "expense", 52500, "Parkir dan lain-lain"],
  [12, "c3", "expense", 1234567, "Belanja bulanan supermarket"],
  [10, "c10", "expense", 2750000, "Buku dan kursus online"],
  [8, "c4", "expense", 400000, "Bensin"],
  [5, "c3", "expense", 64000, "Kopi"],
  [2, null, "expense", 15000, "Tanpa kategori"],
];
const transactions = txSpec.map(([d, cid, type, amount, description], i) => ({
  id: `t${i + 1}`, user_id: UID, txn_date: day(Math.min(d, now.getDate())), category_id: cid,
  type, amount, description, created_at: `${day(Math.min(d, now.getDate()))}T10:00:00Z`,
  categories: cid ? { name: catName[cid] } : null,
}));
const budgets = [
  ["b1", "c3", 2500000], ["b2", "c4", 750000], ["b3", "c6", 1500000], ["b4", "c5", 1000000],
].map(([id, category_id, monthly_limit]) => ({
  id, user_id: UID, category_id, monthly_limit, alert_threshold: 80, created_at: "2026-01-01",
  categories: { name: catName[category_id] },
}));
const profile = {
  id: UID, full_name: "Pengguna Uji Dengan Nama Yang Cukup Panjang", preferred_currency: "IDR",
  monthly_income: 15750000, savings_target: 3000000, created_at: "2026-01-01",
  last_transaction_at: null, onboarding_completed: true,
};
const snapshots = [
  { id: "s1", user_id: UID, as_of: "2026-09-03", amount: 230000000, created_at: "2026-09-03" },
  { id: "s2", user_id: UID, as_of: "2026-06-01", amount: 198500000, created_at: "2026-06-01" },
  { id: "s3", user_id: UID, as_of: "2026-03-01", amount: 175250000, created_at: "2026-03-01" },
];
// The 12 months up to `end`, as /api/reports/category-trends sends them. This
// month is the sum of `transactions`, the ones after it are empty.
function yearUpTo(end = thisMonth) {
  const [y, m] = end.split("-").map(Number);
  const months = Array.from({ length: 12 }, (_, i) => ym(new Date(y, m - 12 + i, 1)));
  const base = {
    "Food & Drink": 1400000, Transport: 450000, Shopping: 600000, "Bills & Utilities": 1250000,
    Entertainment: 200000, Healthcare: 150000, "Personal Care": 60000, Education: 300000, Other: 50000, "No Category": 0,
  };
  const real = (match) => transactions.filter(match).reduce((sum, t) => sum + t.amount, 0);
  return {
    months,
    income: months.map((key) => (key === thisMonth ? real((t) => t.type === "income") : key < thisMonth ? 15750000 : 0)),
    categories: Object.entries(base).map(([name, v], ci) => ({
      name,
      amounts: months.map((key, i) => {
        if (key > thisMonth) return 0;
        if (key === thisMonth) return real((t) => t.type === "expense" && (t.categories?.name ?? "No Category") === name);
        if (name === "Education" && key.endsWith("-03")) return 13000000;
        return Math.round(v * (0.7 + ((i * 7 + ci * 3) % 6) / 10));
      }),
    })),
  };
}

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range", ...headers }, body: JSON.stringify(body) });

// Logs every toast as it is added: text, kind and time. Read it from window.__toasts.
// Checks read the log, not the DOM, because a toast leaves the screen about 1.6s after it shows.
const toastRecorder = function () {
  window.__toasts = [];
  const logged = new WeakSet();
  const scan = (node) => {
    const els = node.matches && node.matches(".toast") ? [node] : [];
    if (node.querySelectorAll) els.push(...node.querySelectorAll(".toast"));
    for (const el of els) {
      if (logged.has(el)) continue;
      logged.add(el);
      const text = (el.querySelector(".text")?.textContent || "").replace(/\s+/g, " ").trim();
      window.__toasts.push({ text, kind: el.dataset.kind, t: Date.now() });
    }
  };
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n instanceof Element) scan(n);
  }).observe(document, { childList: true, subtree: true });
};

async function mock(context) {
  await context.addInitScript(toastRecorder);
  await context.route(`${SUPA}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    const p = url.pathname;
    if (p.startsWith("/auth/v1/user")) return json(route, session.user);
    if (p.startsWith("/auth/v1/")) return json(route, session);
    if (p === "/rest/v1/rpc/expense_total") {
      const body = JSON.parse(req.postData() || "{}");
      const y = now.getFullYear();
      if (body.p_from === `${y}-01-01`) return json(route, 51900724);
      if (body.p_from === `${y - 1}-01-01`) return json(route, 30703956);
      return json(route, 59694016);
    }
    if (method !== "GET" && method !== "HEAD") return json(route, single ? {} : [], 201);
    const table = p.replace("/rest/v1/", "");
    let rows = { transactions, categories: cats, budgets, profiles: [profile], investment_snapshots: snapshots }[table] || [];
    if (table === "transactions") for (const range of url.searchParams.getAll("txn_date")) {
      const [op, date] = [range.slice(0, 3), range.slice(4)];
      rows = rows.filter((t) => (op === "gte" ? t.txn_date >= date : t.txn_date <= date));
    }
    if (table === "categories" && url.searchParams.get("type") === "eq.expense") rows = rows.filter((c) => c.type === "expense");
    if (table === "budgets" && url.searchParams.get("select") === "id") rows = rows.slice(0, 1);
    if (method === "HEAD") return route.fulfill({ status: 200, headers: { "content-range": `0-${rows.length - 1}/${rows.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" } });
    const limit = Number(url.searchParams.get("limit") || 0);
    if (limit) rows = rows.slice(0, limit);
    if (single) return json(route, rows[0] ?? null);
    return json(route, rows, 200, { "content-range": `0-${rows.length - 1}/${rows.length}` });
  });
  await context.route(`${BASE}/api/**`, async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    if (p === "/api/reports/category-trends") return json(route, { success: true, data: yearUpTo(url.searchParams.get("month") || thisMonth) });
    if (p === "/api/insights") return json(route, { insights: [
      { severity: "high", title: "Food & Drink is 34% above your usual month", message: "You spent Rp 1.386.067 on food so far, against Rp 1.034.000 on average for the same days in the last three months." },
      { severity: "low", title: "Transport is steady", message: "Within 5% of last month." },
    ] });
    if (p === "/api/ai-summary") return json(route, { summary: "Pengeluaran bulan ini didominasi Bills & Utilities dan Education. Food & Drink naik dibanding rata-rata tiga bulan terakhir, terutama dari belanja bulanan.", generated_at: now.toISOString(), is_stale: false });
    return route.continue();
  });
  if (context.routeWebSocket) await context.routeWebSocket(/supabase\.co/, () => {});
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 86400;
const session = {
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp, role: "authenticated", aud: "authenticated", email: "uji@example.com" })}.sig`,
  refresh_token: "fake-refresh", token_type: "bearer", expires_in: 86400, expires_at: exp,
  user: { id: UID, aud: "authenticated", role: "authenticated", email: "uji@example.com", app_metadata: { provider: "email" }, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
};

async function overflowReport(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const sw = document.documentElement.scrollWidth;
    const offenders = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.position === "fixed" && r.right <= vw + 1) continue;
      // skip things clipped by a scrolling/hidden ancestor
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if (ox !== "visible") { const ar = a.getBoundingClientRect(); if (ar.right <= vw + 1) clipped = true; break; }
      }
      if (clipped) continue;
      if (r.right > vw + 1 || r.left < -1) {
        const id = el.id ? `#${el.id}` : "";
        const cls = (el.getAttribute("class") || "").split(/\s+/).slice(0, 4).join(".");
        offenders.push(`${el.tagName.toLowerCase()}${id}${cls ? "." + cls : ""} [${Math.round(r.left)}..${Math.round(r.right)}] "${(el.textContent || "").trim().slice(0, 40)}"`);
      }
    }
    // also: text clipped inside its own box (scrollWidth > clientWidth with overflow hidden)
    const clippedText = [];
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === "hidden" || cs.overflow === "hidden") && el.scrollWidth > el.clientWidth + 1 && el.children.length === 0 && cs.textOverflow !== "ellipsis" && el.clientWidth > 1) {
        clippedText.push(`${el.tagName.toLowerCase()} "${(el.textContent || "").trim().slice(0, 40)}"`);
      }
    }
    return { vw, sw, horizontalScroll: sw > vw, offenders: offenders.slice(0, 12), offenderCount: offenders.length, clippedText: clippedText.slice(0, 8) };
  });
}

// Toast log helpers. A check passes `from`, the log length taken before its action,
// so a toast from earlier in the same page cannot satisfy it.
const toastMark = (page) => page.evaluate(() => (window.__toasts || []).length);
const toastLogged = (page, text, { exact = false, timeout = 8000, from = 0 } = {}) =>
  page.waitForFunction(
    ([t, e, f]) => (window.__toasts || []).slice(f).some((x) => (e ? x.text === t : x.text.includes(t))),
    [text, exact, from],
    { timeout, polling: 50 },
  ).then(() => true, () => false);
const toastLoggedCount = (page, text, { exact = false, from = 0 } = {}) =>
  page.evaluate(([t, e, f]) => (window.__toasts || []).slice(f).filter((x) => (e ? x.text === t : x.text.includes(t))).length, [text, exact, from]);

// ---- form check: "+" opens the add form, Close and Save stay reachable ----
const FORM_DEVICES = [["se-land", 667, 375, true], ["se-port", 375, 667, true], ["fold-cover", 344, 882, true], ["laptop", 1365, 901, false]];
(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE });
  for (const [name, vw, vh, mobile] of FORM_DEVICES) {
    const context = await browser.newContext({ viewport: { width: vw, height: vh }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await mock(context);
    await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(500);
    const plus = page.locator('nav a[aria-label="Add transaction"], a[aria-label="Add transaction"]').first();
    const measure = async () => page.evaluate(() => {
      const d = document.querySelector('[role="dialog"][aria-labelledby="txn-form-title"]');
      if (!d) return { open: false };
      const r = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
      const btns = [...d.querySelectorAll("button")];
      const close = btns.find((b) => b.getAttribute("aria-label") === "Close");
      const add = btns.find((b) => b.getAttribute("type") === "submit");
      const c = close.getBoundingClientRect(), a = add.getBoundingClientRect();
      return { open: true, url: location.pathname, dialog: r(d), close: r(close), add: r(add),
        closeVisible: c.top >= 0 && c.bottom <= innerHeight, addVisible: a.top >= 0 && a.bottom <= innerHeight, vh: innerHeight };
    });
    // 1. From Month
    await plus.click();
    await page.waitForTimeout(900);
    const fromHome = await measure();
    await page.screenshot({ path: path.join(outDir, `form_${name}.png`) });
    // 2. Close closes it
    if (fromHome.open) await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.waitForTimeout(300);
    const afterClosing = await measure();
    // 3. "+" again on the same page
    await plus.click();
    await page.waitForTimeout(600);
    const onSamePage = await measure();
    // 4. The page behind the open form stays where it is, and scrolls again once the form is closed
    const cdp = await context.newCDPSession(page);
    const scrollFrom = async (x, y, distance) => {
      const before = await page.evaluate(() => Math.round(scrollY));
      if (mobile) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (let i = 1; i <= 12; i++) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - (distance * i) / 12 }] });
          await page.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, distance);
      }
      await page.waitForTimeout(500);
      return (await page.evaluate(() => Math.round(scrollY))) - before;
    };
    const amount = await page.locator("#txn-amount").boundingBox();
    const behindForm = [await scrollFrom(amount.x + 40, amount.y + 60, 200), await scrollFrom(vw * 0.75, vh - 120, 200), await scrollFrom(vw * 0.75, vh - 120, 200)];
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.waitForTimeout(300);
    const afterClose = await scrollFrom(vw / 2, vh * 0.12, 80);
    console.log(name, `${vw}x${vh}`, JSON.stringify({ fromHome, closedAfterClose: !afterClosing.open, reopenedOnSamePage: onSamePage.open, pageStaysBehindForm: behindForm.every((d) => d === 0), pageScrollsAfterClose: afterClose > 0, scrolled: [...behindForm, afterClose], errors }));
    await context.close();
  }
  await browser.close();
})();
