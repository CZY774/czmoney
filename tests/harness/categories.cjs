// Category list on /transactions: one request on mount, and the form still offers categories offline
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src + `
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: "reduce" });
  await mock(context);
  await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);

  // Registered after mock(), so it runs first. While offline the request is aborted,
  // so the offline path really fails instead of being answered by the mock.
  let offline = false;
  let abortedWhileOffline = 0;
  await context.route((url) => url.href.startsWith(SUPA + "/rest/v1/categories"), async (route) => {
    if (offline) {
      abortedWhileOffline++;
      return route.abort();
    }
    return route.fallback();
  });

  await context.route(BASE + "/api/transactions", async (route) => {
    return json(route, { success: true, data: {} }, 200);
  });

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));

  let phase = "none";
  const categoryRequests = {};
  page.on("request", (r) => {
    const u = new URL(r.url());
    // Month also reads the expense categories for Budgets, ahead of its first visit
    if (u.origin === SUPA && u.pathname === "/rest/v1/categories" && !u.searchParams.has("type")) categoryRequests[phase] = (categoryRequests[phase] || 0) + 1;
  });

  const results = [];
  const check = (name, ok, extra = "") => { results.push(!!ok); console.log(\`\${ok ? "PASS" : "FAIL"} \${name}\${extra ? " " + extra : ""}\`); };
  const sleep = (ms) => page.waitForTimeout(ms);

  // a. Online mount: exactly one categories request
  phase = "mount";
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await sleep(1000);
  const mountCount = categoryRequests.mount || 0;
  console.log("a. categories requests during Month mount (online):", mountCount);
  check("a categories requests on mount == 1", mountCount === 1);

  // The dev server cannot send route chunks offline, so Budgets is opened once online
  phase = "warm";
  await page.locator("nav a", { hasText: "Budgets" }).first().click();
  await page.waitForURL((u) => u.pathname === "/budgets", { timeout: 10000 });
  await sleep(800);
  await page.locator("nav a", { hasText: "Month" }).first().click();
  await page.waitForURL((u) => u.pathname === "/", { timeout: 10000 });
  await sleep(800);

  // b. Offline, with the categories network path failing
  offline = true;
  await context.setOffline(true);
  await sleep(800);
  const abortedBefore = abortedWhileOffline;
  const probe = await page.evaluate(async (u) => {
    try { await fetch(u); return "ok"; } catch (e) { return "failed: " + e.message; }
  }, SUPA + "/rest/v1/categories?select=*");
  const probeAborted = abortedWhileOffline > abortedBefore;
  console.log("b. direct categories fetch while offline:", probe, "| aborted by route:", probeAborted);
  check("b categories network path aborted offline", probeAborted && probe.startsWith("failed"));

  // c. Client-side navigate away, then "+" remounts Month offline
  phase = "remount";
  const abortedAtRemount = abortedWhileOffline;
  await page.locator("nav a", { hasText: "Budgets" }).first().click();
  await page.waitForURL((u) => u.pathname === "/budgets", { timeout: 10000 });
  await sleep(800);
  await page.locator('a[aria-label="Add transaction"]').first().click();
  await page.locator("#txn-amount").waitFor({ state: "visible", timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll("input[name=txn-category]").length > 1, null, { timeout: 4000 }).catch(() => {});
  const options = await page.$$eval("input[name=txn-category]", (os) => os.map((o) => ({ value: o.value, label: o.parentElement.textContent.trim() })));
  console.log("c. categories offline:", JSON.stringify(options.map((o) => o.label)));
  const expenseNames = ["Food & Drink", "Transport", "Shopping", "Bills & Utilities", "Entertainment", "Healthcare", "Personal Care", "Education", "Other"];
  const hasAllExpense = expenseNames.every((n) => options.some((o) => o.label === n));
  check("c options include the fixture expense categories", hasAllExpense);
  console.log("   categories requests while offline (page + form):", categoryRequests.remount || 0, "| aborted:", abortedWhileOffline - abortedAtRemount);

  // d. Pick Food & Drink (c3), submit offline, then go online and watch the sync POST
  const pickId = options.some((o) => o.value === "c3") ? "c3" : "";
  await page.locator("label:has(input[name=txn-category][value=" + JSON.stringify(pickId) + "])").click();
  await page.locator("#txn-amount").fill("12345");
  await page.locator("#txn-description").fill("Harness category item");
  const savedFrom = await toastMark(page);
  await page.locator("form:has(#txn-amount) button[type=submit]").click();
  await toastLogged(page, "Saved on this device", { timeout: 8000, from: savedFrom });

  phase = "sync";
  offline = false;
  const postPromise = page.waitForRequest((r) => r.url().includes("/api/transactions") && r.method() === "POST", { timeout: 15000 }).catch(() => null);
  await context.setOffline(false);
  const post = await postPromise;
  await sleep(500);
  const postedCategory = post ? post.postDataJSON().category_id : "no POST";
  console.log("d. sync POST category_id:", JSON.stringify(postedCategory), "(picked:", JSON.stringify(pickId || null) + ")");
  check("d synced POST carries the picked category_id", post && postedCategory === "c3");

  console.log("pageerrors:", JSON.stringify(errors));
  console.log("ALL OK:", results.every(Boolean) && errors.length === 0);
  await browser.close();
})();`);
