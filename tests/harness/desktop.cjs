// From 1024px: the words across the top, the keys, and Month on one screen with the mouse. Pass a folder for screenshots.
// Always the 25th, here and in the browser, so that there are days with expenses before it
const setDate = (shift) => {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...parts) {
      if (parts.length) super(...parts);
      else super(Real.now() + shift);
    }
    static now() {
      return Real.now() + shift;
    }
  };
};
const real = new Date();
const shift = new Date(real.getFullYear(), real.getMonth(), 25, 10) - real;
setDate(shift);
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src.replace('const outDir = process.argv[2];', 'const outDir = process.argv[2] || "out3";') + `
const { mkdirSync } = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [], errors = [];
const check = (name, ok, extra = "") => { results.push(!!ok); console.log((ok ? "ok   " : "FAIL ") + name + (extra === "" ? "" : "  [" + extra + "]")); };
const SHOTS = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function screen(browser, { width = 1440, height = 900, path = "/", reduced = true, touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: reduced ? "reduce" : "no-preference" });
  context.setDefaultTimeout(8000);
  context.setDefaultNavigationTimeout(30000);
  await mock(context);
  await context.addInitScript(setDate, shift);
  await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(width + ": " + e.message));
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.locator('nav[aria-label="Primary"]').waitFor();
  await sleep(700);
  const t = { page, context };
  t.figure = () => page.locator(".figure .line").last().evaluate((el) => el.textContent);
  t.caption = () => page.locator(".figures .caption p").first().innerText();
  t.heading = () => page.locator("h1").innerText();
  t.day = (n) => page.locator(".calendar button").nth(n - 1);
  t.list = () => page.locator(".list");
  t.away = async () => { await page.mouse.move(5, 5); await sleep(150); };
  t.words = () => page.evaluate(() => { const box = document.querySelector("nav .words"); if (!box) return null; const r = box.getBoundingClientRect(); return { left: r.left, right: r.right, all: [...box.querySelectorAll("a")].map((a) => { const s = a.querySelector("span").getBoundingClientRect(); return { name: a.textContent.trim(), left: s.left, right: s.right, width: s.width, current: a.getAttribute("aria-current") }; }) }; });
  t.shot = (name) => SHOTS && page.screenshot({ path: SHOTS + "/desktop_" + name + ".png" });
  return t;
}
const spentOn = (n) => transactions.filter((x) => x.type === "expense" && Number(x.txn_date.slice(8)) === n).reduce((s, x) => s + x.amount, 0).toLocaleString("id-ID");

async function navigation(browser) {
  const t = await screen(browser);
  const navs = () => t.page.locator('nav[aria-label="Primary"]').count();
  const w = await t.words();
  check("four words fill the line", w && w.all.map((x) => x.name).join(" ") === "Month Budgets Reports Settings" && Math.abs(w.all[0].left - w.left) < 6 && Math.abs(w.all[3].right - w.right) < 6 && w.all.every((x, i) => !i || x.left > w.all[i - 1].right), w && JSON.stringify(w.all.map((x) => [Math.round(x.left), Math.round(x.right)])));
  check("the open page takes the room", w && w.all[0].current === "page" && w.all.slice(1).every((x) => !x.current && x.width < w.all[0].width * 0.75));
  check("one navigation, without the header of the phone", (await navs()) === 1 && (await t.page.locator("header").count()) === 0);
  await t.page.locator("nav a", { hasText: "Settings" }).click();
  await t.page.waitForURL(BASE + "/settings");
  await sleep(300);
  const s = await t.words();
  check("Settings is one of the words, and signing out is there", s && s.all[3].current === "page" && s.all.filter((x) => x.current).length === 1 && s.all[3].width > s.all[0].width * 1.5 && (await t.page.getByRole("button", { name: "Log out" }).count()) === 1);
  await t.context.setOffline(true);
  check("says Offline on every page", await t.page.locator("nav .status", { hasText: "Offline" }).waitFor().then(() => true, () => false));
  await t.context.setOffline(false);
  await t.page.locator("nav a", { hasText: "Month" }).click();
  await t.page.locator("#month-search").fill("gojek");
  await t.page.setViewportSize({ width: 1000, height: 800 });
  await sleep(400);
  const kept = await t.page.locator("#month-search").inputValue();
  check("under 1024px the tab bar, and what was typed stays", (await navs()) === 1 && (await t.page.locator("header").count()) === 1 && (await t.page.locator("nav .words").count()) === 0 && kept === "gojek", kept);
  const bar = await t.page.locator("nav").boundingBox();
  check("the tab bar stands at the bottom", Math.abs(bar.y + bar.height - 800) < 1 && bar.height === 68, JSON.stringify(bar));
  await t.context.close();
}

async function moves(browser) {
  const t = await screen(browser, { reduced: false });
  const before = await t.words();
  await t.page.locator("nav a", { hasText: "Reports" }).click();
  const seen = [];
  for (let i = 0; i < 12; i++) { seen.push(await t.words()); await sleep(50); }
  await sleep(400);
  const after = await t.words();
  const between = seen.some((s) => s.all[2].width > before.all[2].width + 5 && s.all[2].width < after.all[2].width - 5);
  const full = [...seen, after].every((s) => Math.abs(s.all[3].right - s.right) < 8);
  check("another page: the words move, and fill the line all the way", between && full && after.all[2].width > before.all[2].width * 1.5, seen.map((s) => Math.round(s.all[2].width)).join(" "));
  await t.context.close();
}

async function keys(browser) {
  const t = await screen(browser, { path: "/budgets" });
  await t.page.keyboard.press("n");
  check("N on Budgets opens the add form", await t.page.locator("#txn-amount").waitFor().then(() => t.page.url() === BASE + "/", () => false), t.page.url());
  await t.page.keyboard.type("25000");
  check("and the amount can be typed at once", (await t.page.locator("#txn-amount").inputValue()).replace(/\\D/g, "") === "25000", await t.page.locator("#txn-amount").inputValue());
  await t.page.keyboard.press("Escape");
  await t.page.locator("#txn-amount").waitFor({ state: "detached" }).catch(() => {});
  await t.page.keyboard.press("/");
  await t.page.keyboard.type("nn/");
  check("/ goes to the search, where keys are letters", (await t.page.locator("#month-search").inputValue()) === "nn/" && (await t.page.locator("#txn-amount").count()) === 0, await t.page.locator("#month-search").inputValue());
  await t.page.locator("#month-search").fill("");
  await t.page.locator("#month-search").blur();
  const was = await t.heading();
  await t.page.keyboard.press("ArrowLeft");
  await sleep(300);
  const back = await t.heading();
  await t.page.keyboard.press("ArrowRight");
  await sleep(300);
  check("left and right are the months", back !== was && (await t.heading()) === was, was + " > " + back);
  await t.day(10).focus();
  await t.page.keyboard.press("ArrowRight");
  await sleep(200);
  check("in the calendar they are the days", (await t.heading()) === was && (await t.day(11).getAttribute("aria-pressed")) === "true");
  await t.page.keyboard.press("Escape");
  await t.page.evaluate(() => document.activeElement.blur());
  await t.page.keyboard.press("Control+ArrowLeft");
  await sleep(200);
  check("with Ctrl they are the browser's", (await t.heading()) === was);
  await t.page.locator("nav a", { hasText: "Reports" }).click();
  await t.page.locator(".figure .line").first().waitFor();
  const report = await t.heading();
  await t.page.keyboard.press("ArrowLeft");
  await sleep(300);
  check("on Reports too", (await t.heading()) !== report, report + " > " + (await t.heading()));
  await t.context.close();
}

async function mouse(browser) {
  const t = await screen(browser, { height: 700 });
  const whole = await t.figure();
  const top = () => t.list().evaluate((el) => el.scrollTop);
  await t.day(10).hover();
  await sleep(200);
  const lit = () => t.page.evaluate(() => { const box = document.querySelector(".list").getBoundingClientRect(); const all = [...document.querySelectorAll(".list h3")]; const on = all.filter((h) => !h.classList.contains("dim")); const r = on[0]?.getBoundingClientRect(); return { on: on.map((h) => h.dataset.day).join(), of: all.length, inView: !!r && r.top >= box.top && r.bottom <= box.bottom }; });
  const l = await lit();
  check("the mouse on a date: what it cost, and its rows in view", (await t.figure()) === spentOn(10) && (await t.caption()).startsWith("Spent on") && l.on === "10" && l.of > 5 && l.inView && (await top()) > 0, (await t.figure()) + " " + JSON.stringify(l));
  const colors = await t.page.evaluate(() => [10, 12].map((n) => getComputedStyle(document.querySelectorAll(".calendar button")[n - 1]).color));
  check("the other dates step back", colors[0] !== colors[1], colors.join(" "));
  await t.shot("hover");
  await t.away();
  check("away again: the month is back, and the list where it was", (await t.figure()) === whole && (await top()) === 0 && (await lit()).on.split(",").length === l.of, await t.figure());
  await t.page.locator(".list li", { hasText: "Sepatu" }).hover();
  await sleep(150);
  check("the mouse on a row lights its date", (await t.page.locator(".calendar button.lit .date").allInnerTexts()).join() === "19" && (await t.figure()) === spentOn(19));
  await t.away();

  await t.day(21).click();
  await sleep(300);
  check("a click keeps the day: only its rows", (await t.figure()) === spentOn(21) && (await t.page.locator(".list li").count()) === transactions.filter((x) => Number(x.txn_date.slice(8)) === 21).length);
  await t.away();
  check("also when the mouse has left", (await t.figure()) === spentOn(21));
  await t.day(21).click();
  await sleep(900);
  await t.away();
  check("a second click brings the month back", (await t.figure()) === whole);
  const cut = await t.page.evaluate(() => [...document.querySelectorAll(".list li span")].filter((s) => s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).overflow === "hidden").length);
  check("no description is cut off, and a day with several expenses has its sum", cut === 0 && (await t.page.locator('.list h3[data-day="21"] span').innerText()) === spentOn(21));
  await t.page.locator(".list li button").first().click();
  await t.page.locator(".beside").waitFor();
  check("a click on a row opens it in the form, beside the calendar", (await t.page.locator("#txn-description").inputValue()) === transactions[0].description && (await t.page.locator(".beside").getByRole("button", { name: "Delete" }).count()) === 1);
  await t.context.close();
}

async function still(browser) {
  const t = await screen(browser, { reduced: false });
  await t.day(16).click();
  await sleep(1200);
  await t.day(16).click();
  const seen = [];
  for (let i = 0; i < 12; i++) { seen.push(await t.caption()); await sleep(50); }
  check("while the dates move under a still mouse, no other day jumps in", seen.every((c) => !c.startsWith("Spent on")), [...new Set(seen)].join(" | "));
  await t.context.close();
}

async function sizes(browser) {
  const all = [[1024, 768], [1024, 600], [1120, 800], [1366, 650], [1440, 900], [1920, 1080], [2560, 1300]];
  for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(async ([width, height]) => {
    const bad = [];
    const t = await screen(browser, { width, height });
    for (const path of ["/", "/budgets", "/reports", "/settings"]) {
      if (path !== "/") { await t.page.locator('nav a[href="' + path + '"]').click(); await t.page.waitForURL(BASE + path); await t.page.locator(".figure .line").first().waitFor(); await sleep(500); }
      await t.shot((path.slice(1) || "month") + "_" + width + "x" + height);
      const o = await t.page.evaluate(() => { const root = document.documentElement; const add = document.querySelector("nav .add").getBoundingClientRect(); const cal = document.querySelector(".calendar"); return { side: root.scrollWidth - root.clientWidth, down: root.scrollHeight - innerHeight, addRight: document.body.getBoundingClientRect().right - add.right, figure: cal && (() => { const line = document.querySelector('.figure .line').getBoundingClientRect(); const row = cal.getBoundingClientRect(); return [Math.round(line.left - row.left), Math.round(row.right - line.right)]; })(), low: [...document.querySelectorAll("nav a, .figures button:not(.calendar button), .list button, .list input, .list select")].filter((e) => e.offsetHeight && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent.trim().slice(0, 12)), calendar: cal && [cal.getBoundingClientRect().bottom, cal.getBoundingClientRect().height, cal.parentElement.getBoundingClientRect().bottom], past: [...document.querySelectorAll("main *")].filter((e) => e.offsetWidth && e.getBoundingClientRect().right > root.clientWidth + 1).length }; });
      if (o.side > 0 || o.past) bad.push(path + " goes past the side");
      if (Math.abs(o.addRight) > 1) bad.push(path + " add block " + o.addRight + " from the edge");
      if (o.low.length) bad.push(path + " low: " + o.low.join(","));
      if (path === "/" && (Math.abs(o.figure[0]) > 12 || Math.abs(o.figure[1]) > 12)) bad.push("figure " + o.figure.join(" and ") + " from the ends of its line");
      if (path === "/" && o.down > 0) bad.push("Month scrolls " + o.down);
      if (path === "/" && (o.calendar[0] > height + 1 || o.calendar[1] < height * 0.35)) bad.push("calendar " + JSON.stringify(o.calendar));
    }
    check(width + "x" + height + ": Month on one screen, nothing past the side, everything 44px high", bad.length === 0, bad.join("; "));
    await t.context.close();
  }));
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const warm = await browser.newPage();
  for (const path of ["/", "/reports", "/budgets", "/settings"]) await warm.goto(BASE + path, { waitUntil: "networkidle" });
  await warm.close();
  const cases = { navigation, moves, keys, mouse, still, sizes };
  const names = process.env.ONLY ? process.env.ONLY.split(",") : Object.keys(cases);
  const run = (name) => cases[name](browser).catch((e) => check(name + " stopped", false, e.message.split("\\n")[0]));
  const some = names.filter((name) => name !== "sizes");
  for (let i = 0; i < some.length; i += 3) await Promise.all(some.slice(i, i + 3).map(run));
  if (names.includes("sizes")) await run("sizes");
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log(results.filter(Boolean).length + " of " + results.length);
  console.log("ALL OK: " + (results.every(Boolean) && errors.length === 0));
})().catch((e) => { console.log("CRASH", e.message); process.exit(1); });`);
