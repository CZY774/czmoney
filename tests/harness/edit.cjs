// Edit right after add: the new row must carry the server id, so the first Edit sends PUT with it.
// a: POST answers at once. b: POST answers after 3s (longer than the old 2s listener).
// Usage: node edit.cjs   (the dev server must be running on :5173)
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];

async function main() {
  const browser = await chromium.launch({ executablePath: EXE });
  const results = [];
  const check = (name, ok, extra = "") => {
    results.push(!!ok);
    console.log((ok ? "PASS " : "FAIL ") + name + (extra ? " " + extra : ""));
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const allErrors = [];

  async function run(label, postDelay) {
    const context = await browser.newContext({ viewport: { width: 1365, height: 901 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await mock(context);
    const puts = [];
    let serverId = null;
    // The page reads the month again after a save, so the read has to hold the saved row
    let saved = null;
    await context.route(SUPA + "/rest/v1/transactions**", (route) => (saved && route.request().method() === "GET" ? json(route, [saved, ...transactions]) : route.fallback()));
    // Registered after mock(), so it answers first
    await context.route(BASE + "/api/transactions", async (route) => {
      const req = route.request();
      const b = JSON.parse(req.postData() || "{}");
      if (req.method() === "POST") {
        await sleep(postDelay);
        serverId = "11111111-2222-4333-8444-" + String(Date.now()).slice(-12).padStart(12, "0");
        saved = { id: serverId, user_id: UID, txn_date: b.txn_date, type: b.type, amount: b.amount, description: b.description, category_id: b.category_id || null, created_at: new Date().toISOString() };
        return json(route, { data: saved }, 200);
      }
      if (req.method() === "PUT") {
        puts.push(b);
        if (b.id !== serverId) return json(route, { error: "Transaction not found" }, 404);
        return json(route, { data: { ...b } }, 200);
      }
      return route.continue();
    });
    await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(500);

    const desc = "edit check " + label;
    await page.locator('a[aria-label="Add transaction"]').first().click();
    await page.locator("#txn-amount").fill("1");
    await page.locator("#txn-description").fill(desc);
    await page.locator('[aria-labelledby="txn-form-title"] button[type="submit"]').click();
    // Wait past the POST answer, then a little more for the swap
    await sleep(postDelay + 800);

    const row = page.locator("li", { hasText: desc });
    check(label + " one row for the new transaction", (await row.count()) === 1, "count=" + (await row.count()));
    const from = await toastMark(page);
    await row.getByRole("button").first().click();
    // At this width the row opens the form itself, unless it is still being saved
    const edit = row.getByRole("button", { name: "Edit", exact: true });
    const form = page.locator('[aria-labelledby="txn-form-title"]');
    await edit.or(form).first().waitFor();
    if (await edit.count()) await edit.click();
    await page.locator("#txn-amount").fill("2");
    await page.locator('[aria-labelledby="txn-form-title"] button[type="submit"]').click();
    await sleep(1000);

    check(label + " one PUT sent", puts.length === 1, "puts=" + puts.length);
    check(label + " PUT carries the server id", puts[0] && puts[0].id === serverId, "sent=" + (puts[0] && puts[0].id) + " server=" + serverId);
    const failed = await toastLoggedCount(page, "Failed to save", { from });
    check(label + " no 'Failed to save' toast", failed === 0, "failed=" + failed);
    allErrors.push(...errors);
    await context.close();
  }

  await run("a", 0);
  await run("b", 3000);

  console.log("pageerrors:", JSON.stringify(allErrors));
  console.log("ALL OK: " + (results.every(Boolean) && allErrors.length === 0));
  await browser.close();
}

eval(src + "\n(" + main.toString() + ")();");
