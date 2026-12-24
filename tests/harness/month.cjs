// The Month page: calendar, list filters, delete, and the offline copy of each month.
// The mock here keeps state: a saved, edited or deleted transaction shows up in later reads.
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0].replace("const outDir = process.argv[2];", 'const outDir = "out3";');

async function main() {
  const browser = await chromium.launch({ executablePath: EXE });
  const results = [];
  const errors = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const monthKey = (back) => ym(new Date(now.getFullYear(), now.getMonth() - back, 1));
  const monthName = (back) => new Date(now.getFullYear(), now.getMonth() - back, 1).toLocaleDateString("en-GB", { month: "long" });
  const last = monthKey(1);
  const lastMonthRows = [
    { id: "p1", user_id: UID, txn_date: last + "-03", category_id: "c4", type: "expense", amount: 70000, description: "Kereta bulan lalu", created_at: last + "-03T10:00:00Z", categories: { name: "Transport" } },
    { id: "p2", user_id: UID, txn_date: last + "-09", category_id: "c1", type: "income", amount: 500000, description: "Bonus bulan lalu", created_at: last + "-09T10:00:00Z", categories: { name: "Salary" } },
  ];

  async function newCase(name, options = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: options.reducedMotion || "reduce" });
    await mock(context);
    const api = { rows: [...transactions, ...lastMonthRows].map((t) => ({ ...t })), readDelay: 0, reads: 0, failDelete: false, writes: [] };
    await context.route(SUPA + "/rest/v1/transactions**", async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== "GET") return route.fallback();
      api.reads++;
      const range = url.searchParams.getAll("txn_date");
      // Taken before the delay, like a database that answered before a later write
      const rows = api.rows.filter((t) => t.user_id === (url.searchParams.get("user_id") || "").slice(3) && range.every((r) => (r.startsWith("gte") ? t.txn_date >= r.slice(4) : t.txn_date <= r.slice(4)))).map((t) => ({ ...t }));
      await sleep(api.readDelay);
      return json(route, rows).catch(() => {});
    });
    await context.route(BASE + "/api/transactions", async (route) => {
      const method = route.request().method();
      const body = route.request().postDataJSON();
      api.writes.push(method);
      if (method === "DELETE") {
        if (api.failDelete) return json(route, { error: "test" }, 500);
        api.rows = api.rows.filter((t) => t.id !== body.id);
        return json(route, { success: true });
      }
      const old = api.rows.find((t) => t.id === body.id);
      const row = { ...old, user_id: UID, txn_date: body.txn_date, type: body.type, amount: body.amount, description: body.description, category_id: body.category_id || null, id: old ? old.id : "new-" + Date.now(), created_at: old ? old.created_at : new Date().toISOString() };
      const { categories: _joined, ...answer } = row;
      api.rows = [...api.rows.filter((t) => t.id !== row.id), { ...row, categories: row.category_id ? { name: catName[row.category_id] } : null }];
      return json(route, { data: answer });
    });
    const login = options.session || session;
    await context.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem("seeded")) { localStorage.setItem(k, v); sessionStorage.setItem("seeded", "1"); } localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(login)]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.setDefaultNavigationTimeout(30000);
    page.on("pageerror", (e) => errors.push(name + ": " + String(e.message).slice(0, 160)));
    const t = {
      api, context, page,
      open: async (path = "/") => { await page.goto(BASE + path, { waitUntil: "networkidle" }); await page.locator(".calendar.ready").waitFor(); await sleep(500); },
      figure: () => page.locator('section[aria-label] .sr-only').first().innerText(),
      rows: () => page.locator('section[aria-label="Transactions"] li').count(),
      day: (n, back = 0) => page.getByRole("button", { name: new RegExp("^" + n + " " + monthName(back)) }),
      keys: () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { if (!q.result.objectStoreNames.contains("keyval")) return r([]); const k = q.result.transaction("keyval").objectStore("keyval").getAllKeys(); k.onsuccess = () => r(k.result.map(String)); }; })),
      add: async (amount, description) => {
        await page.locator('a[aria-label="Add transaction"]').click();
        await page.locator("#txn-amount").fill(String(amount));
        await page.locator("#txn-description").fill(description);
        await page.locator("form:has(#txn-amount) button[type=submit]").click();
        await sleep(700);
      },
      check: (label, ok, extra = "") => { results.push(!!ok); console.log((ok ? "PASS " : "FAIL ") + name + " " + label + (extra !== "" ? " " + extra : "")); },
    };
    return t;
  }

  const rp = (n) => (n < 0 ? "minus " : "") + "Rp " + Math.abs(n).toLocaleString("id-ID");
  const sum = (list, type) => list.filter((t) => t.type === type).reduce((s, t) => s + t.amount, 0);
  const balanceNow = sum(transactions, "income") - sum(transactions, "expense");
  const spentOn = (date) => sum(transactions.filter((t) => t.txn_date === date), "expense");
  // A past day with an expense, and the calendar day after it
  const target = transactions.find((t) => t.type === "expense" && Number(t.txn_date.slice(8)) > 1);
  const targetDay = Number(target.txn_date.slice(8));

  async function calendar() {
    const t = await newCase("calendar");
    await t.open();
    t.check("figure is the balance", (await t.figure()) === rp(balanceNow), await t.figure());
    await t.day(targetDay).click();
    await sleep(200);
    t.check("tap: figure is what that day cost", (await t.figure()) === rp(spentOn(target.txn_date)), await t.figure());
    t.check("tap: list holds that day only", (await t.rows()) === transactions.filter((x) => x.txn_date === target.txn_date).length, await t.rows());
    await t.day(targetDay).click();
    await sleep(200);
    t.check("second tap: whole month again", (await t.figure()) === rp(balanceNow) && (await t.rows()) === transactions.length);

    // Sideways drag moves the selection, a vertical one does not
    const from = await t.day(7).boundingBox();
    const cdp = await t.context.newCDPSession(t.page);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", from.x + 10, from.y + 20);
    for (let i = 1; i <= 12; i++) await touch("touchMove", from.x + 10 + i * 12, from.y + 20);
    const during = await t.page.locator('.calendar [aria-pressed="true"]').count();
    await touch("touchEnd");
    await sleep(200);
    const after = await t.page.locator('.calendar [aria-pressed="true"]').count();
    t.check("drag selects a day and keeps it after the finger lifts", during === 1 && after === 1);
    await t.page.keyboard.press("Tab");
    await t.page.getByRole("button", { name: "Whole month" }).click();

    await t.day(10).focus();
    await t.page.keyboard.press("ArrowDown");
    await sleep(100);
    const pressed = () => t.page.locator('.calendar [aria-pressed="true"]').getAttribute("aria-label");
    const down = await pressed();
    await t.page.keyboard.press("ArrowLeft");
    await sleep(100);
    const left = await pressed();
    await t.page.keyboard.press("Escape");
    await sleep(100);
    t.check("arrow keys move, Escape clears", down.startsWith("17 ") && left.startsWith("16 ") && (await t.page.locator('.calendar [aria-pressed="true"]').count()) === 0, down.split(",")[0] + ", " + left.split(",")[0]);
    await t.context.close();
  }

  async function list() {
    const t = await newCase("list");
    await t.open();
    const search = t.page.locator("#month-search");
    const filter = t.page.locator("#month-filter");
    await search.fill("kopi");
    t.check("search by description", (await t.rows()) === 1, await t.rows());
    await search.fill("transport");
    t.check("search by category name", (await t.rows()) === 2, await t.rows());
    t.check("filters leave the figure alone", (await t.figure()) === rp(balanceNow));
    await search.fill("");
    await filter.selectOption("type:income");
    t.check("filter by type", (await t.rows()) === 2, await t.rows());
    await filter.selectOption("category:Food & Drink");
    t.check("filter by category", (await t.rows()) === 3, await t.rows());
    await search.fill("zzz");
    t.check("no match says so", await t.page.getByText("Nothing matches.").isVisible());
    await search.fill("");
    await filter.selectOption("");

    // Asking first: the second half of a double click, Keep and Escape delete nothing
    const ask = t.page.getByRole("button", { name: "Delete", exact: true });
    const sure = t.page.getByRole("button", { name: "Delete Sepatu" });
    await t.page.getByRole("button", { name: /^Sepatu/ }).click();
    const at = await ask.boundingBox();
    await t.page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2);
    await sleep(300);
    t.check("a double click on Delete only asks", (await sure.isVisible()) && (await t.rows()) === transactions.length && !t.api.writes.length);
    const box = await sure.evaluate((el) => { const a = el.getBoundingClientRect(), b = el.nextElementSibling.getBoundingClientRect(), r = el.closest("li").getBoundingClientRect(); return { gap: b.left - a.right, end: r.right - b.right, heights: [a.height, b.height] }; });
    t.check("Delete and Keep fill the row", box.gap >= 16 && Math.abs(box.end) < 1.5 && Math.min(...box.heights) >= 44, JSON.stringify(box));
    await sleep(200);
    await t.page.getByRole("button", { name: "Keep Sepatu" }).click();
    const back = () => t.page.evaluate(() => document.activeElement.textContent);
    t.check("Keep goes back to Edit and Delete", (await ask.isVisible()) && (await back()) === "Delete", await back());
    await t.page.keyboard.press("Enter");
    await sleep(200);
    const first = await t.page.evaluate(() => document.activeElement.getAttribute("aria-label"));
    await t.page.keyboard.press("Escape");
    await sleep(200);
    t.check("from the keyboard Keep comes first and Escape keeps", first === "Keep Sepatu" && (await ask.isVisible()) && !t.api.writes.length, first);
    await t.page.getByRole("button", { name: /^Sepatu/ }).click();

    const remove = async () => {
      await t.page.getByRole("button", { name: /^Sepatu/ }).click();
      await t.page.getByRole("button", { name: "Delete", exact: true }).click();
      await sleep(450); // sooner is the second half of a double click
      await t.page.getByRole("button", { name: "Delete Sepatu" }).click();
      await sleep(900);
    };
    t.api.failDelete = true;
    await remove();
    t.check("rejected delete: row and figure come back", (await t.rows()) === transactions.length && (await t.figure()) === rp(balanceNow));
    t.api.failDelete = false;
    // The error stays for 8 seconds and lies over Delete
    await t.page.locator(".toast").click();
    await t.page.getByRole("button", { name: /^Sepatu/ }).click();
    await remove();
    t.check("delete: row gone, figure follows", (await t.rows()) === transactions.length - 1 && (await t.figure()) === rp(balanceNow + 459000), await t.figure());

    // Editing the date to last month takes the row out of this one
    await t.page.getByRole("button", { name: /^Bioskop/ }).click();
    await t.page.getByRole("button", { name: "Edit", exact: true }).click();
    await t.page.locator('form:has(#txn-amount) input[type="date"]').fill(monthKey(1) + "-11");
    await t.page.locator("form:has(#txn-amount) button[type=submit]").click();
    await sleep(900);
    const here = await t.page.getByRole("button", { name: /^Bioskop/ }).count();
    await t.page.getByRole("button", { name: "Previous month" }).click();
    await sleep(700);
    t.check("edit across months moves the row", here === 0 && (await t.page.getByRole("button", { name: /^Bioskop/ }).count()) === 1 && (await t.rows()) === 3);
    await t.context.close();
  }

  async function offline() {
    const t = await newCase("offline");
    await t.open();
    await t.page.getByRole("button", { name: "Previous month" }).click();
    await sleep(700);
    await t.page.getByRole("button", { name: "Next month" }).click();
    await sleep(700);
    await t.context.setOffline(true);
    await sleep(300);
    await t.page.getByRole("button", { name: "Previous month" }).click();
    await sleep(400);
    t.check("a month seen before shows its own rows", (await t.rows()) === 2 && (await t.figure()) === rp(430000), "rows=" + (await t.rows()) + " " + (await t.figure()));
    await t.page.getByRole("button", { name: "Previous month" }).click();
    await sleep(400);
    t.check("a month never seen says so instead of showing another one", (await t.page.getByText("is not saved on this device").isVisible()) && (await t.rows()) === 0);
    await t.page.getByRole("button", { name: "Next month" }).click();
    await t.page.getByRole("button", { name: "Next month" }).click();
    await sleep(400);

    await t.add(1000000, "Offline item");
    t.check("a queued expense counts in the balance", (await t.figure()) === rp(balanceNow - 1000000), await t.figure());
    t.check("it is listed once, marked Not synced", (await t.rows()) === transactions.length + 1 && (await t.page.getByText("Not synced", { exact: true }).count()) === 1);

    await t.context.setOffline(false);
    await toastLogged(t.page, "1 transaction synced", { timeout: 8000 });
    await sleep(900);
    t.check("after the sync: one row, same balance, no label", (await t.page.getByRole("button", { name: /^Offline item/ }).count()) === 1 && (await t.figure()) === rp(balanceNow - 1000000) && (await t.page.getByText("Not synced", { exact: true }).count()) === 0);
    const stored = await t.page.evaluate((key) => new Promise((r) => { const q = indexedDB.open("keyval-store"); q.onsuccess = () => { const g = q.result.transaction("keyval").objectStore("keyval").get(key); g.onsuccess = () => r((g.result || []).map((x) => x.description)); }; }), "month:" + UID + ":" + thisMonth);
    t.check("the stored month has the synced row", stored.filter((d) => d === "Offline item").length === 1, "rows=" + stored.length);
    await t.context.close();
  }

  async function signOut() {
    const t = await newCase("sign-out");
    await t.open();
    await t.context.setOffline(true);
    await t.add(5000, "Queued before leaving");
    await t.context.route(BASE + "/api/transactions", (route) => json(route, { error: "test" }, 500));
    await t.context.setOffline(false);
    await sleep(1200);
    const before = await t.keys();
    await t.page.locator('a[aria-label="Settings"]').first().click();
    await t.page.getByRole("button", { name: "Log out", exact: true }).click();
    await t.page.waitForURL((u) => u.pathname === "/auth/login");
    await sleep(600);
    const after = await t.keys();
    t.check("stored months are deleted", before.some((k) => k.startsWith("month:")) && !after.some((k) => /^(month:|targets:|cached_)/.test(k)), JSON.stringify(after.map((k) => k.replace(/[0-9a-z-]{20,}/, "<id>"))));
    t.check("the offline queue is kept", after.some((k) => k.startsWith("pending_")));
    await t.context.close();
  }

  // Rows of one account never show for another, even if the first never signed out
  async function twoAccounts() {
    const t = await newCase("two accounts");
    await t.open();
    const OTHER = "00000000-0000-4000-8000-000000000002";
    const other = { ...session, access_token: b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ sub: OTHER, exp, role: "authenticated", aud: "authenticated" }) + ".sig", user: { ...session.user, id: OTHER } };
    await t.context.route(SUPA + "/rest/v1/transactions**", (route) => route.abort());
    await t.page.evaluate(([k, v]) => localStorage.setItem(k, v), [STORAGE_KEY, JSON.stringify(other)]);
    await t.page.reload({ waitUntil: "networkidle" });
    await sleep(900);
    t.check("the other account sees none of the rows", (await t.rows()) === 0 && (await t.page.getByText("is not saved on this device").isVisible()));
    await t.context.close();
  }

  async function race() {
    const t = await newCase("race");
    await t.open();
    // A read that began before the save answers after it, without the new row
    t.api.readDelay = 1500;
    await t.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await sleep(100);
    await t.page.locator('a[aria-label="Add transaction"]').click();
    await t.page.locator("#txn-amount").fill("77000");
    await t.page.locator("#txn-description").fill("Race item");
    await t.page.locator("form:has(#txn-amount) button[type=submit]").click();
    let lowest = 9;
    let highest = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      const n = await t.page.getByRole("button", { name: /^Race item/ }).count();
      lowest = Math.min(lowest, n);
      highest = Math.max(highest, n);
    }
    t.check("a late read never hides or doubles the new row", lowest === 1 && highest === 1, "between " + lowest + " and " + highest);
    await t.context.close();
  }

  async function links() {
    const t = await newCase("links");
    await t.open("/transactions");
    t.check("/transactions lands on Month", new URL(t.page.url()).pathname === "/");
    await t.page.locator("nav a", { hasText: "Budgets" }).click();
    await t.page.waitForURL((u) => u.pathname === "/budgets");
    await t.page.locator('a[aria-label="Add transaction"]').click();
    await t.page.locator("#txn-amount").waitFor();
    t.check("+ opens the form on Month", new URL(t.page.url()).pathname === "/");
    await t.context.close();
  }

  async function motionLoads() {
    for (const reducedMotion of ["reduce", "no-preference"]) {
      const t = await newCase("motion " + reducedMotion, { reducedMotion });
      await t.open();
      await t.day(targetDay).click();
      await sleep(150);
      const lines = await t.page.locator(".line").count();
      await sleep(900);
      t.check(reducedMotion === "reduce" ? "digits change at once" : "digits roll, then one line is left", lines === (reducedMotion === "reduce" ? 1 : 2) && (await t.page.locator(".line").count()) === 1, "lines=" + lines);
      await t.context.close();
    }
  }

  await Promise.all([calendar(), list(), offline(), signOut()]);
  await Promise.all([twoAccounts(), race(), links(), motionLoads()]);
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log("ALL OK: " + (results.length > 0 && results.every(Boolean) && errors.length === 0));
}

eval(src + "\n(" + main.toString() + ")().catch((e) => { console.log('CRASH', e.message); process.exit(1); });");
