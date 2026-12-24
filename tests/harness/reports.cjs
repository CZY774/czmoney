// The Reports page against the year in form.cjs. Pass a folder for screenshots.
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src.replace('const outDir = process.argv[2];', 'const outDir = process.argv[2] || "out3";') + `
const { mkdirSync, readFileSync } = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [], errors = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log((ok ? "ok   " : "FAIL ") + name + (extra === "" ? "" : "  [" + extra + "]")); };
const digits = (n) => Math.round(n).toLocaleString("id-ID");
const SHOTS = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const monthsBack = (n) => ym(new Date(now.getFullYear(), now.getMonth() - n, 1));
const nameOf = (key) => new Date(key + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long" });
const YEAR = yearUpTo();
const spentIn = (key, category, year = YEAR) => year.categories.filter((c) => !category || c.name === category).reduce((sum, c) => sum + c.amounts[year.months.indexOf(key)], 0);

async function open(browser, { width = 390, height = 844, reduced = true, year = yearUpTo, rows = [], fail = false, summary = null } = {}) {
  const phone = width < 1000;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: reduced ? "reduce" : "no-preference", acceptDownloads: true });
  await mock(context);
  const server = { years: [], summaries: [], written: 0, fail, delay: () => 0, summary };
  await context.route((url) => url.pathname === "/api/reports/category-trends", async (route) => {
    const end = new URL(route.request().url()).searchParams.get("month");
    server.years.push(end);
    await sleep(server.delay(end));
    return server.fail ? json(route, { error: "nope" }, 500) : json(route, { success: true, data: year(end) });
  });
  await context.route((url) => url.pathname === "/api/ai-summary", async (route) => {
    if (route.request().method() === "POST") {
      server.written++;
      await sleep(400);
      return server.fail ? json(route, { error: "Too many summaries" }, 429) : json(route, { summary: "Written again.", generated_at: now.toISOString() });
    }
    server.summaries.push(new URL(route.request().url()).searchParams.get("month"));
    // Only this month has a saved one
    if (server.summaries.at(-1) !== thisMonth && !server.summary) return json(route, { summary: null, transaction_count: 9 });
    return server.summary ? json(route, server.summary) : route.fallback();
  });
  if (rows.length) await context.route((url) => url.pathname === "/rest/v1/transactions", (route) => (route.request().method() === "GET" ? json(route, rows) : route.fallback()));
  await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(width + ": " + e.message));
  const t = { page, context, server };
  t.figure = () => page.locator(".figure .sr-only").textContent();
  t.title = async () => (await page.locator("h1").innerText()).replace(/\\s+/g, " ").replace("Reports, ", "").trim();
  t.say = async () => (await page.locator(".say").innerText()).replace(/\\s+/g, " ").trim();
  t.note = async () => (await page.locator("section .caption").nth(1).innerText()).replace(/\\s+/g, " ").trim();
  t.letter = (key) => page.locator(".letters button").nth(YEAR.months.indexOf(key));
  t.category = (name) => page.locator("button.category").filter({ has: page.locator("b", { hasText: new RegExp("^" + name.replace(/[^\\w ]/g, "\\\\$&") + "$") }) });
  t.list = () => page.locator("button.category").evaluateAll((all) => all.map((b) => [...b.children].map((c) => c.textContent.trim())));
  // Height of every letter as a share of the tallest one
  t.heights = () => page.evaluate(() => { const h = [...document.querySelectorAll(".letters b")].map((b) => b.getBoundingClientRect().height); return h.map((x) => x / Math.max(...h)); });
  t.chosen = () => page.locator('.letters [aria-pressed="true"]').evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")).join());
  await page.goto(BASE + "/reports", { waitUntil: "networkidle" });
  await page.locator(".letters.ready").waitFor({ timeout: 15000 }).catch(() => {});
  await sleep(300);
  return t;
}

const like = (heights, values) => { const top = Math.max(...values); return heights.every((h, i) => Math.abs(h - values[i] / top) < 0.03); };

async function reading(browser) {
  const t = await open(browser);
  const all = spentIn(thisMonth), income = YEAR.income[11];
  check("the figure is what this month cost, with one request for the year", (await t.figure()) === "Rp " + digits(all) && t.server.years.join() === thisMonth, (await t.figure()) + ", " + t.server.years);
  check("the letters are as tall as their months", like(await t.heights(), YEAR.months.map((m) => spentIn(m))), (await t.heights()).map((h) => h.toFixed(2)).join(" "));
  check("this month is the chosen letter", (await t.chosen()) === nameOf(thisMonth) + " " + now.getFullYear() + ", Rp " + digits(all), await t.chosen());
  const over = YEAR.months.slice(0, 11).map((m) => spentIn(m)).sort((a, b) => a - b), usual = over[5];
  const off = Math.round((all / usual - 1) * 100);
  check("the usual month is the middle one, not the average", (await t.note()) === (off > 0 ? off + "% above your usual Rp " + digits(usual) : "Your usual month is Rp " + digits(usual)), await t.note());
  const kept = Math.round((1 - all / income) * 100);
  const list = await t.list();
  check("the sentence has the income, what is left and the largest category", (await t.say()) === nameOf(thisMonth) + " kept " + kept + "% of its Rp " + digits(income) + " income so far, Rp " + digits(income - all) + ". " + list[1][0] + " took the most, Rp " + list[1][1] + ".", await t.say());
  const amounts = list.slice(1).map((r) => Number(r[1].replace(/\\D/g, "")));
  check("the categories add up, largest first, rows without a category included", list[0][0] === "Everything" && amounts.reduce((a, b) => a + b, 0) === all && amounts.every((a, i) => !i || a <= amounts[i - 1]) && list.some((r) => r[0] === "No Category" && r[2] === "<1%"), JSON.stringify(list.slice(-2)));
  check("Insights, Targets and the summary are there", (await t.page.getByText("Transport is steady").count()) === 1 && (await t.page.getByText("Saved this month").count()) === 1 && (await t.page.getByText("Pengeluaran bulan ini").count()) === 1);
  await t.context.close();
}

async function choosing(browser) {
  const t = await open(browser);
  const march = YEAR.months.find((m) => m.endsWith("-03") && m !== thisMonth);
  t.server.summaries.length = 0;
  await t.letter(march).click();
  await sleep(700);
  check("a tap chooses a month without asking for the year again", (await t.title()) === "March " + march.slice(0, 4) && (await t.figure()) === "Rp " + digits(spentIn(march)) && t.server.years.length === 1 && t.server.summaries.join() === march, (await t.title()) + ", " + (await t.figure()) + ", summaries " + t.server.summaries);
  check("a month without a summary offers to write one and does not do it by itself", (await t.page.getByRole("button", { name: "Generate" }).isVisible()) && (await t.page.getByText("A few sentences about where March went").isVisible()) && t.server.written === 0);
  check("a month that cost more than it brought in says so", (await t.say()).startsWith("March cost Rp " + digits(spentIn(march) - 15750000) + " more than its Rp 15.750.000 income."), await t.say());
  check("a past month has no Insights and no Targets", (await t.page.getByText("Transport is steady").count()) === 0 && (await t.page.getByText("4% rule target").count()) === 0);

  // A finger from the first letter to the last
  const cdp = await t.context.newCDPSession(t.page);
  const box = await t.page.locator(".letters").boundingBox();
  const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: box.y + 60 }] });
  t.server.summaries.length = 0;
  const seen = [];
  await touch("touchStart", box.x + 4);
  for (let x = 14; x < box.width; x += 12) { await touch("touchMove", box.x + x); seen.push(await t.figure()); }
  await touch("touchEnd");
  await sleep(700);
  check("a finger goes through all months and stays on the last", new Set(seen).size === new Set(YEAR.months.map((m) => spentIn(m))).size && (await t.title()).startsWith(nameOf(thisMonth)), new Set(seen).size + " figures");
  check("the summary is asked for once, after letting go", t.server.summaries.join() === thisMonth && t.server.years.length === 1, t.server.summaries.join() + ", years " + t.server.years.length);

  await t.letter(thisMonth).focus();
  await t.page.keyboard.press("ArrowLeft");
  await t.page.keyboard.press("ArrowLeft");
  check("arrow keys move the choice and the focus", (await t.chosen()).startsWith(nameOf(monthsBack(2))) && (await t.page.evaluate(() => document.activeElement.getAttribute("aria-pressed"))) === "true", await t.chosen());
  await t.context.close();
}

async function categories(browser) {
  const t = await open(browser);
  await t.category("Transport").scrollIntoViewIfNeeded();
  await t.page.evaluate(() => window.scrollBy(0, 200));
  await t.category("Transport").click();
  await sleep(300);
  check("a category fills the figure and comes back to it", (await t.figure()) === "Rp " + digits(spentIn(thisMonth, "Transport")) && (await t.page.getByText("Transport in " + nameOf(thisMonth) + ", in Rp").isVisible()) && (await t.page.evaluate(() => scrollY)) === 0, await t.figure());
  check("the letters are the year of that category", like(await t.heights(), YEAR.months.map((m) => spentIn(m, "Transport"))));
  check("the sentence is about it", (await t.say()) === "Transport was " + Math.round((spentIn(thisMonth, "Transport") / spentIn(thisMonth)) * 100) + "% of what " + nameOf(thisMonth) + " cost.", await t.say());
  await t.letter(monthsBack(1)).click();
  check("it stays chosen in another month", (await t.figure()) === "Rp " + digits(spentIn(monthsBack(1), "Transport")) && (await t.category("Transport").getAttribute("aria-pressed")) === "true");
  await t.category("Transport").click();
  check("a second tap shows everything again", (await t.figure()) === "Rp " + digits(spentIn(monthsBack(1))) && (await t.category("Everything").getAttribute("aria-pressed")) === "true");
  await t.letter(thisMonth).click();
  await t.category("No Category").click();
  await t.letter(monthsBack(1)).click();
  check("a category with nothing in a month stays in the list at 0", (await t.figure()) === "Rp 0" && (await t.list()).some((r) => r[0] === "No Category" && r[1] === "0") && (await t.say()).startsWith("Nothing went to No Category"), await t.say());
  await t.context.close();
}

async function years(browser) {
  const t = await open(browser);
  const before = monthsBack(12);
  await t.letter(YEAR.months[0]).click();
  await t.page.getByRole("button", { name: "Previous month" }).click();
  await sleep(700);
  const older = yearUpTo(before);
  check("one month before the first letter is the year before", (await t.title()) === nameOf(before) + " " + before.slice(0, 4) && t.server.years.join() === thisMonth + "," + before && (await t.figure()) === "Rp " + digits(spentIn(before, "", older)), (await t.title()) + ", " + t.server.years);
  await t.page.getByRole("button", { name: "Next month" }).click();
  await sleep(700);
  check("and back", (await t.title()) === nameOf(YEAR.months[0]) + " " + YEAR.months[0].slice(0, 4) && (await t.figure()) === "Rp " + digits(spentIn(YEAR.months[0])));

  // The slow answer of another year must not land on this one
  t.server.delay = (end) => (end === thisMonth ? 0 : 900);
  await t.page.locator("#month-pick").fill(monthsBack(30));
  await sleep(100);
  await t.page.locator("#month-pick").fill(monthsBack(3));
  await sleep(1500);
  check("a late answer for another year is dropped", (await t.figure()) === "Rp " + digits(spentIn(monthsBack(3))) && (await t.page.locator(".letters button").first().getAttribute("aria-label")).includes(YEAR.months[0].slice(0, 4)), (await t.title()) + ", " + (await t.figure()));
  await t.page.locator("#month-pick").fill(monthsBack(30));
  await sleep(1500);
  check("the month picker reaches older years", (await t.title()).startsWith(nameOf(monthsBack(30))) && /[1-9]/.test(await t.figure()), (await t.title()) + ", " + (await t.figure()));
  await t.context.close();
}

// From 1024px: the mouse asks, a click chooses
async function beside(browser) {
  const t = await open(browser, { width: 1440, height: 900 });
  const caption = () => t.page.locator(".figures > .caption").first().innerText();
  const all = await t.figure(), march = YEAR.months.find((m) => m.endsWith("-03") && m !== thisMonth);
  t.server.summaries.length = 0;
  await t.letter(march).hover();
  await sleep(200);
  check("the mouse on a letter: that month in the figure, the chosen month stays", (await t.figure()) === "Rp " + digits(spentIn(march)) && (await caption()).includes("Spent in March") && (await t.say()).startsWith("March cost") && (await t.title()).startsWith(nameOf(thisMonth)) && (await t.chosen()).startsWith(nameOf(thisMonth)), (await t.figure()) + " " + (await caption()));
  await t.category("Transport").hover();
  await sleep(500);
  check("the mouse on a category: its figure and its year", (await t.figure()) === "Rp " + digits(spentIn(thisMonth, "Transport")) && like(await t.heights(), YEAR.months.map((m) => spentIn(m, "Transport"))) && (await t.category("Transport").getAttribute("aria-pressed")) === "false", await t.figure());
  await t.page.mouse.move(5, 5);
  await sleep(500);
  check("away again: what was chosen, and nothing was asked for", (await t.figure()) === all && (await caption()).includes("Spent in " + nameOf(thisMonth)) && t.server.summaries.length === 0 && t.server.years.length === 1);
  await t.category("Transport").click();
  await t.page.mouse.move(5, 5);
  await sleep(300);
  check("a click keeps the category", (await t.figure()) === "Rp " + digits(spentIn(thisMonth, "Transport")));
  const box = await t.page.evaluate(() => { const at = (q) => document.querySelector(q).getBoundingClientRect(); return { beside: at(".category").left > at(".letters").right, down: document.documentElement.scrollHeight - innerHeight, letters: Math.round(at(".letters").height), below: at(".say").bottom <= innerHeight }; });
  check("the categories stand beside the year, on one screen", box.beside && box.down <= 0 && box.below && box.letters > 250, JSON.stringify(box));
  await t.context.close();
}

async function noIncome(browser) {
  const only = transactions.filter((x) => x.type === "expense");
  const t = await open(browser, { rows: only, year: (end) => ({ ...yearUpTo(end), income: Array(12).fill(0) }) });
  check("without income nothing is said about income", (await t.say()) === "Education took the most, Rp 2.750.000." && (await t.page.getByText("Saved this month").count()) === 0 && (await t.page.getByText("Spent this year").count()) === 1, await t.say());
  const [file] = await Promise.all([t.page.waitForEvent("download"), t.page.getByRole("button", { name: "Export PDF" }).click()]);
  const pdf = readFileSync(await file.path(), "latin1");
  check("nor in the PDF", pdf.includes("Total Expense:") && !pdf.includes("Total Income:") && !pdf.includes("Savings Rate:"));
  await t.context.close();
}

async function exporting(browser) {
  const rows = [{ ...transactions[1], id: "q1", description: 'Kado "ulang tahun", kue' }, ...transactions];
  const t = await open(browser, { rows });
  const save = async (name) => { const [file] = await Promise.all([t.page.waitForEvent("download"), t.page.getByRole("button", { name }).click()]); return [file.suggestedFilename(), readFileSync(await file.path())]; };
  const [csvName, csv] = await save("Export CSV");
  const lines = csv.toString().split("\\n");
  check("the CSV has every row, with quotes that a spreadsheet can read", csvName === "transactions_" + thisMonth + ".csv" && lines.length === rows.length + 1 && lines.some((l) => l.endsWith(',"Kado ""ulang tahun"", kue"')) && lines.at(-1).includes('"No Category"'), lines.find((l) => l.includes("Kado")));
  const [pdfName, pdf] = await save("Export PDF");
  const text = pdf.toString("latin1");
  check("the PDF draws the categories itself, without a picture", pdfName.endsWith(nameOf(thisMonth) + "_" + now.getFullYear() + ".pdf") && ["CATEGORY BREAKDOWN", "(Education)", "(No Category)", "Total Income:"].every((x) => text.includes(x)) && !text.includes("/Subtype /Image") && pdf.length < 100000, pdf.length + " bytes");
  if (SHOTS) fs.writeFileSync(SHOTS + "/report.pdf", pdf);
  await t.context.setOffline(true);
  await t.letter(monthsBack(4)).click();
  await t.page.getByRole("button", { name: "Export CSV" }).click();
  check("offline, a month whose rows are not here says so", await toastLogged(t.page, "Couldn't load this month"));
  await t.context.close();
}

async function writing(browser) {
  const t = await open(browser, { summary: { summary: "An older text.", generated_at: now.toISOString(), is_stale: true } });
  check("a summary older than the transactions says so", await t.page.getByText("Your transactions changed since this was written.").isVisible());
  await t.page.getByRole("button", { name: "Refresh" }).click();
  await sleep(100);
  // It must not land on the month that is opened meanwhile
  t.server.summary = { summary: "Another month.", generated_at: now.toISOString(), is_stale: false };
  await t.letter(monthsBack(1)).click();
  await sleep(1200);
  check("a summary stays with the month it was written for", (await t.page.getByText("Another month.").isVisible()) && (await t.page.getByText("Written again.").count()) === 0);
  t.server.fail = true;
  await t.page.getByRole("button", { name: "Refresh" }).click();
  check("a refused summary keeps the old text and says why", (await toastLogged(t.page, "Too many summaries")) && (await t.page.getByText("Another month.").isVisible()) && t.server.written === 2);
  await t.context.close();
}

async function queued(browser) {
  const t = await open(browser);
  const before = spentIn(thisMonth);
  await t.context.route((url) => url.pathname === "/api/transactions", (r) => r.abort("internetdisconnected"));
  await t.page.locator('a[aria-label="Add transaction"]:visible').first().click();
  await t.page.locator("#txn-amount").fill("55000");
  await t.page.locator(".categories label", { hasText: "Food & Drink" }).first().click();
  await t.page.locator("form:has(#txn-amount) button[type=submit]").click();
  await t.page.getByText("Not synced").first().waitFor({ timeout: 20000 });
  await t.page.locator("nav a", { hasText: "Reports" }).first().click();
  await t.page.locator(".letters.ready").waitFor();
  await sleep(1000);
  const food = (await t.list()).find((r) => r[0] === "Food & Drink");
  check("a transaction that is not synced counts", (await t.figure()) === "Rp " + digits(before + 55000) && food[1] === digits(spentIn(thisMonth, "Food & Drink") + 55000), digits(before) + " > " + (await t.figure()) + ", " + food[1]);
  await t.context.setOffline(true);
  const [file] = await Promise.all([t.page.waitForEvent("download"), t.page.getByRole("button", { name: "Export CSV" }).click()]);
  check("and is in the file under its category", readFileSync(await file.path(), "utf8").includes('"expense","Food & Drink","55000"'));
  await t.context.close();
}

async function offline(browser) {
  const t = await open(browser);
  await t.context.setOffline(true);
  await t.letter(monthsBack(5)).click();
  await sleep(200);
  check("offline, every month of the year opens", (await t.figure()) === "Rp " + digits(spentIn(monthsBack(5))));
  await t.page.locator("#month-pick").fill("2020-01");
  await t.page.getByText("Couldn't load January 2020. Check your connection.").waitFor({ timeout: 3000 }).catch(() => {});
  check("offline, a year it does not have says so", await t.page.getByText("Couldn't load January 2020. Check your connection.").isVisible());
  await t.context.setOffline(false);
  await t.page.locator(".letters").waitFor({ timeout: 5000 }).catch(() => {});
  await sleep(300);
  check("back online it loads by itself", /[1-9]/.test(await t.figure()), await t.figure());
  await t.context.close();

  const f = await open(browser, { fail: true });
  check("the server fails on the first visit: the page says so", await f.page.getByText("Couldn't load " + nameOf(thisMonth)).isVisible());
  await f.context.close();
}

// Drawn once in full, then every size
async function sizes(browser) {
  const all = [[280, 653], [320, 568], [360, 740], [390, 844], [430, 932], [667, 375], [844, 390], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
  const long = "Langganan aplikasi dan internet rumah";
  const year = (end) => { const y = yearUpTo(end); return { ...y, categories: [...y.categories, { name: long, amounts: Array(12).fill(123456789) }] }; };
  const one = async ([width, height]) => {
    const t = await open(browser, { width, height, year });
    const found = [];
    for (const name of ["", "Bills & Utilities", long]) {
      if (name) await t.category(name).click();
      await sleep(150);
      found.push(await t.page.evaluate((long) => {
        const main = document.querySelector("main"), limit = document.documentElement.clientWidth;
        const visible = [...main.querySelectorAll("*")].filter((el) => !el.closest(".sr-only, .letters, .figure") && el.getClientRects().length);
        const said = (el) => el.id || el.getAttribute("aria-label") || el.textContent.trim().slice(0, 24);
        return {
          wide: visible.filter((el) => el.getBoundingClientRect().right > limit + 1).map(said),
          small: visible.filter((el) => el.matches("button, input")).filter((el) => el.getBoundingClientRect().height < 43.5).map(said),
          // The longest name may end in dots, the others not
          cut: [...main.querySelectorAll(".category b, .caption")].filter((el) => !el.textContent.includes(long) && el.scrollWidth > el.clientWidth + 1).map(said),
          letters: [...main.querySelectorAll(".letters button")].filter((b) => b.clientHeight < 150).length,
          page: document.documentElement.scrollWidth - limit,
        };
      }, long));
    }
    check(width + "x" + height + ": nothing cut off, overflowing or too small to tap", found.every((r) => !r.wide.length && !r.small.length && !r.cut.length && !r.letters && r.page <= 0), JSON.stringify(found.find((r) => r.wide.length || r.small.length || r.cut.length || r.letters || r.page > 0) ?? {}));
    if (SHOTS) await t.page.screenshot({ path: SHOTS + "/reports-" + width + "x" + height + ".png" });
    await t.context.close();
  };
  for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(one));
}

async function moving(browser) {
  const t = await open(browser, { reduced: false });
  await t.category("Transport").click();
  await sleep(60);
  const during = await t.page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest(".letters")).length);
  await sleep(900);
  check("with motion the letters grow to a category, then stand still", during > 0 && like(await t.heights(), YEAR.months.map((m) => spentIn(m, "Transport"))) && (await t.page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)) === 0, during + " moving");
  await t.context.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const warm = await browser.newPage();
  for (const path of ["/", "/reports"]) await warm.goto(BASE + path, { waitUntil: "networkidle" });
  await warm.close();
  const cases = { reading, choosing, categories, years, noIncome, exporting, writing, queued, offline, moving, beside, sizes };
  const names = Object.keys(cases);
  const run = (name) => cases[name](browser).catch((e) => check(name + " stopped", false, e.message.split("\\n")[0]));
  for (let i = 0; i < names.length - 1; i += 4) await Promise.all(names.slice(i, Math.min(i + 4, names.length - 1)).map(run));
  await run("sizes");
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log(results.filter(Boolean).length + " of " + results.length);
  console.log("ALL OK: " + (results.every(Boolean) && errors.length === 0));
})().catch((e) => { console.log("CRASH", e.message); process.exit(1); });`);
