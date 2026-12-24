// The error page: addresses that do not exist, a page that does not load, offline. Pass a folder for screenshots.
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src.replace('const outDir = process.argv[2];', 'const outDir = process.argv[2] || "out3";') + `
const { mkdirSync } = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [], errors = [];
const check = (name, ok, extra = "") => { results.push(!!ok); console.log((ok ? "ok   " : "FAIL ") + name + (extra === "" ? "" : "  [" + extra + "]")); };
const SHOTS = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function phone(browser, { width = 390, height = 844, inside = true, reduced = true, worker = true } = {}) {
  const small = width < 1000;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: small, hasTouch: small, reducedMotion: reduced ? "reduce" : "no-preference", serviceWorkers: worker ? "allow" : "block" });
  context.setDefaultTimeout(8000);
  await mock(context);
  if (inside) await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(width + ": " + e.message));
  const t = { page, context };
  t.open = async (path) => { const answer = await page.goto(BASE + path, { waitUntil: "load" }); await page.locator("h1").first().waitFor(); await sleep(700); return answer.status(); };
  // The letters that can be seen, how wide each is and which color
  t.letters = () => page.evaluate(() => { const box = document.querySelector(".way-out"); if (!box) return null; const r = box.getBoundingClientRect(); const all = [...box.querySelectorAll("b")].filter((b) => getComputedStyle(b).visibility !== "hidden").map((b) => { const l = b.getBoundingClientRect(); return { char: b.textContent, left: l.left - r.left, right: l.right - r.left, color: getComputedStyle(b).color }; }); return { word: all.map((l) => l.char).join(""), all, width: r.width, height: r.height, bottom: r.bottom }; });
  t.text = () => page.evaluate(() => (document.querySelector("main") || document.body).innerText.replace(/\\s+/g, " "));
  t.shot = (name) => SHOTS && page.screenshot({ path: SHOTS + "/error_" + name + ".png" });
  // The files of the pages, on the dev server and in a build. The service worker
  // has them all, so a page only fails to load without it.
  t.block = () => context.route((url) => /routes\\/(reports|budgets)\\/\\+page\\.svelte|immutable\\/nodes\\//.test(url.pathname), (route) => route.abort());
  return t;
}
const BLUE = "rgb(47, 98, 255)", GREY = "rgb(86, 91, 103)", ORANGE = "rgb(236, 131, 90)";

async function typo(browser) {
  const t = await phone(browser);
  const status = await t.open("/budgtes");
  const text = await t.text(), l = await t.letters();
  check("a mistyped address: says so, names it, and offers the closest page", status === 404 && text.includes("There is no page here") && text.includes("/budgtes is not an address in this app.") && text.includes("Budgets is the closest."), text.slice(0, 160));
  check("BUDGETS fills the line, in blue", l && l.word === "BUDGETS" && Math.abs(l.all[0].left) < 4 && Math.abs(l.all.at(-1).right - l.width) < 4 && l.all.every((x) => x.color === BLUE), l && JSON.stringify([l.word, l.all[0].left, l.all.at(-1).right, l.width]));
  check("no way back out of the app in a new tab", (await t.page.getByRole("button", { name: "Go back" }).count()) === 0);
  await t.shot("typo");
  await t.page.getByRole("link", { name: "Open Budgets" }).click().catch(() => {});
  check("a tap on the word opens it", await t.page.waitForURL(BASE + "/budgets").then(() => true, () => false));
  await t.context.close();
}

async function matches(browser) {
  const t = await phone(browser);
  const wrong = [];
  for (const [path, name] of [["/report", "Reports"], ["/setings/x", "Settings"], ["/dashboard/2024", "Month"], ["/budget?x=reports", "Budgets"], ["/ngawur", "Month"], ["/%F0%9F%98%80", "Month"], ["/%3Cimg%20src=x%3E", "Month"], ["/a-very-long-address-that-nobody-will-ever-type-by-hand", "Month"]]) {
    await t.open(path);
    if ((await t.page.getByRole("link", { name: "Open " + name, exact: true }).count()) !== 1) wrong.push(path);
  }
  check("eight addresses lead to the page they resemble, or to Month", wrong.length === 0, wrong.join(", "));
  await t.open("/ngawur");
  check("an address that resembles nothing says that", (await t.text()).includes("Nothing comes close to it. Tap the word for Month."));
  await t.open("/%3Cimg%20src=x%3E");
  check("an address is text, not markup", (await t.text()).includes("/<img src=x>") && (await t.page.locator("main img").count()) === 0);
  await t.context.close();
}

async function turning(browser) {
  const t = await phone(browser, { reduced: false });
  await t.page.goto(BASE + "/budgtes", { waitUntil: "load" });
  await t.page.locator(".way-out b").first().waitFor().catch(() => {});
  const first = await t.letters();
  const orange = first ? first.all.filter((l) => l.color === ORANGE).map((l) => l.char).join("") : "";
  await sleep(2600);
  const last = await t.letters();
  check("first what was typed, with the wrong letter in orange, then the page", first && first.word === "BUDGTES" && orange === "T" && last.word === "BUDGETS" && last.all.every((l) => l.color === BLUE), first && first.word + " " + orange + " > " + last.word);
  await t.context.close();
}

async function broken(browser) {
  const t = await phone(browser, { worker: false });
  await t.open("/");
  await t.page.waitForLoadState("networkidle");
  await t.block();
  await t.page.locator('a[href="/reports"]:visible').first().click();
  await t.page.getByRole("heading", { name: /did not load|broke/ }).waitFor();
  await sleep(500);
  const text = await t.text(), l = await t.letters();
  check("a page that does not load: says so, without promises", text.includes("This page did not load") && text.includes("Transactions that are not sent yet stay on this device.") && text.includes("Error 500") && !text.includes("looking into"), text.slice(0, 200));
  const wide = l ? l.all.map((x) => x.right - x.left) : [];
  check("its name with the widths out of order", l && l.word === "REPORTS" && Math.max(...wide) > 2 * Math.min(...wide), wide.map(Math.round).join(", "));
  await t.shot("broken");
  await t.page.getByRole("button", { name: "Go back" }).click();
  check("Go back goes to the page before", await t.page.locator(".calendar").first().waitFor().then(() => t.page.url() === BASE + "/", () => false));
  await t.page.locator('a[href="/reports"]:visible').first().click();
  await t.page.getByRole("heading", { name: /did not load|broke/ }).waitFor();
  await t.page.locator('a[href="/budgets"]:visible').first().click();
  await t.page.waitForURL(BASE + "/budgets");
  await sleep(700);
  const second = await t.letters();
  check("a second page that does not load has its own name", second && second.word === "BUDGETS", second && second.word);
  await t.page.locator('a[href="/reports"]:visible').first().click();
  await t.page.waitForURL(BASE + "/reports");
  await t.context.unrouteAll({ behavior: "ignoreErrors" });
  await mock(t.context);
  await t.page.getByRole("button", { name: "Try Reports again" }).click().catch(() => {});
  check("a tap on the word loads it again", await t.page.getByText("Everything").first().waitFor().then(() => true, () => false));
  await t.context.close();
}

async function offline(browser) {
  const t = await phone(browser, { worker: false });
  await t.open("/");
  await t.page.waitForLoadState("networkidle");
  await t.block();
  await t.context.setOffline(true);
  await t.page.locator('a[href="/reports"]:visible').first().click();
  await t.page.locator("h1").filter({ hasText: /offline|broke/ }).waitFor();
  await sleep(500);
  const text = await t.text(), l = await t.letters();
  check("offline: says why, and the word is grey and cannot be tapped", text.includes("You are offline") && text.includes("This device does not have Reports yet.") && l && l.all.every((x) => x.color === GREY) && (await t.page.locator(".way-out").isDisabled()), text.slice(0, 160));
  await t.shot("offline");
  await t.context.unrouteAll({ behavior: "ignoreErrors" });
  await mock(t.context);
  await t.context.setOffline(false);
  check("back online: the page opens by itself", await t.page.getByText("Everything").first().waitFor().then(() => true, () => false));
  await t.context.close();
}

async function outside(browser) {
  const t = await phone(browser, { inside: false });
  await t.open("/auth/logn");
  const l = await t.letters();
  check("signed out: the closest is Sign in, under the name of the app", l && l.word === "SIGNIN" && (await t.page.locator("main").count()) === 1 && (await t.page.getByRole("link", { name: "CZmoneY" }).count()) === 1);
  await t.shot("outside");
  await t.page.getByRole("link", { name: "Open Sign in" }).click().catch(() => {});
  check("and it opens", await t.page.waitForURL(BASE + "/auth/login").then(() => true, () => false));
  await t.open("/budgtes");
  check("pages behind the sign-in are not offered", (await t.page.getByRole("link", { name: "Open Home" }).count()) === 1);
  await t.context.close();
}

async function sizes(browser) {
  const all = [[280, 653], [320, 568], [360, 800], [390, 844], [430, 932], [667, 375], [768, 1024], [1024, 768], [1120, 800], [1440, 900], [1920, 1080]];
  for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(async ([width, height]) => {
    const bad = [];
    for (const [path, inside, word] of [["/an-address-that-is-long/setings", true, "SETTINGS"], ["/auth/regster", false, "CREATE"]]) {
      const t = await phone(browser, { width, height, inside });
      await t.open(path);
      const l = await t.letters();
      const o = await t.page.evaluate(() => { const nav = [...document.querySelectorAll("nav")].map((n) => n.getBoundingClientRect()).find((r) => r.top > 0 && r.width > r.height); return { side: document.documentElement.scrollWidth - document.documentElement.clientWidth, down: document.documentElement.scrollHeight - innerHeight, free: nav ? nav.top : innerHeight, low: [...document.querySelectorAll("main a, main button")].filter((e) => e.offsetHeight && e.offsetHeight < 44).length }; });
      if (!l || l.word !== word) { bad.push(path + " shows " + (l && l.word)); await t.context.close(); continue; }
      if (o.side > 0) bad.push(path + " scrolls sideways");
      if (o.low) bad.push(path + " low targets");
      if (l.height < 150 || Math.abs(l.all[0].left) > 4 || Math.abs(l.all.at(-1).right - l.width) > 4 || l.all.some((x, i) => i && x.left < l.all[i - 1].right - 1)) bad.push(path + " word " + Math.round(l.height));
      if (height >= 650 && (o.down > 0 || l.bottom > o.free)) bad.push(path + " does not fit, " + o.down);
      await t.shot((inside ? "in_" : "out_") + width);
      await t.context.close();
    }
    check(width + "x" + height + ": fits, nothing cut, everything 44px high", bad.length === 0, bad.join("; "));
  }));
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const warm = await browser.newPage();
  for (const path of ["/", "/reports", "/budgets", "/auth/login"]) await warm.goto(BASE + path, { waitUntil: "networkidle" });
  await warm.close();
  const cases = { typo, matches, turning, broken, offline, outside, sizes };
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
