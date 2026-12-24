// From 1024px: the words across the top and the keys. Pass a folder for screenshots.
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

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const warm = await browser.newPage();
  for (const path of ["/", "/reports", "/budgets", "/settings"]) await warm.goto(BASE + path, { waitUntil: "networkidle" });
  await warm.close();
  const cases = { navigation, moves, keys };
  const names = process.env.ONLY ? process.env.ONLY.split(",") : Object.keys(cases);
  const run = (name) => cases[name](browser).catch((e) => check(name + " stopped", false, e.message.split("\\n")[0]));
  await Promise.all(names.map(run));
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log(results.filter(Boolean).length + " of " + results.length);
  console.log("ALL OK: " + (results.every(Boolean) && errors.length === 0));
})().catch((e) => { console.log("CRASH", e.message); process.exit(1); });`);
