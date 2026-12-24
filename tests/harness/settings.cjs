// The Settings page against a mock that keeps state. Pass a folder for screenshots.
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src.replace('const outDir = process.argv[2];', 'const outDir = process.argv[2] || "out3";') + `
const { mkdirSync } = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [], errors = [];
const check = (name, ok, extra = "") => { results.push(!!ok); console.log((ok ? "ok   " : "FAIL ") + name + (extra === "" ? "" : "  [" + extra + "]")); };
const digits = (n) => new Intl.NumberFormat("id-ID").format(Math.round(n));
const SHOTS = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const INCOME = profile.monthly_income, TARGET = profile.savings_target;
const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

async function open(browser, { width = 390, height = 844, row = {}, records = snapshots, email, queue = [], kept, reduced = true } = {}) {
  const phone = width < 1000;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: reduced ? "reduce" : "no-preference" });
  await mock(context);
  const server = { profile: { ...profile, ...row }, records: records.map((r) => ({ ...r })), log: [], open: 0, last: 0, fail: false, delay: 0, late: 0, made: 0 };
  const answer = async (route, body, status = 200) => { await json(route, body, status).catch(() => {}); };
  const one = (route) => (route.request().headers()["accept"] || "").includes("vnd.pgrst.object");
  await context.route((url) => url.pathname === "/rest/v1/profiles", async (route) => {
    const req = route.request(), method = req.method();
    if (method === "OPTIONS") return route.fallback();
    if (method === "GET") { const now = { ...server.profile }; if (server.late) await sleep(server.late); return answer(route, one(route) ? now : [now]); }
    const body = JSON.parse(req.postData());
    server.log.push({ table: "profiles", method, body: [body].flat()[0] });
    server.open++;
    if (server.delay) await sleep(server.delay);
    if (!server.fail) Object.assign(server.profile, [body].flat()[0]);
    await (server.fail ? answer(route, { message: "nope", code: "42501" }, 403) : answer(route, [], 201));
    server.open--; server.last = Date.now();
  });
  await context.route((url) => url.pathname === "/rest/v1/investment_snapshots", async (route) => {
    const req = route.request(), method = req.method(), url = new URL(req.url());
    if (method === "OPTIONS") return route.fallback();
    if (method === "GET") { const rows = [...server.records].sort((a, b) => b.as_of.localeCompare(a.as_of)).slice(0, Number(url.searchParams.get("limit")) || 999); if (server.late) await sleep(server.late * 2); return answer(route, one(route) ? rows[0] ?? null : rows); }
    const body = method === "POST" ? [JSON.parse(req.postData())].flat()[0] : null, id = url.searchParams.get("id")?.slice(3);
    server.log.push({ table: "investment_snapshots", method, body, id });
    server.open++;
    if (server.delay) await sleep(server.delay);
    if (!server.fail) {
      const same = body && server.records.find((r) => r.as_of === body.as_of);
      if (same) Object.assign(same, body);
      else if (body) server.records.push({ ...body, id: "n" + ++server.made });
      else server.records = server.records.filter((r) => r.id !== id);
    }
    await (server.fail ? answer(route, { message: "nope", code: "42501" }, 403) : answer(route, [], body ? 201 : 200));
    server.open--; server.last = Date.now();
  });
  const who = email ? { ...session, user: { ...session.user, email } } : session;
  await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(who)]);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(width + ": " + e.message));
  if (queue.length || kept) {
    await page.goto(BASE + "/auth/login", { waitUntil: "commit" });
    await page.evaluate(([queue, kept]) => new Promise((done) => { const q = indexedDB.open("keyval-store"); q.onupgradeneeded = () => q.result.createObjectStore("keyval"); q.onsuccess = () => { const t = q.result.transaction("keyval", "readwrite"), s = t.objectStore("keyval"); for (const item of queue) s.put(item, item.id); if (kept) s.put(kept[1], kept[0]); t.oncomplete = () => { q.result.close(); done(); }; }; }), [queue, kept]);
  }
  const t = { page, context, server };
  t.settled = async (n, ms = 8000) => { const end = Date.now() + ms; while ((server.log.length < n || server.open || Date.now() - server.last < 250) && Date.now() < end) await sleep(30); return server.log; };
  t.figure = () => page.locator(".figure .sr-only").first().textContent();
  t.text = () => page.locator("main").innerText();
  t.target = async () => Number((await page.locator("#savings-target").inputValue()).replace(/\\D/g, ""));
  t.records = () => page.locator(".record").evaluateAll((all) => all.map((r) => r.querySelector("b").textContent + " | " + [...r.querySelectorAll(".line span")].map((s) => s.textContent).join(" | ")));
  t.shot = (name) => SHOTS && page.screenshot({ path: SHOTS + "/settings_" + name + ".png", fullPage: true });
  t.toast = (text) => page.locator(".toast").filter({ hasText: text });
  // A finger, not a mouse: only touch shows whether the page scrolls
  const cdp = await context.newCDPSession(page);
  t.finger = async (x, y, dx, dy, steps = 20) => {
    const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await touch("touchStart", [{ x, y }]);
    for (let i = 1; i <= steps; i++) { await touch("touchMove", [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }]); await sleep(12); }
    await touch("touchEnd", []);
    await sleep(80);
  };
  t.words = () => page.evaluate(() => { const at = (s) => { const e = document.querySelector(s); return e && e.getBoundingClientRect(); }, box = at(".split"), keep = at(".split .keep"), spend = at(".split span b"), line = at(".split i"); return { left: box.left, width: box.width, top: box.top, height: box.height, keep: keep && keep.right - box.left, spend: spend && [spend.left - box.left, spend.right - box.left], line: line && line.left - box.left, slider: Number(document.querySelector(".split input").value) }; });
  await page.goto(BASE + "/settings", { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector(".split b[style]") || document.querySelector(".say") || /Couldn't load/.test(document.querySelector("main").innerText), null, { timeout: 15000 });
  await sleep(250);
  return t;
}

async function reading(browser) {
  const t = await open(browser);
  const text = await t.text();
  check("the figure is the income without the savings target", (await t.figure()) === "Rp " + digits(INCOME - TARGET), await t.figure());
  check("what that is a day", text.includes("Rp " + digits((INCOME - TARGET) / lastDay) + " a day in "));
  check("the target and its share", text.includes("Keep " + digits(TARGET)) && text.includes(Math.round((TARGET / INCOME) * 100) + "% of " + digits(INCOME)));
  const w = await t.words(), edge = (TARGET / INCOME) * w.width;
  check("KEEP is as wide as its share, SPEND has the rest", Math.abs(w.keep - (edge - 10)) < 2 && Math.abs(w.spend[0] - (edge + 10)) < 2 && Math.abs(w.spend[1] - w.width) < 2 && Math.abs(w.line - edge) < 2, JSON.stringify(w));
  check("the amounts have dots", (await t.page.locator("#monthly-income").inputValue()) === digits(INCOME) && (await t.page.locator("#savings-target").inputValue()) === digits(TARGET));
  check("the records with their date and change", JSON.stringify(await t.records()) === JSON.stringify(["230.000.000 | 3 September 2026 | + 31.500.000", "198.500.000 | 1 June 2026 | + 23.250.000", "175.250.000 | 1 March 2026 | First one"]), (await t.records()).join(" / "));
  const wide = await t.page.locator(".record b").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().width / b.closest("ul").clientWidth));
  check("each as wide as it is large", [1, 198.5 / 230, 175.25 / 230].every((share, i) => Math.abs(wide[i] - share) < 0.015), wide.map((x) => x.toFixed(3)).join(", "));
  check("the email, and no name, currency or user id", text.includes(session.user.email) && !text.includes(UID) && !/currency|full name/i.test(text) && (await t.page.locator("select").count()) === 0);
  check("nothing waits, so there is no list of it", text.includes("Every transaction is sent.") && !text.includes("not sent yet") && (await t.page.getByRole("button", { name: "Sync now" }).count()) === 0);
  check("reading sends nothing", t.server.log.length === 0);
  await t.context.close();
}

async function dragging(browser) {
  const t = await open(browser);
  const w = await t.words(), y = w.top + w.height / 2, x = w.left + w.width * 0.7;
  await t.finger(x, y, 100, 0);
  const moved = await t.target();
  // The finger starts to move the line after 9px
  const expected = TARGET + (90 / w.width) * INCOME;
  check("a finger moves the line by as much as it moves, from anywhere on the words", Math.abs(moved - expected) <= INCOME * 0.03 && moved % 50000 === 0, moved + " of about " + Math.round(expected));
  await t.settled(1);
  check("letting go sends the target once, and nothing else", t.server.log.length === 1 && JSON.stringify(t.server.log[0].body) === JSON.stringify({ id: UID, savings_target: moved }), JSON.stringify(t.server.log));
  check("the figure and the slider say the same", (await t.figure()) === "Rp " + digits(INCOME - moved) && (await t.words()).slider === moved);
  check("a toast says it", await t.toast("Keeping Rp " + digits(moved) + " a month").count());
  await t.toast("Keeping").getByRole("button", { name: "Undo" }).click();
  await t.settled(2);
  check("Undo goes back", (await t.target()) === TARGET && t.server.profile.savings_target === TARGET && t.server.log.length === 2);

  t.server.log.length = 0;
  await t.finger(x, y, 0, -240);
  const scrolled = await t.page.evaluate(() => scrollY);
  check("scrolling over the words scrolls and changes nothing", scrolled > 100 && (await t.target()) === TARGET && t.server.log.length === 0, "scrolled " + scrolled);
  await t.page.evaluate(() => scrollTo(0, 0));
  await t.finger(x, y, 0, 0, 1);
  check("a tap on them changes nothing", (await t.target()) === TARGET && t.server.log.length === 0);
  await t.finger(x, y, -400, 0);
  await t.settled(1);
  check("dragged past the end: nothing is kept, and SPEND has the whole line", (await t.target()) === 0 && t.server.profile.savings_target === null && (await t.text()).includes("Keeping nothing yet") && (await t.words()).keep === null && (await t.words()).spend[0] < 2, JSON.stringify(t.server.log.at(-1)));

  t.server.log.length = 0;
  await t.page.locator(".split input").focus();
  for (let i = 0; i < 10; i++) await t.page.keyboard.press("ArrowRight");
  await t.settled(1);
  check("ten arrow keys: the last value arrives last, without a toast for each", (await t.target()) === 500000 && t.server.profile.savings_target === 500000 && t.server.log.at(-1).body.savings_target === 500000 && t.server.log.length <= 10, t.server.log.length + " requests");
  await t.context.close();
}

async function typing(browser) {
  const t = await open(browser);
  const field = t.page.locator("#monthly-income");
  await field.fill("20000000");
  check("dots while typing, and the figure follows", (await field.inputValue()) === "20.000.000" && (await t.figure()) === "Rp " + digits(20000000 - TARGET) && t.server.log.length === 0);
  await field.evaluate((f) => f.setSelectionRange(2, 2));
  await t.page.keyboard.type("5");
  const behind = await field.evaluate((f) => f.value.slice(f.selectionStart).replace(/\\D/g, ""));
  check("a digit in the middle keeps the cursor before the same digit", (await field.inputValue()) === "205.000.000" && behind === "000000", (await field.inputValue()) + ", behind it " + behind);
  await field.fill("20000000");
  await t.page.keyboard.press("Tab");
  await t.settled(1);
  check("leaving the field sends the income only", t.server.log.length === 1 && JSON.stringify(t.server.log[0].body) === JSON.stringify({ id: UID, monthly_income: 20000000 }), JSON.stringify(t.server.log));
  check("name and currency stay in the database", t.server.profile.full_name === profile.full_name && t.server.profile.preferred_currency === "IDR");
  await t.page.locator("#savings-target").fill("25000000");
  await t.page.keyboard.press("Tab");
  await t.settled(2);
  check("keeping more than comes in is said", (await t.text()).includes("You want to keep more than comes in.") && (await t.figure()) === "Rp 0" && (await t.words()).spend === null);

  t.server.fail = true;
  await t.page.locator("#savings-target").fill("1000000");
  await t.page.keyboard.press("Tab");
  await t.settled(3);
  check("a rejected change goes back and says so", (await t.target()) === 25000000 && (await t.toast("Failed to save").count()) === 1, String(await t.target()));
  t.server.fail = false;

  // An answer that was on its way before the change does not bring the old amount back
  t.server.late = 1500;
  await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await sleep(100);
  await t.page.locator("#savings-target").fill("4000000");
  await t.page.keyboard.press("Tab");
  await sleep(2200);
  check("an older answer does not undo a change", (await t.target()) === 4000000 && t.server.profile.savings_target === 4000000, String(await t.target()));
  // Typed, not left yet, while the income changed on another device
  t.server.profile.monthly_income = 30000000;
  await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await sleep(100);
  await t.page.locator("#savings-target").fill("5000000");
  await sleep(2000);
  await t.page.keyboard.press("Tab");
  await t.settled(5);
  check("and a newer income is taken over, not sent back", (await field.inputValue()) === "30.000.000" && t.server.profile.monthly_income === 30000000 && t.server.profile.savings_target === 5000000, JSON.stringify(t.server.log.at(-1).body));
  await t.page.locator("#savings-target").fill("50000");
  check("a very small share is not 0%", (await t.text()).includes("<1% of 30.000.000"));
  await t.context.close();
}

async function invested(browser) {
  const t = await open(browser);
  const save = () => t.page.getByRole("button", { name: "Save", exact: true }).click();
  await t.page.getByRole("button", { name: "Add", exact: true }).click();
  check("Add opens with today", (await t.page.locator("#snapshot-date").inputValue()) === day(now.getDate()) && (await t.page.locator("#snapshot-amount").inputValue()) === "");
  await save();
  check("without an amount nothing is sent", t.server.log.length === 0);
  await t.page.locator("#snapshot-amount").fill("1250000000");
  check("more than nine digits fit", (await t.page.locator("#snapshot-amount").inputValue()) === "1.250.000.000");
  await save();
  await t.settled(1);
  await sleep(300);
  check("saved, on top, with its change", (await t.records())[0].startsWith("1.250.000.000") && (await t.records())[0].endsWith("+ 1.020.000.000") && (await t.page.locator("#snapshot-amount").count()) === 0, (await t.records())[0]);
  const small = await t.page.locator(".record b").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().width / b.closest("ul").clientWidth));
  check("a small one next to a large one stays readable", small.slice(1).every((share) => share > 0.28), small.map((x) => x.toFixed(2)).join(", "));

  t.server.log.length = 0;
  await t.page.locator(".record").nth(1).click();
  await t.page.locator("#snapshot-amount").fill("240000000");
  await save();
  await t.settled(1);
  await sleep(300);
  check("a tap changes the amount", t.server.log.length === 1 && (await t.records())[1].startsWith("240.000.000 | 3 September 2026"), JSON.stringify(t.server.log));
  t.server.log.length = 0;
  await t.page.locator(".record").nth(1).click();
  await t.page.locator("#snapshot-date").fill("2026-08-20");
  await save();
  await t.settled(2);
  await sleep(300);
  check("another date moves the record instead of leaving two", t.server.log.map((l) => l.method).join() === "POST,DELETE" && (await t.records()).length === 4 && (await t.records())[1].includes("20 August 2026"), (await t.records()).join(" / "));

  t.server.log.length = 0;
  await t.page.locator(".record").nth(2).click();
  await t.page.getByRole("button", { name: "Remove 1 June 2026" }).click();
  await t.settled(1);
  check("Remove takes it away without a question", (await t.records()).length === 3 && (await t.page.getByRole("dialog").count()) === 0 && (await t.toast("1 June 2026 removed").count()) === 1);
  await t.toast("removed").getByRole("button", { name: "Undo" }).click();
  await t.settled(2);
  await sleep(300);
  check("Undo puts it back", (await t.records())[2].startsWith("198.500.000 | 1 June 2026"), (await t.records()).join(" / "));
  t.server.fail = true;
  await t.page.locator(".record").nth(2).click();
  await t.page.getByRole("button", { name: "Remove 1 June 2026" }).click();
  await t.settled(3);
  check("a rejected removal keeps it and says so", (await t.records()).length === 4 && (await t.toast("Failed to remove").count()) === 1);
  await t.context.close();
}

async function offline(browser) {
  const t = await open(browser);
  await t.context.setOffline(true);
  await sleep(300);
  const text = await t.text();
  await t.shot("offline");
  check("offline: everything can be read, nothing changed", text.includes("Changing these needs a connection.") && (await t.page.locator("#monthly-income").isDisabled()) && (await t.page.locator("#savings-target").isDisabled()) && (await t.page.locator(".split input").isDisabled()) && (await t.page.getByRole("button", { name: "Add", exact: true }).isDisabled()));
  const w = await t.words();
  await t.finger(w.left + 200, w.top + 60, 100, 0);
  check("offline: a finger does not move the line", (await t.target()) === TARGET && t.server.log.length === 0);
  await t.page.locator(".record").nth(1).click();
  await sleep(300);
  check("offline: a record opens, but cannot be saved or removed", (await t.page.getByRole("button", { name: "Save", exact: true }).isDisabled()) && (await t.page.getByRole("button", { name: /^Remove/ }).isDisabled()));
  check("offline: says what happens to what is added", text.includes("What you add stays on this device until it can be sent."));
  await t.context.close();
}

async function fresh(browser) {
  const t = await open(browser, { row: { monthly_income: null, savings_target: null }, records: [] });
  const text = await t.text();
  await t.shot("new");
  check("a new account is asked for its income", text.includes("What comes in each month?") && text.includes("Nothing written down yet.") && (await t.page.locator(".split").count()) === 0 && (await t.page.locator(".figure").count()) === 0);
  await t.page.locator("#monthly-income").fill("8000000");
  const top = (await t.page.locator("#monthly-income").boundingBox()).y;
  await t.page.keyboard.type("0");
  check("the field stays in place while it is typed", Math.abs((await t.page.locator("#monthly-income").boundingBox()).y - top) < 1);
  await t.page.locator("#monthly-income").fill("8000000");
  await t.page.keyboard.press("Tab");
  await t.settled(1);
  await sleep(200);
  check("then the words are there", (await t.page.locator(".split").count()) === 1 && (await t.figure()) === "Rp 8.000.000");
  await t.context.close();
}

// From 1024px: the words take what is left of the screen, the rest stands beside them
async function beside(browser) {
  const t = await open(browser, { width: 1440, height: 900 });
  const at = () => t.page.evaluate(() => { const r = (e) => e && e.getBoundingClientRect(); const frame = r(document.querySelector(".figures")), split = r(document.querySelector(".split")), out = r([...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Log out")), title = r(document.querySelector("#h-settings")), figure = r(document.querySelector(".figure")); return { split: Math.round(split.height), invested: r(document.querySelector("#h-invested")).left > split.right, waiting: r(document.querySelector("#h-waiting"))?.left > split.right, out: Math.abs(out.top + out.height / 2 - title.top - title.height / 2) < 4 && out.right < split.right, figure: Math.round(figure.top), down: document.documentElement.scrollHeight - innerHeight, inside: frame.bottom <= innerHeight + 1 }; });
  const before = await at();
  check("the words fill the screen and Invested stands beside them", before.split > 200 && before.invested && before.out && before.down <= 0 && before.inside, JSON.stringify(before));
  await t.page.evaluate(() => new Promise((done) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const x = q.result.transaction("keyval", "readwrite"); x.objectStore("keyval").put({ id: "pending_1", action: "create", data: { txn_date: "2026-01-05", type: "expense", amount: 28000, description: "Kopi susu" }, retryCount: 1, idempotencyKey: "key-1", timestamp: 1000, lastFailure: "server", lastError: "Invalid category" }, "pending_1"); x.oncomplete = () => done(); }; }));
  await t.page.evaluate(() => window.dispatchEvent(new CustomEvent("syncStatusChanged")));
  await t.page.locator("#h-waiting").waitFor({ timeout: 6000 }).catch(() => {});
  const after = await at();
  check("what is not sent stands beside the figure and does not push it", after.waiting && after.figure === before.figure && after.split === before.split && (await t.page.locator("#h-waiting").count()) === 1, JSON.stringify(after));
  await t.context.close();
}

async function waiting(browser) {
  const queue = [["pending_1", "create", { txn_date: day(1), type: "expense", amount: 28000, description: "Kopi susu", category_id: "c3" }, 0], ["pending_2", "update", { id: "t2", txn_date: day(2), type: "expense", amount: 412500, description: "Belanja mingguan dan ketel baru yang namanya cukup panjang", category_id: "c3" }, 2]].map(([id, action, data, retryCount], i) => ({ id, action, data, retryCount, idempotencyKey: "key-" + id, timestamp: 1000 + i, lastFailure: retryCount ? "server" : undefined, lastError: retryCount ? "Invalid category" : undefined }));
  const t = await open(browser, { queue: [], kept: undefined });
  let accepted = false;
  // Put there while the page is open, as a failed send does, so nothing is sent before the check
  await t.context.route((url) => url.pathname === "/api/transactions", (route) => route.fulfill({ status: accepted ? 200 : 400, contentType: "application/json", body: JSON.stringify(accepted ? {} : { error: "Invalid category" }) }));
  await t.page.evaluate((queue) => new Promise((done) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const x = q.result.transaction("keyval", "readwrite"); for (const item of queue) x.objectStore("keyval").put(item, item.id); x.oncomplete = done; }; }), queue.map((q) => ({ ...q, retryCount: q.retryCount || 1, lastFailure: "server", lastError: "Invalid category" })));
  await t.page.evaluate(() => window.dispatchEvent(new CustomEvent("syncStatusChanged")));
  await t.page.getByRole("heading", { name: "2 not sent yet" }).waitFor();
  await sleep(400);
  await t.shot("waiting");
  const tops = await t.page.evaluate(() => [document.querySelector("#h-waiting"), document.querySelector(".figure")].map((e) => e.getBoundingClientRect().top));
  const text = await t.text();
  check("what is not sent stands above the figure", tops[0] < tops[1] && text.includes("Kopi susu") && text.includes("28.000") && text.includes("Edit: Belanja mingguan") && text.includes("Failed 2 times (Invalid category)") && !text.includes("Every transaction is sent"));
  const kept = () => t.page.evaluate(() => new Promise((done) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const g = q.result.transaction("keyval").objectStore("keyval").getAll(); g.onsuccess = () => done(g.result.filter((x) => x && x.idempotencyKey)); }; }));
  const before = await kept();
  await t.page.getByRole("button", { name: "Discard", exact: true }).first().click();
  await t.page.getByRole("heading", { name: "1 not sent yet" }).waitFor();
  check("Discard takes it out without a question", (await kept()).length === 1 && (await t.page.getByRole("dialog").count()) === 0 && (await t.toast("Kopi susu discarded").count()) === 1);
  await t.toast("discarded").getByRole("button", { name: "Undo" }).click();
  await t.page.getByRole("heading", { name: "2 not sent yet" }).waitFor();
  check("Undo puts the same item back, with its key", JSON.stringify(await kept()) === JSON.stringify(before));
  accepted = true;
  await t.page.getByRole("button", { name: "Retry", exact: true }).first().click();
  await t.page.getByRole("heading", { name: "1 not sent yet" }).waitFor();
  await t.page.getByRole("button", { name: "Sync now" }).click();
  await t.page.getByText("Every transaction is sent.").waitFor();
  await sleep(300);
  const said = await t.page.getByText("Every transaction is sent.").innerText();
  // The run that starts by itself when the connection is back
  await t.page.evaluate((item) => new Promise((done) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const x = q.result.transaction("keyval", "readwrite"), s = x.objectStore("keyval"); s.delete("lastSync"); s.put(item, item.id); x.oncomplete = done; }; }), { ...queue[0], retryCount: 0, lastFailure: undefined, lastError: undefined });
  // The page still says that everything is sent, so first let it see the new item
  await t.page.evaluate(() => window.dispatchEvent(new CustomEvent("syncStatusChanged")));
  await t.page.getByRole("heading", { name: "1 not sent yet" }).waitFor();
  await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
  const alone = await t.page.getByText(/Every transaction is sent. The last one that had to wait went out on/).waitFor({ timeout: 6000 }).then(() => true, () => false);
  check("and after a run that starts by itself", alone && (await kept()).length === 0);
  check("after Retry and Sync now the page says when the last one went out", said.includes("went out on " + new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long" })), said);
  await t.context.close();
}

// What an earlier version kept has text and more fields. And Reports opens with what Settings changed.
async function kept(browser) {
  const t = await open(browser, { kept: ["page:" + UID + ":settings", { profile: { full_name: "Lama", monthly_income: "", savings_target: 2000000, preferred_currency: "IDR" }, snapshots }] });
  check("data kept by the version before is read", (await t.figure()) === "Rp " + digits(INCOME - TARGET));
  await t.page.goto(BASE + "/reports", { waitUntil: "networkidle" });
  await t.page.getByText("of your " + digits(TARGET) + " target").waitFor();
  await t.page.goto(BASE + "/settings", { waitUntil: "networkidle" });
  await t.page.locator("#savings-target").fill("6000000");
  await t.page.keyboard.press("Tab");
  await t.settled(1);
  await t.page.locator(".record").first().click();
  await t.page.locator("#snapshot-amount").fill("260000000");
  await t.page.getByRole("button", { name: "Save", exact: true }).click();
  await t.settled(2);
  await sleep(400);
  // From here on the server does not answer
  await t.context.route((url) => url.hostname.endsWith("supabase.co") || url.pathname.startsWith("/api/"), () => {});
  await t.page.locator('a[href="/reports"]:visible').first().click();
  const target = await t.page.getByText("of your 6.000.000 target").waitFor({ timeout: 4000 }).then(() => true, () => false);
  const assets = await t.page.getByText("260.000.000 invested on 3 Sept").waitFor({ timeout: 2000 }).then(() => true, () => false);
  check("Reports opens with the new target and the new record", target && assets, target + " " + assets);
  await t.context.close();
}

// Two answers that arrive one after the other, both after Log out
async function leaving(browser) {
  const t = await open(browser);
  const kept = () => t.page.evaluate(() => new Promise((done) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const g = q.result.transaction("keyval").objectStore("keyval").getAllKeys(); g.onsuccess = () => done(g.result.filter((k) => String(k).startsWith("page:")).length); }; }));
  const before = await kept();
  t.server.late = 1000;
  await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await t.page.getByRole("button", { name: "Log out", exact: true }).click();
  await t.page.waitForURL("**/auth/login");
  await sleep(2600);
  const after = await kept();
  check("answers that arrive after Log out are not kept", before > 0 && after === 0, before + " > " + after);
  await t.context.close();
}

async function moving(browser) {
  const t = await open(browser, { reduced: false });
  await sleep(1200);
  await t.page.locator("#savings-target").fill("9000000");
  const seen = await t.page.evaluate(() => new Promise((done) => { const at = new Set(), t0 = performance.now(); const look = () => { at.add(Math.round(document.querySelector(".split i").getBoundingClientRect().left)); if (performance.now() - t0 < 900) requestAnimationFrame(look); else done(at.size); }; look(); }));
  const w = await t.words();
  check("with motion the line slides to a typed target", seen > 5 && Math.abs(w.line - (9000000 / INCOME) * w.width) < 2, seen + " positions");
  await t.context.close();
}

async function sizes(browser) {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: "m" + i, user_id: UID, as_of: "2025-0" + (9 - i) + "-01", amount: [987654321, 912345678, 640000000, 512000000, 88000000, 41000000, 9500000, 750000, 0][i] }));
  const all = [[280, 653], [320, 568], [360, 800], [390, 844], [430, 932], [673, 841], [768, 1024], [1024, 768], [1120, 800], [1440, 900], [1920, 1080]];
  for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(async ([width, height]) => {
    const t = await open(browser, { width, height, records: many, email: "nama.pengguna.yang.sangat.panjang.sekali@contoh-perusahaan.example.com", row: { monthly_income: 123456789, savings_target: 45678900 } });
    await t.page.locator(".record").nth(1).click();
    await sleep(350);
    const bad = await t.page.evaluate(() => {
      const main = document.querySelector("main"), out = [], right = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > right) out.push("scrolls sideways");
      for (const e of main.querySelectorAll("button, input:not([type=range])")) { const b = e.getBoundingClientRect(); if (b.width && b.height < 43.5) out.push("low " + e.textContent.trim().slice(0, 20) + " " + Math.round(b.height)); }
      for (const e of main.querySelectorAll("h1, h2, button, label, input, .line span, .amount b, .split b")) { const b = e.getBoundingClientRect(); if (b.width && (b.right > right + 1 || b.left < -1)) out.push("off " + (e.textContent || e.id).slice(0, 20)); if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== "visible" && e.type !== "date") out.push("cut " + (e.id || e.textContent).slice(0, 20)); }
      for (const line of main.querySelectorAll("p.line, .record .line")) { const [a, b] = [...line.children].map((c) => c.getBoundingClientRect()); if (b && a.right > b.left - 2) out.push("overlap " + line.textContent.trim().slice(0, 30)); }
      return [...new Set(out)];
    });
    check(width + "x" + height + ": nothing cut, everything 44px high", bad.length === 0, bad.join("; "));
    if (SHOTS) { await t.page.evaluate(() => document.activeElement?.blur()); await t.page.screenshot({ path: SHOTS + "/settings_" + width + ".png", fullPage: true }); }
    await t.context.close();
  }));
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const warm = await browser.newPage();
  for (const path of ["/", "/settings"]) await warm.goto(BASE + path, { waitUntil: "networkidle" });
  await warm.close();
  const cases = { reading, dragging, typing, invested, offline, fresh, waiting, kept, leaving, moving, beside, sizes };
  const names = Object.keys(cases);
  const run = (name) => cases[name](browser).catch((e) => check(name + " stopped", false, e.message.split("\\n")[0]));
  const chosen = process.env.ONLY ? process.env.ONLY.split(",") : names;
  const some = chosen.filter((name) => name !== "sizes");
  for (let i = 0; i < some.length; i += 3) await Promise.all(some.slice(i, i + 3).map(run));
  if (chosen.includes("sizes")) await run("sizes");
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log(results.filter(Boolean).length + " of " + results.length);
  console.log("ALL OK: " + (results.every(Boolean) && errors.length === 0));
})().catch((e) => { console.log("CRASH", e.message); process.exit(1); });`);
