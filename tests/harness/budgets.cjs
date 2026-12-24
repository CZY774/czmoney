// The Budgets page against a mock that keeps state. Pass a folder for screenshots.
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src.replace('const outDir = process.argv[2];', 'const outDir = process.argv[2] || "out3";') + `
const { rmSync, mkdirSync } = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [], errors = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log((ok ? "ok   " : "FAIL ") + name + (extra === "" ? "" : "  [" + extra + "]")); };
const digits = (n) => new Intl.NumberFormat("id-ID").format(n);
const spentIn = (id) => transactions.filter((t) => t.category_id === id && t.type === "expense").reduce((a, t) => a + t.amount, 0);
const SHOTS = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function open(browser, { width = 390, height = 844, reduced = true, stored = budgets, extra = [], wait = true } = {}) {
  const phone = width < 1000;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: reduced ? "reduce" : "no-preference" });
  await mock(context);
  const server = { budgets: stored.map((b) => ({ ...b })), log: [], open: 0, last: 0, fail: false, delay: 0 };
  await context.route((url) => url.pathname === "/rest/v1/budgets", async (route) => {
    const req = route.request(), method = req.method(), url = new URL(req.url());
    if (method === "OPTIONS" || method === "HEAD") return route.fallback();
    if (method === "GET") return json(route, server.budgets, 200, { "content-range": "0-9/10" });
    const body = method === "POST" ? JSON.parse(req.postData()) : null;
    const id = body ? body.category_id : url.searchParams.get("category_id").slice(3);
    server.log.push({ method, id, limit: body?.monthly_limit, alert: body?.alert_threshold, user: body ? body.user_id : url.searchParams.get("user_id").slice(3) });
    server.open++;
    if (server.delay) await sleep(server.delay);
    if (!server.fail) {
      server.budgets = server.budgets.filter((b) => b.category_id !== id);
      if (body) server.budgets.push({ ...body, id: "n" + server.log.length, categories: { name: catName[id] } });
    }
    await (server.fail ? json(route, { message: "nope", code: "42501" }, 403) : json(route, [], method === "POST" ? 201 : 200));
    server.open--;
    server.last = Date.now();
  });
  if (extra.length) await context.route((url) => url.pathname === "/rest/v1/categories", (route) => (route.request().method() === "GET" ? json(route, [...cats.filter((c) => c.type === "expense"), ...extra]) : route.fallback()));
  await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(width + ": " + e.message));
  const t = { page, context, server };
  t.row = (name) => page.locator("button.budget", { hasText: name.toUpperCase() });
  t.figure = () => page.locator(".figures > .figure .sr-only").textContent();
  // At least n requests, all answered, and none after them for 250 ms
  t.settled = async (n, ms = 8000) => { const end = Date.now() + ms; while ((server.log.length < n || server.open || Date.now() - server.last < 250) && Date.now() < end) await sleep(30); return server.log; };
  t.of = (name) => page.evaluate((name) => { const b = [...document.querySelectorAll("button.budget")].find((b) => b.querySelector("b").textContent === name.toUpperCase()); if (!b) return null; const box = b.querySelector(".word").getBoundingClientRect(), fill = getComputedStyle(b.querySelector(".fill")); return { text: b.querySelector(".line").innerText.replace(/\\s+/g, " ").trim(), clip: fill.clipPath, color: fill.color, label: b.getAttribute("aria-label"), open: b.getAttribute("aria-expanded"), over: b.querySelector(".left").classList.contains("over"), near: b.querySelector(".left").classList.contains("near"), top: Math.round(box.top) }; }, name);
  await page.goto(BASE + "/budgets", { waitUntil: "networkidle" });
  if (wait) await page.locator("button.budget b[style]").first().waitFor({ timeout: 15000 });
  await sleep(200);
  return t;
}

// What the page should say about the fixtures
const LIMITS = budgets.reduce((a, b) => a + b.monthly_limit, 0);
const USED = budgets.reduce((a, b) => a + spentIn(b.category_id), 0);
const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
const daysLeft = lastDay - now.getDate() + 1;

async function reading(browser) {
  const t = await open(browser);
  const left = LIMITS - USED;
  check("the figure is what is left of all limits", (await t.figure()) === "Rp " + digits(Math.abs(left)), await t.figure());
  const text = await t.page.locator("main").innerText();
  check("a day for the days that are left", left <= 0 || daysLeft === 1 || text.includes("Rp " + digits(Math.round(left / daysLeft)) + " a day for the next " + daysLeft + " days"));
  check("the day of the month", text.includes("Day " + now.getDate() + " of " + lastDay));
  const order = await t.page.locator("button.budget .word > b").allTextContents();
  const wanted = budgets.map((b) => [catName[b.category_id].toUpperCase(), spentIn(b.category_id)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map((x) => x[0]);
  check("most spent first", JSON.stringify(order) === JSON.stringify(wanted), order.join(", "));
  for (const b of budgets) {
    const name = catName[b.category_id], used = spentIn(b.category_id), share = (used / b.monthly_limit) * 100, got = await t.of(name);
    const clip = Number(/calc\\(100% - ([\\d.]+)%\\)|inset\\(-20% ([\\d.]+)%/.exec(got.clip)?.slice(1).find(Boolean) ?? NaN);
    const filled = got.clip.includes("calc") ? clip : 100 - clip;
    check(name + ": filled to " + Math.round(share) + "%", Math.abs(filled - Math.min(100, share)) < 0.1 && got.text.includes(Math.round(share) + "% of " + digits(b.monthly_limit)) && got.over === share > 100 && got.near === (share >= 80 && share <= 100) && got.text.startsWith(share > 100 ? "Over by " + digits(used - b.monthly_limit) : digits(b.monthly_limit - used) + " left"), got.text + " | " + got.clip);
  }
  await t.context.close();
}

async function changing(browser) {
  const t = await open(browser);
  const name = "Food & Drink", spent = spentIn("c3");
  await t.row(name).click();
  check("a tap opens the row", (await t.of(name)).open === "true" && (await t.page.locator("#budget-limit").inputValue()) === "2.500.000");
  const slider = t.page.locator("input[type=range]");
  const box = await slider.boundingBox();
  // A finger on the thumb, moved in steps
  const from = (await slider.evaluate((el) => (el.value - el.min) / (el.max - el.min))) * (box.width - 14) + 7;
  await t.page.mouse.move(box.x + from, box.y + box.height / 2);
  await t.page.mouse.down();
  const seen = new Set();
  for (let i = 1; i <= 12; i++) { await t.page.mouse.move(box.x + from + i * 6, box.y + box.height / 2); await sleep(16); seen.add(await t.figure()); }
  check("the figure moves with the finger, and nothing is sent yet", seen.size > 5 && t.server.log.length === 0, seen.size + " values");
  await t.page.mouse.up();
  await t.settled(1);
  const dragged = Number(await slider.inputValue());
  check("letting go sends the limit once", t.server.log.length === 1 && t.server.log[0].limit === dragged && t.server.log[0].alert === 80 && t.server.log[0].user === UID && dragged > 2500000, JSON.stringify(t.server.log));
  check("the row did not move", (await t.of(name)).text.includes("of " + digits(dragged)));

  t.server.log.length = 0;
  t.server.delay = 150;
  await slider.focus();
  for (let i = 0; i < 10; i++) await t.page.keyboard.press("ArrowLeft");
  const pressed = Number(await slider.inputValue());
  await t.settled(2);
  check("ten key presses need few requests, and the last one has the last value", t.server.log.length < 10 && t.server.log.at(-1).limit === pressed && t.server.budgets.find((b) => b.category_id === "c3").monthly_limit === pressed, t.server.log.length + " requests, " + pressed);
  t.server.delay = 0;

  t.server.log.length = 0;
  const field = t.page.locator("#budget-limit");
  await field.fill("");
  await field.pressSequentially("1234567");
  check("typing sets the dots and the page follows", (await field.inputValue()) === "1.234.567" && (await t.of(name)).text.includes("of 1.234.567"), (await t.of(name)).text);
  await field.press("ArrowLeft"); await field.press("ArrowLeft");
  await field.press("Backspace");
  await field.pressSequentially("9");
  check("the cursor stays where it was", (await field.inputValue()) === "1.234.967", await field.inputValue());
  await field.press("Enter");
  await t.settled(1);
  check("Enter saves the typed limit", t.server.log.length === 1 && t.server.log[0].limit === 1234967, JSON.stringify(t.server.log));
  await field.fill("");
  await t.page.locator("#budget-alert").click();
  await sleep(200);
  check("an emptied limit goes back to what it was", (await field.inputValue()) === "1.234.967" && t.server.log.length === 1, await field.inputValue());

  await t.page.locator("#budget-alert").fill("250");
  check("the alert is at most 100", (await t.page.locator("#budget-alert").inputValue()) === "100");
  const wanted = Math.floor((spent / 1234967) * 100);
  await t.page.locator("#budget-alert").fill(String(Math.min(100, wanted)));
  await t.row("Transport").click();
  await t.settled(2);
  check("leaving the field saves the alert and opens the other row", t.server.log.at(-1).alert === Math.min(100, wanted) && (await t.of(name)).open === "false" && (await t.of("Transport")).open === "true", JSON.stringify(t.server.log.at(-1)));

  await t.page.reload({ waitUntil: "networkidle" });
  await t.page.locator("button.budget b[style]").first().waitFor();
  check("the limit is there after a reload", (await t.of(name)).text.includes("of 1.234.967"));
  await t.context.close();
}

async function removing(browser) {
  const t = await open(browser);
  const before = await t.figure();
  await t.row("Transport").click();
  await t.page.getByRole("button", { name: "Remove the limit for Transport" }).click();
  await t.settled(1);
  check("Remove deletes without a question", t.server.log.length === 1 && t.server.log[0].method === "DELETE" && t.server.log[0].id === "c4" && t.server.log[0].user === UID && (await t.of("Transport")) === null && (await t.page.locator('[aria-modal="true"]').count()) === 0, JSON.stringify(t.server.log));
  check("the category moves to No limit yet", (await t.page.getByRole("button", { name: "Set a limit for Transport" }).count()) === 1 && (await t.figure()) !== before);
  check("the focus stays on the page", await t.page.evaluate(() => document.activeElement.id === "h-budgets"));
  await t.page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await t.settled(2);
  check("Undo puts it back as it was", t.server.log.length === 2 && t.server.log[1].method === "POST" && t.server.log[1].limit === 750000 && t.server.log[1].alert === 80 && (await t.of("Transport")) !== null && (await t.figure()) === before, JSON.stringify(t.server.log[1]));

  // Undo before the server has answered
  t.server.log.length = 0;
  t.server.delay = 500;
  await t.row("Transport").click();
  await t.page.getByRole("button", { name: "Remove the limit for Transport" }).click();
  await t.page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await sleep(1500);
  check("Undo while it is being removed ends with the limit", t.server.budgets.some((b) => b.category_id === "c4") && (await t.of("Transport")) !== null, t.server.log.map((x) => x.method).join(" then "));
  await t.context.close();
}

async function setting(browser) {
  const t = await open(browser);
  const free = cats.filter((c) => c.type === "expense" && !c.archived && !budgets.some((b) => b.category_id === c.id)).map((c) => [c.name, spentIn(c.id)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const listed = await t.page.locator('section[aria-labelledby="h-unlimited"] li span:first-child').allTextContents();
  check("every other category is listed, most spent first", JSON.stringify(listed) === JSON.stringify(free.map((f) => f[0])), listed.join(", "));
  const [name, spent] = free.at(-1);
  await t.page.getByRole("button", { name: "Set a limit for " + name }).click();
  await t.settled(1);
  const wanted = Math.max(200000, Math.ceil((spent * 1.5) / 50000) * 50000);
  const row = await t.of(name);
  check("Set a limit saves one and a half times what is spent", t.server.log.length === 1 && t.server.log[0].limit === wanted && t.server.log[0].alert === 80, JSON.stringify(t.server.log) + " spent " + spent);
  check("the new row is open, in view and has the focus", row.open === "true" && row.top > 0 && row.top < 844 - 68 && (await t.page.evaluate(() => document.activeElement.id.startsWith("budget-"))), "top " + row.top);
  // A row at the bottom of the screen: what opens must not stay under the tab bar
  await t.page.evaluate(() => window.scrollTo(0, 0));
  const low = await t.page.evaluate(() => { const free = innerHeight - 68; const rows = [...document.querySelectorAll("button.budget")]; const b = rows.filter((b) => b.getBoundingClientRect().top < free - 60).at(-1); return b.querySelector("b").textContent; });
  await t.row(low).click({ position: { x: 20, y: 20 } });
  await sleep(300);
  const bottom = await t.page.evaluate(() => innerHeight - 68 - document.querySelector(".editor").getBoundingClientRect().bottom);
  check("a row opened at the bottom comes into view", bottom >= 0, low + ", " + Math.round(bottom) + "px above the tab bar");
  await t.context.close();
}

async function failing(browser) {
  const t = await open(browser);
  const before = await t.figure();
  t.server.fail = true;
  await t.row("Food & Drink").click();
  await t.page.locator("#budget-limit").fill("9000000");
  await t.page.locator("#budget-limit").press("Enter");
  await sleep(600);
  check("a rejected limit goes back and says so", (await t.of("Food & Drink")).text.includes("of 2.500.000") && (await t.page.locator("#budget-limit").inputValue()) === "2.500.000" && (await t.figure()) === before && (await toastLogged(t.page, "Failed to save the limit")));
  await t.page.getByRole("button", { name: "Remove the limit for Food & Drink" }).click();
  await sleep(600);
  check("a rejected removal comes back and says so", (await t.of("Food & Drink")) !== null && (await t.figure()) === before && (await toastLogged(t.page, "Failed to remove the limit")));
  await t.context.close();
}

async function offline(browser) {
  const t = await open(browser);
  await t.context.setOffline(true);
  await sleep(200);
  await t.row("Food & Drink").click();
  check("offline: the limit can be read but not changed", (await t.page.locator("#budget-limit").isDisabled()) && (await t.page.locator("input[type=range]").isDisabled()) && (await t.page.getByRole("button", { name: "Remove the limit for Food & Drink" }).isDisabled()) && (await t.page.getByRole("button", { name: /^Set a limit for/ }).first().isDisabled()) && (await t.page.getByText("Changing a limit needs a connection.").isVisible()));
  await t.context.setOffline(false);
  await sleep(300);
  check("online again: it can be changed", await t.page.locator("#budget-limit").isEnabled());
  await t.context.close();
}

async function queued(browser) {
  const t = await open(browser);
  const figure = async () => Number((await t.figure()).replace(/\\D/g, "")) * ((await t.page.getByText("Over all budgets").count()) ? -1 : 1);
  const before = await figure();
  await t.context.route((url) => url.pathname === "/api/transactions", (r) => r.abort("internetdisconnected"));
  await t.page.locator('a[aria-label="Add transaction"]:visible').first().click();
  await t.page.locator("#txn-amount").fill("55000");
  await t.page.locator(".categories label", { hasText: "Food & Drink" }).first().click();
  await t.page.locator("form:has(#txn-amount) button[type=submit]").click();
  await t.page.getByText("Not synced").first().waitFor({ timeout: 20000 });
  await t.page.locator("nav a", { hasText: "Budgets" }).first().click();
  await t.page.locator("button.budget b[style]").first().waitFor();
  await sleep(500);
  check("a transaction that is not synced counts", (await figure()) === before - 55000, before + " > " + (await figure()));
  await t.context.close();
}

async function none(browser) {
  const t = await open(browser, { stored: [], wait: false });
  await t.page.getByText("No category has a limit yet").waitFor();
  const all = transactions.filter((x) => x.type === "expense").reduce((a, x) => a + x.amount, 0);
  check("without limits the figure is what is spent", (await t.figure()) === "Rp " + digits(all) && (await t.page.getByRole("button", { name: /^Set a limit for/ }).count()) > 5, await t.figure());
  await t.context.close();
  const old = { id: "old", user_id: UID, name: "Kos lama", type: "expense", archived: true };
  const a = await open(browser, { extra: [old], stored: budgets });
  check("an archived category is not offered", (await a.page.getByText("Kos lama").count()) === 0);
  await a.context.close();
}

// From 1024px: the names share the height, and the open budget stands beside them
async function beside(browser) {
  const t = await open(browser, { width: 1440, height: 900 });
  const caption = () => t.page.locator(".figures .caption").first().innerText();
  const all = await t.figure();
  const left = (b) => { const s = transactions.filter((x) => x.type === "expense" && x.category_id === b.category_id).reduce((n, x) => n + x.amount, 0); return "Rp " + digits(Math.abs(b.monthly_limit - s)); };
  const shopping = budgets.find((b) => b.categories.name === "Shopping"), food = budgets.find((b) => b.categories.name === "Food & Drink");
  await t.row("Shopping").hover();
  await sleep(150);
  const dim = await t.page.locator(".budgets li.dim").count();
  check("the mouse on a name: its own figure, the others step back", (await t.figure()) === left(shopping) && (await caption()).includes("Shopping") && dim === budgets.length - 1, (await t.figure()) + " " + (await caption()) + " " + dim);
  await t.page.mouse.move(5, 5);
  await sleep(150);
  check("away again: all budgets", (await t.figure()) === all && (await t.page.locator(".budgets li.dim").count()) === 0);
  await t.row("Food & Drink").click();
  await t.page.mouse.move(5, 5);
  await sleep(200);
  const side = await t.page.evaluate(() => { const s = document.querySelector("#h-open")?.closest("section"), b = s?.getBoundingClientRect(), u = document.querySelector(".budgets").getBoundingClientRect(); return s && { right: b.left > u.right, rows: s.querySelectorAll("li").length, inline: document.querySelectorAll(".budgets .editor").length, free: !!document.querySelector("#h-unlimited") }; });
  const rows = transactions.filter((x) => x.type === "expense" && x.category_id === food.category_id).length;
  check("a click opens it beside the names, with what was spent in it", side && side.right && side.rows === rows && !side.inline && !side.free && (await t.figure()) === left(food), JSON.stringify(side));
  await t.page.locator("#budget-limit").click();
  await t.page.keyboard.press("Backspace");
  await t.page.keyboard.press("Enter");
  await sleep(300);
  check("typing goes on at the end of the large figure", (await t.page.locator("#budget-limit").inputValue()) === digits(Math.floor(food.monthly_limit / 10)), await t.page.locator("#budget-limit").inputValue());
  await t.page.keyboard.press("Escape");
  await sleep(150);
  check("Escape closes it and the focus is on its name", (await t.page.locator("#h-open").count()) === 0 && (await t.page.locator("#h-unlimited").count()) === 1 && (await t.page.evaluate(() => document.activeElement.classList.contains("budget"))));
  check("the page itself does not scroll", (await t.page.evaluate(() => document.documentElement.scrollHeight - innerHeight)) <= 0);
  await t.context.close();
  // Twelve in one column would be 20 pixels high and 640 wide
  const names = ["Kos", "Langganan", "Makan di luar", "Bensin", "Pulsa", "Arisan", "Zakat", "Olahraga", "Hewan peliharaan", "Buku", "Kado", "Laundry"];
  const extra = names.map((name, i) => ({ id: "m" + i, user_id: UID, name, type: "expense" }));
  const u = await open(browser, { width: 1440, height: 900, extra, stored: extra.map((c, i) => ({ ...budgets[0], id: "m" + i, category_id: c.id, monthly_limit: 300000, categories: { name: c.name } })) });
  const at = await u.page.evaluate(() => { const r = (e) => e.getBoundingClientRect(), li = [...document.querySelectorAll(".budgets li")].map(r), word = document.querySelector(".word"), b = [...document.querySelectorAll(".word")].map((w) => [r(w).width, r(w.querySelector("b")).width]); return { columns: new Set(li.map((x) => Math.round(x.left))).size, high: Math.round(r(word).height), loose: b.filter(([x, y]) => Math.abs(x - y) > x * 0.1).length, day: Math.round(r(document.querySelector(".day")).right - r(word.querySelector("i")).right), down: document.documentElement.scrollHeight - innerHeight }; });
  check("with many budgets the names stand in two columns, not flat", at.columns === 2 && at.high >= 36 && !at.loose && Math.abs(at.day) <= 3 && at.down <= 0, JSON.stringify(at));
  await u.context.close();
}

// Drawn once in full, then every size
async function sizes(browser) {
  const all = [[280, 653], [320, 568], [360, 740], [390, 844], [430, 932], [667, 375], [844, 390], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
  const extra = [{ id: "x1", user_id: UID, name: "Kos", type: "expense" }, { id: "x2", user_id: UID, name: "Langganan aplikasi dan internet rumah", type: "expense" }];
  const stored = [...budgets, { ...budgets[0], id: "b8", category_id: "x1", monthly_limit: 900000, categories: { name: "Kos" } }, { ...budgets[0], id: "b9", category_id: "x2", monthly_limit: 999999999, categories: { name: "Langganan aplikasi dan internet rumah" } }];
  const one = async ([width, height]) => {
    const t = await open(browser, { width, height, extra, stored });
    await t.row("Food & Drink").click();
    await sleep(250);
    const r = await t.page.evaluate(() => {
      const main = document.querySelector("main"), limit = document.documentElement.clientWidth;
      const visible = [...main.querySelectorAll("*")].filter((el) => !el.closest(".sr-only") && el.getClientRects().length);
      const wide = visible.filter((el) => el.getBoundingClientRect().right > limit + 1).map((el) => el.tagName + "." + el.className);
      const small = visible.filter((el) => el.matches("button, input, a")).filter((el) => el.getBoundingClientRect().height < 43.5).map((el) => el.id || el.textContent.trim().slice(0, 20));
      const words = [...main.querySelectorAll(".word")].map((w) => { const b = w.getBoundingClientRect(), t = w.querySelector("b").getBoundingClientRect(); return [w.querySelector("b").textContent.slice(0, 9), Math.round(t.left - b.left), Math.round(t.right - b.right), Math.round(b.width)]; });
      const cut = [...main.querySelectorAll(".line, .fields, .caption")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim().replace(/\\s+/g, " ").slice(0, 40));
      return { wide, small, cut, words, page: document.documentElement.scrollWidth - limit };
    });
    // The boxes hold the space beside the first and last letter too, which stands outside the page edge
    const loose = r.words.filter(([, l, rr, w]) => l > 2 || rr < -Math.max(2, w * 0.003) || rr - l > w * 0.1);
    check(width + "x" + height + ": nothing cut off or too small, words as wide as the page", !r.wide.length && !r.small.length && !r.cut.length && !loose.length && r.page <= 0, JSON.stringify({ wide: r.wide.slice(0, 3), small: r.small, cut: r.cut, loose }));
    if (SHOTS) { await t.page.screenshot({ path: SHOTS + "/budgets-" + width + "x" + height + ".png" }); await t.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await sleep(100); await t.page.screenshot({ path: SHOTS + "/budgets-" + width + "x" + height + "-end.png" }); }
    await t.context.close();
  };
  for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(one));
}

async function moving(browser) {
  const t = await open(browser, { reduced: false });
  const fills = await t.page.evaluate(() => document.getAnimations().filter((a) => a.animationName?.includes("fill")).length);
  await t.page.reload({ waitUntil: "commit" });
  const seen = await t.page.evaluate(() => new Promise((done) => { const names = new Set(); const t0 = performance.now(); const look = () => { for (const a of document.getAnimations()) if (a.animationName) names.add(a.animationName); if (performance.now() - t0 < 15000 && ![...names].some((n) => n.includes("fill"))) requestAnimationFrame(look); else done([...names]); }; look(); }));
  check("with motion the words fill when the page opens", seen.some((n) => n.includes("fill")), seen.join(", ") + " (left after opening: " + fills + ")");
  await t.context.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const warm = await browser.newPage();
  for (const path of ["/", "/budgets"]) await warm.goto(BASE + path, { waitUntil: "networkidle" });
  await warm.close();
  const cases = { reading, changing, removing, setting, failing, offline, queued, none, moving, beside, sizes };
  const names = Object.keys(cases);
  const run = (name) => cases[name](browser).catch((e) => check(name + " stopped", false, e.message.split("\\n")[0]));
  for (let i = 0; i < names.length - 1; i += 3) await Promise.all(names.slice(i, Math.min(i + 3, names.length - 1)).map(run));
  await run("sizes");
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log(results.filter(Boolean).length + " of " + results.length);
  console.log("ALL OK: " + (results.every(Boolean) && errors.length === 0));
})().catch((e) => { console.log("CRASH", e.message); process.exit(1); });`);
