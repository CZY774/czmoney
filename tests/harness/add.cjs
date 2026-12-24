// The Add screen: sizes, keypad, fields, what is sent, and the motion between it and Month.
// The mock here keeps state, so a saved transaction shows up in later reads.
// Usage: node add.cjs [outDir], which also writes a screenshot per size.
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];

async function main() {
  const browser = await chromium.launch({ executablePath: EXE });
  const results = [];
  const errors = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rp = (n) => (n < 0 ? "minus " : "") + "Rp " + Math.abs(n).toLocaleString("id-ID");
  const key = (d) => ym(d) + "-" + String(d.getDate()).padStart(2, "0");
  const today = key(now);
  const lastMonth = ym(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const balance = transactions.reduce((sum, t) => sum + (t.type === "income" ? t.amount : -t.amount), 0);

  async function newCase(name, options = {}) {
    const [width, height, touch] = options.size || [390, 844, true];
    const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, reducedMotion: options.motion ? "no-preference" : "reduce" });
    await mock(context);
    const api = { rows: transactions.map((t) => ({ ...t })), sent: [], delay: 0, status: 200 };
    await context.route(SUPA + "/rest/v1/transactions**", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const range = new URL(route.request().url()).searchParams.getAll("txn_date");
      return json(route, api.rows.filter((t) => range.every((r) => (r.startsWith("gte") ? t.txn_date >= r.slice(4) : t.txn_date <= r.slice(4)))));
    });
    await context.route(BASE + "/api/transactions", async (route) => {
      const body = route.request().postDataJSON();
      const status = api.status;
      const number = api.sent.push({ method: route.request().method(), ...body });
      await sleep(api.delay);
      if (status !== 200) return json(route, { error: "test" }, status).catch(() => {});
      if (route.request().method() === "DELETE") {
        api.rows = api.rows.filter((t) => t.id !== body.id);
        return json(route, { success: true }).catch(() => {});
      }
      const old = api.rows.find((t) => t.id === body.id);
      const row = { user_id: UID, txn_date: body.txn_date, type: body.type, amount: body.amount, description: body.description, category_id: body.category_id || null, id: old ? old.id : "new-" + number, created_at: old ? old.created_at : new Date().toISOString() };
      api.rows = [...api.rows.filter((t) => t.id !== row.id), { ...row, categories: row.category_id ? { name: catName[row.category_id] } : null }];
      return json(route, { data: row }).catch(() => {});
    });
    await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(name + ": " + String(e.message).slice(0, 160)));
    await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
    await page.locator(".calendar.ready").waitFor();
    await sleep(700);
    const screen = page.locator('[aria-labelledby="txn-form-title"]');
    return {
      api, context, page, screen,
      check: (what, ok, extra = "") => { results.push(!!ok); console.log((ok ? "PASS " : "FAIL ") + name + ": " + what + (extra !== "" ? " " + extra : "")); },
      plus: async () => { await page.locator('a[aria-label="Add transaction"]').first().click(); await screen.waitFor(); await sleep(options.motion ? 600 : 100); },
      press: async (...keys) => { for (const k of keys) await screen.getByRole("button", { name: k, exact: true }).click(); },
      pick: (word) => screen.locator("label", { hasText: word }).click(),
      amount: () => page.locator("#txn-amount").inputValue(),
      shown: () => screen.locator(".digits").innerText(),
      date: () => page.locator("#txn-date").inputValue(),
      save: () => screen.locator("button[type=submit]"),
      saved: async () => { await screen.locator("button[type=submit]").click(); await screen.waitFor({ state: "detached" }); await sleep(options.motion ? 900 : 300); },
      figure: () => page.locator("section[aria-label] .sr-only").first().innerText(),
      month: () => page.locator("h1").first().innerText(),
      row: (text) => page.locator('section[aria-label="Transactions"] li', { hasText: text }),
    };
  }

  async function sizes(list) {
    for (const [w, h, touch] of list) {
      const t = await newCase(w + "x" + h, { size: [w, h, touch] });
      await t.plus();
      if (touch) await t.press("1", "2", "3", "4", "5", "6", "7", "8", "9");
      else await t.page.keyboard.type("123456789");
      await sleep(250);
      const r = await t.page.evaluate(() => {
        const screen = document.querySelector('[aria-labelledby="txn-form-title"]');
        const box = (el) => el.getBoundingClientRect();
        const targets = [...screen.querySelectorAll("button, label, #txn-description, #txn-date")].map(box);
        const whole = [...screen.querySelectorAll("button, .types label, #txn-description, .when")].map(box);
        const amount = box(screen.querySelector(".amount"));
        const figure = box(screen.querySelector(".digits span"));
        const words = [...screen.querySelectorAll(".categories label")].map(box);
        return {
          scrolls: screen.scrollHeight > screen.clientHeight || screen.scrollWidth > screen.clientWidth || document.documentElement.scrollWidth > document.documentElement.clientWidth,
          inside: whole.every((b) => b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5),
          smallest: Math.round(Math.min(...targets.map((b) => b.height))),
          off: Math.round(Math.max(Math.abs(figure.left - amount.left), Math.abs(figure.right - amount.right))),
          apart: words.every((b, i) => !i || b.left >= words[i - 1].right || b.top > words[i - 1].top),
        };
      });
      t.check("nothing cut off, targets 44px, figure as wide as its box", !r.scrolls && r.inside && r.smallest >= 44 && r.off <= 4 && r.apart && (await t.shown()) === "123.456.789", JSON.stringify(r));
      if (process.argv[2]) { fs.mkdirSync(process.argv[2], { recursive: true }); await t.page.screenshot({ path: process.argv[2] + "/add_" + w + "x" + h + ".png" }); }
      await t.context.close();
    }
  }

  async function fields() {
    const t = await newCase("fields");
    await t.plus();
    t.check("Save waits for an amount", (await t.save().isDisabled()) && (await t.save().innerText()) === "Enter an amount");
    await t.press("0", "000");
    t.check("zeros in front do not count", (await t.amount()) === "" && (await t.shown()) === "0");
    const drawn = async () => Math.round(await t.screen.locator(".digits span").evaluate((el) => el.getBoundingClientRect().width));
    const [box, short] = [(await t.page.locator("#txn-amount").boundingBox()).width, [await drawn()]];
    for (const k of ["7", "5", "0"]) { await t.press(k); short.push(await drawn()); }
    t.check("one digit takes a third of the width, three take all of it", short.every((w, i) => Math.abs(w - (box * [1, 1, 2, 3][i]) / 3) <= 14), short.join(", ") + " of " + box);
    await t.press("Delete last digit", "Delete last digit", "Delete last digit");
    await t.press("2", "7", "000");
    t.check("keypad", (await t.amount()) === "27000" && (await t.shown()) === "27.000");
    await t.press("Delete last digit", "000");
    t.check("delete, and 9 digits at most", (await t.amount()) === "2700000");
    await t.press("000");
    t.check("a key that does not fit changes nothing", (await t.amount()) === "2700000");
    await t.page.keyboard.press("Backspace");
    await t.page.keyboard.type("5");
    t.check("hardware keys", (await t.amount()) === "2700005");
    await t.page.locator("#txn-amount").fill("Rp 27.500,00");
    t.check("pasted amount", (await t.amount()) === "27500" && (await t.shown()) === "27.500");

    const words = await t.screen.locator(".categories label").allInnerTexts();
    const used = (n) => transactions.filter((x) => x.categories?.name === n).length;
    t.check("no category chosen, the most used first", (await t.screen.locator(".categories :checked").inputValue()) === "" && words.slice(0, -1).every((n, i) => !i || used(words[i - 1]) >= used(n)) && used(words[0]) > 1, words.slice(0, 3).join(", "));
    await t.pick("Transport");
    await t.pick("Income");
    t.check("another type clears the category", (await t.screen.locator(".categories :checked").inputValue()) === "" && (await t.screen.locator(".categories label").allInnerTexts()).join() === "Salary,Freelance,No category");
    await t.pick("Expense");

    t.check("starts on today", (await t.date()) === today);
    await t.press("Day before");
    const before = await t.date();
    await t.press("Day after", "Day after");
    const after = await t.date();
    const step = (by) => key(new Date(now.getFullYear(), now.getMonth(), now.getDate() + by));
    t.check("a day back and forward", before === step(-1) && after === step(1), before + " " + after);
    await t.press("Day before");

    // Nothing written: the category names it
    await t.pick("Transport");
    await t.saved();
    t.check("empty description takes the category's name", t.api.sent[0].description === "Transport" && t.api.sent[0].category_id === "c4" && t.api.sent[0].amount === 27500 && t.api.sent[0].type === "expense", JSON.stringify(t.api.sent[0]));
    await t.plus();
    t.check("opens empty again", (await t.amount()) === "" && (await t.page.locator("#txn-description").inputValue()) === "");
    await t.pick("Income");
    await t.press("5", "000");
    await t.saved();
    t.check("without a category the type names it", t.api.sent[1].description === "Income" && !t.api.sent[1].category_id);
    await t.plus();
    await t.press("9");
    await t.page.locator("#txn-description").fill("ab");
    await t.save().click();
    await sleep(200);
    t.check("2 characters are not sent", (await t.screen.count()) === 1 && t.api.sent.length === 2);
    await t.page.locator("#txn-description").fill("abc");
    await t.page.keyboard.press("Enter");
    await t.screen.waitFor({ state: "detached" });
    await sleep(200);
    t.check("Enter saves", t.api.sent.length === 3 && t.api.sent[2].description === "abc");
    await t.context.close();
  }

  async function keyboard() {
    const t = await newCase("keyboard", { size: [1000, 800, false] });
    await t.plus();
    t.check("no keypad with a mouse, focus on the amount", (await t.screen.locator(".pad").count()) === 0 && (await t.page.evaluate(() => document.activeElement.id)) === "txn-amount");
    await t.page.keyboard.type("1500");
    let stayed = true;
    for (const k of [...Array(12).fill("Tab"), ...Array(14).fill("Shift+Tab")]) {
      await t.page.keyboard.press(k);
      stayed &&= await t.page.evaluate(() => !!document.activeElement.closest('[aria-labelledby="txn-form-title"]'));
    }
    t.check("Tab stays on the screen", stayed);
    await t.page.keyboard.press("Escape");
    await t.screen.waitFor({ state: "detached" });
    t.check("Escape closes, focus goes back to the button", (await t.page.evaluate(() => document.activeElement.getAttribute("aria-label"))) === "Add transaction" && t.api.sent.length === 0);
    await t.context.close();
  }

  // From 1024px the form stands beside the calendar, which stays in use
  async function beside() {
    const t = await newCase("beside", { size: [1440, 900, false] });
    const caption = () => t.page.locator(".figures .caption p").first().innerText();
    const day = (n) => t.page.locator(".calendar button").nth(n - 1);
    const focus = () => t.page.evaluate(() => document.activeElement.id);
    await t.page.keyboard.press("n");
    await t.screen.waitFor();
    const at = await t.page.evaluate(() => { const s = document.querySelector(".screen").getBoundingClientRect(), c = document.querySelector(".calendar").getBoundingClientRect(); return { gap: s.left - c.right, height: s.height, end: document.body.getBoundingClientRect().right - s.right }; });
    t.check("in the right column, not over the calendar", at.gap > 0 && at.height === 900 && Math.abs(at.end) < 1 && (await t.screen.getAttribute("aria-modal")) === null, JSON.stringify(at));
    t.check("nothing typed yet: still the balance", (await t.figure()) === rp(balance) && (await caption()).startsWith("Balance this month"), await caption());
    await day(5).click();
    await t.page.keyboard.type("250000");
    await sleep(150);
    t.check("typing counts at once", (await t.figure()) === rp(balance - 250000) && (await caption()).startsWith("Balance after this"), (await t.figure()) + " " + (await caption()));
    t.check("a click on a date is the date, and the focus stays in the form", (await t.date()) === thisMonth + "-05" && (await focus()) === "txn-amount" && (await day(5).getAttribute("class")).includes("lit"), (await t.date()) + " " + (await focus()));
    await t.pick("Income");
    await sleep(100);
    t.check("income adds up", (await t.figure()) === rp(balance + 250000), await t.figure());
    await t.pick("Expense");
    const month = await t.month();
    await t.page.locator("#txn-date").fill(lastMonth + "-12");
    await sleep(500);
    t.check("a date in another month brings its month", (await t.month()) !== month && (await caption()).includes("balance after this"), await caption());
    await t.page.locator("#txn-date").fill(thisMonth + "-05");
    await sleep(500);
    let covered = "";
    for (const k of [...Array(30).fill("Tab"), ...Array(30).fill("Shift+Tab")]) {
      await t.page.keyboard.press(k);
      covered ||= await t.page.evaluate(() => (document.activeElement.closest(".list, .checklist, nav .add") ? document.activeElement.outerHTML.slice(0, 60) : ""));
    }
    t.check("Tab never lands under the form", covered === "", covered);
    await t.page.keyboard.press("Escape");
    await t.screen.waitFor({ state: "detached" });
    await sleep(200);
    t.check("Escape: the balance is back and nothing is sent", (await t.figure()) === rp(balance) && t.api.sent.length === 0, await t.figure());

    await day(9).hover();
    await t.page.keyboard.press("n");
    await day(9).click();
    await t.page.keyboard.type("99000");
    await t.page.locator("#txn-description").fill("Kabel");
    await t.page.keyboard.press("Enter");
    await t.screen.waitFor({ state: "detached" });
    await sleep(300);
    const seen = await t.row("Kabel").evaluate((el) => { const a = el.getBoundingClientRect(), b = el.closest(".list").getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom; });
    t.check("Enter saves on the clicked date: its row is in view, the figure is the balance", t.api.sent.length === 1 && t.api.sent[0].txn_date === thisMonth + "-09" && seen && (await t.figure()) === rp(balance - 99000), JSON.stringify(t.api.sent[0]));

    await t.row("Sepatu").locator("button").click();
    await t.screen.waitFor();
    t.check("a click on a row opens it", (await t.amount()) === "459000" && (await t.date()) === thisMonth + "-19" && (await t.figure()) === rp(balance - 99000));
    await t.screen.getByRole("button", { name: "Delete", exact: true }).click();
    await t.page.keyboard.press("Escape");
    await sleep(100);
    t.check("Delete asks, Escape takes only the question away", (await t.screen.count()) === 1 && (await t.screen.getByRole("button", { name: "Delete", exact: true }).count()) === 1 && t.api.sent.length === 1);
    await t.screen.getByRole("button", { name: "Delete", exact: true }).click();
    await sleep(450);
    await t.screen.getByRole("button", { name: "Delete Sepatu" }).click();
    await t.screen.waitFor({ state: "detached" });
    await sleep(500);
    t.check("a second click deletes it and closes the form", t.api.sent.at(-1).method === "DELETE" && (await t.row("Sepatu").count()) === 0 && (await t.figure()) === rp(balance - 99000 + 459000), await t.figure());

    t.api.status = 500;
    await t.page.keyboard.press("n");
    await t.page.keyboard.type("5000");
    await t.page.keyboard.press("Enter");
    await t.page.locator(".toast").waitFor();
    await t.page.keyboard.press("n");
    await sleep(300);
    const free = await t.page.evaluate(() => document.querySelector(".save").getBoundingClientRect().top - document.querySelector(".toast").getBoundingClientRect().bottom);
    t.check("a message stands above Save", free > 0, free);
    await t.context.close();
  }

  async function flight() {
    const t = await newCase("flight", { size: [1440, 900, false], motion: true });
    await t.plus();
    await t.page.locator(".calendar button").nth(8).click();
    await t.page.keyboard.type("99000");
    await sleep(500);
    const goal = await t.page.locator(".calendar button").nth(8).evaluate((e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
    await t.page.evaluate(() => {
      const log = (window.__flight = []);
      const tick = () => {
        const s = document.querySelector(".screen")?.getBoundingClientRect();
        log.push({ box: s && { left: s.left, top: s.top, right: s.right, bottom: s.bottom }, figure: document.querySelector("section[aria-label] .sr-only").textContent });
        if (log.length < 400) requestAnimationFrame(tick);
      };
      tick();
    });
    await t.page.keyboard.press("Enter");
    await t.screen.waitFor({ state: "detached" });
    await sleep(300);
    const log = await t.page.evaluate(() => window.__flight);
    const boxes = log.filter((f) => f.box);
    t.check("the form flies into the date", boxes.length > 5 && near(boxes.at(-1).box, goal, 40), JSON.stringify(boxes.at(-1)?.box));
    t.check("the figure stands still while it does", new Set(log.map((f) => f.figure)).size === 1, [...new Set(log.map((f) => f.figure))].join(" > "));
    await t.context.close();
  }

  // Samples the screen on every frame
  const record = (page) => page.evaluate(() => {
    const log = (window.__frames = []);
    const day = [...document.querySelectorAll(".calendar .date")][new Date().getDate() - 1];
    const tick = () => {
      const screen = document.querySelector('[aria-labelledby="txn-form-title"]');
      log.push({ t: performance.now(), clip: screen && getComputedStyle(screen).clipPath, figure: document.querySelector("section[aria-label] .sr-only").textContent, weight: Number(/"wght" (\d+)/.exec(getComputedStyle(day).fontVariationSettings)?.[1]) });
      if (log.length < 600) requestAnimationFrame(tick);
    };
    tick();
  });
  const frames = (page) => page.evaluate(() => window.__frames);
  // inset(top right bottom left) as a box on the screen
  const boxOf = (clip, w, h) => { const n = (clip.match(/-?[\d.]+(?=px)/g) || []).map(Number); const [a, b = a, c = a, d = b] = n; return { left: d, top: a, right: w - b, bottom: h - c }; };
  const near = (a, b, by) => ["left", "top", "right", "bottom"].every((side) => Math.abs(a[side] - b[side]) <= by);

  async function motionCase() {
    const t = await newCase("motion", { motion: true });
    const sides = (el) => el.evaluate((e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
    const plus = await sides(t.page.locator('a[aria-label="Add transaction"]').first());
    await record(t.page);
    await t.plus();
    let log = (await frames(t.page)).filter((f) => f.clip && f.clip !== "none");
    t.check("grows out of the add button", log.length > 5 && near(boxOf(log[0].clip, 390, 844), plus, 40), JSON.stringify(log[0]?.clip));
    await t.press("1", "000", "000");
    await record(t.page);
    await t.save().click();
    await t.screen.waitFor({ state: "detached" });
    await sleep(900);
    log = await frames(t.page);
    const closing = log.filter((f) => f.clip && f.clip !== "none");
    const cell = await sides(t.page.locator(".calendar button").nth(now.getDate() - 1));
    const end = boxOf(closing[closing.length - 1].clip, 390, 844);
    t.check("shrinks into its date", end.left >= cell.left - 12 && end.right <= cell.right + 12 && end.top >= cell.top - 12 && end.bottom <= cell.bottom + 12, JSON.stringify({ end, cell }));
    const old = rp(balance);
    t.check("the month changes only after that", log.filter((f) => f.clip).every((f) => f.figure === old) && log[log.length - 1].figure === rp(balance - 1000000), log[log.length - 1].figure);
    const weights = [...new Set(log.filter((f) => !f.clip).map((f) => Math.round(f.weight)))];
    t.check("its date grows heavier in steps", weights.length > 4 && weights[weights.length - 1] > weights[0], weights[0] + " to " + weights[weights.length - 1] + ", " + weights.length + " values");
    t.check("one row", (await t.row("Expense").filter({ hasText: "1.000.000" }).count()) === 1 && t.api.sent.length === 1);

    // The close button goes back where it came from
    await t.plus();
    await record(t.page);
    await t.press("Close");
    await t.screen.waitFor({ state: "detached" });
    log = (await frames(t.page)).filter((f) => f.clip && f.clip !== "none");
    t.check("Close shrinks into the add button", near(boxOf(log[log.length - 1].clip, 390, 844), plus, 40), log[log.length - 1].clip);
    await t.context.close();
  }

  async function places() {
    const t = await newCase("places", { motion: true });
    // A day without spending: its 0 stands upright
    await t.page.getByRole("button", { name: new RegExp("^3 " + now.toLocaleDateString("en-GB", { month: "long" })) }).click();
    await sleep(900);
    const zero = await t.page.locator(".figure .line").last().evaluate((el) => ({ text: el.textContent, wide: el.getBoundingClientRect().width / el.parentElement.clientHeight }));
    t.check("a 0 on Month is not drawn out", zero.text === "0" && zero.wide < 1, JSON.stringify(zero));

    // A chosen day is where a new transaction starts
    await t.page.getByRole("button", { name: new RegExp("^2 " + now.toLocaleDateString("en-GB", { month: "long" })) }).click();
    await sleep(700);
    await t.plus();
    t.check("starts on the chosen day", (await t.date()) === day(2));
    await t.press("4", "000");
    await t.saved();
    t.check("the chosen day counts it", (await t.figure()) === rp(19000), await t.figure());

    // Another month opens, and its date gets the transaction
    await t.plus();
    await t.press("8", "000");
    await t.page.locator("#txn-date").fill(lastMonth + "-14");
    await t.page.locator("#txn-description").fill("Bulan lalu");
    await t.saved();
    const name = new Date(lastMonth + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    t.check("a date in another month opens that month", (await t.month()) === name && (await t.figure()) === rp(-8000) && (await t.row("Bulan lalu").count()) === 1, (await t.month()) + " " + (await t.figure()));

    // Edit: same screen, filled in, back into its row
    await t.row("Bulan lalu").getByRole("button").first().click();
    await t.row("Bulan lalu").getByRole("button", { name: "Edit", exact: true }).click();
    await sleep(600);
    t.check("edit opens filled in", (await t.amount()) === "8000" && (await t.date()) === lastMonth + "-14" && (await t.page.locator("#txn-description").inputValue()) === "Bulan lalu" && (await t.save().innerText()) === "Save changes");
    await t.press("Delete last digit");
    await t.saved();
    t.check("edit saves", t.api.sent[2].method === "PUT" && t.api.sent[2].amount === 800 && (await t.figure()) === rp(-800) && (await t.row("Bulan lalu").count()) === 1, await t.figure());
    await t.context.close();
  }

  async function quick() {
    const t = await newCase("one after another");
    t.api.delay = 3000;
    await t.plus();
    await t.press("1", "000");
    await t.page.locator("#txn-description").fill("Pertama");
    await t.save().click();
    await t.plus();
    await t.press("2", "000");
    await t.page.locator("#txn-description").fill("Kedua");
    t.check("the second can be saved while the first is on its way", (await t.save().innerText()) === "Save" && !(await t.save().isDisabled()));
    await t.save().click();
    await t.screen.waitFor({ state: "detached" });
    await sleep(300);
    const both = t.api.sent.length;
    await sleep(4200);
    t.check("both sent, one row each", both === 2 && (await t.row("Pertama").count()) === 1 && (await t.row("Kedua").count()) === 1 && (await t.figure()) === rp(balance - 3000), await t.figure());

    // A rejected save shows its message over the screen for the next one
    Object.assign(t.api, { status: 400, delay: 1200 });
    await t.plus();
    await t.press("3", "000");
    await t.save().click();
    await t.plus();
    const toast = t.page.locator(".toast", { hasText: "Failed to save" });
    await toast.waitFor();
    await sleep(500);
    const onTop = await toast.evaluate((el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); });
    await t.press("Close");
    await sleep(200);
    t.check("a rejected one says so on top, and is taken back out", onTop && (await t.figure()) === rp(balance - 3000), await t.figure());
    await t.context.close();
  }

  // Frame times on a CPU slowed 4 times
  async function speed() {
    const t = await newCase("speed", { motion: true });
    await (await t.context.newCDPSession(t.page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const slow = async (act) => {
      await record(t.page);
      await act();
      const log = await frames(t.page);
      const gaps = log.slice(1).map((f, i) => f.t - log[i].t).sort((a, b) => a - b);
      return { median: Math.round(gaps[Math.floor(gaps.length / 2)]), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]), longest: Math.round(gaps[gaps.length - 1]) };
    };
    const opening = await slow(() => t.plus());
    const typing = await slow(() => t.press("4", "5", "000"));
    const saving = await slow(() => t.saved());
    console.log("speed: ms per frame, CPU slowed 4 times", JSON.stringify({ opening, typing, saving }));
    t.check("frames keep coming", [opening, typing, saving].every((s) => s.median <= 20));
    await t.context.close();
  }

  // Vite may reload the first page it serves
  const warm = await browser.newPage();
  await warm.goto(BASE + "/", { waitUntil: "networkidle" });
  await warm.close();
  await Promise.all([
    sizes([[280, 653, true], [320, 568, true], [360, 640, true], [390, 844, true], [430, 932, true], [667, 375, true]]),
    sizes([[844, 390, true], [768, 1024, true], [1180, 820, true], [1440, 900, false], [1920, 1080, false]]),
    fields(),
    quick(),
  ]);
  await Promise.all([keyboard(), motionCase(), beside(), flight()]);
  await places();
  await speed();

  console.log("pageerrors:", JSON.stringify(errors));
  console.log("ALL OK:", results.every(Boolean) && errors.length === 0, results.length + " checks");
  await browser.close();
}

eval(src + "\n(" + main.toString() + ")().catch((e) => { console.log('CRASH', e.message); process.exit(1); });");
