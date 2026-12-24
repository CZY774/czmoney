// The signed-out pages: landing, sign in, create account, reset password, new password.
// Usage: node auth.cjs [outDir]   With a folder, it also saves a screenshot of every page and size.
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0].replace("const outDir = process.argv[2];", 'const outDir = "out3";');

async function main() {
  const shots = process.argv[2];
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE });
  const results = [];
  const errors = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (label, ok, extra = "") => { results.push(!!ok); console.log((ok ? "PASS " : "FAIL ") + label + (extra !== "" ? " " + extra : "")); };

  async function open(path, options = {}) {
    const { width = 390, height = 844, motion = "reduce", signedIn = false, until = "networkidle", offline = false } = options;
    const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 1100, hasTouch: width < 1100, reducedMotion: motion });
    await mock(context);
    const sent = [];
    // What Supabase answers, by the last part of the path. Without an entry it succeeds.
    const answers = {};
    await context.route(SUPA + "/auth/v1/**", (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fallback();
      const url = new URL(request.url());
      const name = url.pathname.split("/").pop();
      sent.push({ name, method: request.method(), url });
      if (answers[name] === "none") return route.abort("connectionfailed");
      if (answers[name]) return json(route, { code: "test", msg: answers[name][1] }, answers[name][0]);
      if (name === "signup") return json(route, session.user);
      if (name === "recover") return json(route, {});
      return route.fallback();
    });
    if (signedIn) await context.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem("seeded")) { localStorage.setItem(k, v); sessionStorage.setItem("seeded", "1"); } } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
    await context.addInitScript(() => {
      window.__transitions = 0;
      const start = document.startViewTransition;
      if (start) document.startViewTransition = function (...args) { window.__transitions++; return start.apply(this, args); };
    });
    // Without a connection the dev server could not send the page, so only the browser says it is offline
    if (offline) {
      await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => !!window.name }));
      answers.user = [500, "no connection"];
    }
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.setDefaultNavigationTimeout(30000);
    page.on("pageerror", (e) => errors.push(path + ": " + String(e.message).slice(0, 160)));
    await page.goto(BASE + path, { waitUntil: until });
    return {
      page, context, sent, answers,
      path: () => new URL(page.url()).pathname,
      count: (name, method) => sent.filter((s) => s.name === name && (!method || s.method === method)).length,
      send: async () => { await page.locator(".send").click(); await sleep(400); },
      error: async () => (await page.locator(".page .error").allInnerTexts()).join("|").trim(),
      title: () => page.locator("h1 .sr-only").innerText(),
      toasts: () => page.evaluate(() => window.__toasts.map((t) => t.text)),
    };
  }

  // The figure as it is drawn, not what a screen reader hears
  const figure = (page) => page.evaluate(() => [...document.querySelectorAll(".figure .line")].pop()?.textContent ?? "");
  const caption = (page) => page.locator(".caption").innerText();
  const ended = (page) => page.waitForFunction(() => document.querySelector(".calendar.ready") && !document.querySelector(".calendar.playing"), null, { timeout: 15000 });
  const day = (page, n) => page.getByRole("button", { name: new RegExp("^" + n + " December") });
  // The amounts differ on every visit. Each date says what it cost: the first is the whole month.
  const costs = (page) => page.evaluate(() => {
    const each = [...document.querySelectorAll(".calendar button")].map((b) => Number((b.getAttribute("aria-label").split("spent Rp ")[1] || "0").split(",")[0].replaceAll(".", "")));
    return [each.reduce((a, b) => a + b, 0), ...each].map((n) => n.toLocaleString("id-ID"));
  });

  async function landing() {
    const t = await open("/", { motion: "no-preference", until: "load" });
    await t.page.locator(".calendar.ready.playing").waitFor();
    check("landing plays the month", true);
    await ended(t.page);
    const cost = await costs(t.page);
    check("landing says that it is an example", await t.page.getByText("Example, not your data").isVisible());
    check("landing ends on the whole month", (await figure(t.page)) === cost[0] && cost[0].length === 9 && (await caption(t.page)) === "One month of spending, in Rp", await figure(t.page));
    await day(t.page, 9).click();
    await sleep(900);
    check("landing a tap shows what that day cost", (await figure(t.page)) === cost[9] && (await caption(t.page)) === "9 December: Kopi susu", (await caption(t.page)) + ", " + (await figure(t.page)));
    await day(t.page, 9).click();
    await sleep(900);
    check("landing a second tap brings the month back", (await figure(t.page)) === cost[0]);
    await t.page.locator(".go").click();
    await t.page.waitForURL("**/auth/register");
    check("landing Create account opens out of its button", (await t.page.evaluate(() => window.__transitions)) === 1);
    await t.context.close();

    const u = await open("/", { motion: "no-preference", until: "load" });
    await u.page.locator(".calendar.ready.playing").waitFor();
    await sleep(600);
    await day(u.page, 1).click();
    await sleep(900);
    check("landing a tap while it plays ends the play", (await u.page.locator(".calendar.playing").count()) === 0 && (await figure(u.page)) === (await costs(u.page))[1], (await caption(u.page)) + ", " + (await figure(u.page)));
    await u.context.setOffline(true);
    await u.page.locator(".toast").first().waitFor();
    await sleep(300);
    const gap = await u.page.evaluate(() => document.querySelector(".go").getBoundingClientRect().top - document.querySelector(".toast").getBoundingClientRect().bottom);
    check("landing a toast stays above the buttons", gap >= 0, "gap=" + gap.toFixed(1));
    await u.context.close();

    const v = await open("/", { until: "load" });
    await v.page.locator(".calendar.ready").waitFor();
    await sleep(300);
    check("landing with reduced motion the month is there at once", (await v.page.locator(".calendar.playing").count()) === 0 && (await figure(v.page)) === (await costs(v.page))[0]);
    check("landing has other amounts on another visit", (await costs(v.page))[0] !== cost[0], cost[0] + ", then " + (await costs(v.page))[0]);
    await v.page.locator(".go").click();
    await v.page.waitForURL("**/auth/register");
    check("landing with reduced motion the page just changes", (await v.page.evaluate(() => window.__transitions)) === 0);
    await v.context.close();
  }

  async function login() {
    const t = await open("/auth/login");
    await t.send();
    check("login empty: says which field and goes there", (await t.error()) === "Enter your email address." && (await t.page.evaluate(() => document.activeElement.id)) === "email", await t.error());
    await t.page.locator("#email").fill("bukan email");
    await t.send();
    check("login an address that is not one", (await t.error()) === "Enter your email address.");
    await t.page.locator("#email").fill("uji@example.com");
    await t.send();
    check("login without a password", (await t.error()) === "Enter your password.", await t.error());
    check("login nothing was sent so far", t.count("token") === 0);
    await t.page.locator("#password").fill("salah123");
    await t.page.getByRole("button", { name: "Show password" }).click();
    check("login Show shows the password and keeps it", (await t.page.locator("#password").getAttribute("type")) === "text" && (await t.page.locator("#password").inputValue()) === "salah123");
    t.answers.token = [400, "Invalid login credentials"];
    await t.send();
    check("login a wrong password is said on the page", (await t.error()) === "Invalid login credentials" && t.path() === "/auth/login", await t.error());
    delete t.answers.token;
    await t.send();
    await t.page.locator('nav[aria-label="Primary"] a[aria-label="Add transaction"]').waitFor();
    check("login lands on Month", t.path() === "/" && (await t.page.locator(".landing").count()) === 0);
    await t.context.close();
  }

  async function register() {
    const t = await open("/auth/register");
    await t.page.locator("#email").fill("uji@example.com");
    await t.page.locator("#password").pressSequentially("abc");
    await t.page.locator("#confirmPassword").fill("abc");
    await t.send();
    check("register a short password", (await t.error()) === "The password needs at least 6 characters.", await t.error());
    await t.page.locator("#password").fill("rahasia1");
    await t.page.locator("#confirmPassword").fill("rahasia2");
    await t.send();
    check("register two different passwords", (await t.error()) === "The two passwords are different.", await t.error());
    check("register nothing was sent so far", t.count("signup") === 0);
    await t.page.locator("#confirmPassword").fill("rahasia1");
    t.answers.signup = [422, "User already registered"];
    await t.send();
    check("register an error from the server is said on the page", (await t.error()) === "User already registered", await t.error());
    delete t.answers.signup;
    await t.send();
    check("register then the page says Email sent, with the address and no toast", (await t.title()) === "Email sent" && (await t.page.locator(".page main").innerText()).includes("uji@example.com") && (await t.toasts()).length === 0, await t.title());
    if (shots) await t.page.screenshot({ path: shots + "/register-sent_390.png" });
    await t.page.getByRole("link", { name: "Back to sign in" }).click();
    await t.page.waitForURL("**/auth/login");
    check("register Back to sign in", true);
    await t.context.close();
  }

  async function forgot() {
    const t = await open("/auth/forgot-password");
    await t.page.locator("#email").fill("uji@example.com");
    t.answers.recover = [429, "Email rate limit exceeded"];
    await t.send();
    check("forgot an error from the server is said on the page", (await t.error()) === "Email rate limit exceeded", await t.error());
    delete t.answers.recover;
    await t.send();
    const link = t.sent.filter((s) => s.name === "recover").pop().url.searchParams.get("redirect_to");
    check("forgot then the page says Email sent", (await t.title()) === "Email sent" && link === BASE + "/auth/reset-password", link);
    if (shots) await t.page.screenshot({ path: shots + "/forgot-sent_390.png" });
    await t.context.close();
  }

  async function newPassword() {
    const t = await open("/auth/reset-password", { signedIn: true });
    await t.page.locator("#password").waitFor();
    check("new password stands alone, without the tab bar", (await t.page.locator('nav[aria-label="Primary"]').count()) === 0);
    await t.page.locator("#password").fill("rahasia1");
    await t.page.locator("#confirmPassword").fill("rahasia2");
    await t.send();
    check("new password two different passwords", (await t.error()) === "The two passwords are different." && t.count("user", "PUT") === 0, await t.error());
    await t.page.locator("#confirmPassword").fill("rahasia1");
    await t.send();
    await t.page.waitForURL("**/auth/login");
    // It used to go on to the reset page with "Invalid or expired reset link"
    await sleep(3000);
    check("new password saved once, ends on sign in and stays there", t.path() === "/auth/login" && t.count("user", "PUT") === 1 && (await t.toasts()).join("|") === "Password updated", t.path() + " " + (await t.toasts()).join("|"));
    await t.context.close();

    const u = await open("/auth/reset-password", { until: "load" });
    await u.page.locator(".page .error").waitFor();
    const said = await u.error();
    await u.page.waitForURL("**/auth/forgot-password");
    check("new password without a valid link says so, then asks for the email", said === "This reset link is not valid or has expired.", said);
    await u.context.close();
  }

  // window.name survives a reload, so it says when the connection is back
  async function noConnection() {
    for (const [path, name, fields] of [["/auth/login", "token", 2], ["/auth/register", "signup", 3], ["/auth/forgot-password", "recover", 1]]) {
      const t = await open(path, { offline: true });
      const inputs = await t.page.locator("form input").all();
      for (const input of inputs) await input.fill((await input.getAttribute("id")) === "email" ? "uji@example.com" : "rahasia1");
      await t.send();
      check("offline " + path + ": says so, sends nothing, keeps what was typed", inputs.length === fields && (await t.error()) === "You are offline. Nothing was sent." && t.count(name) === 0 && (await t.page.locator("#email").inputValue()) === "uji@example.com", await t.error());
      await t.page.evaluate(() => { window.name = "online"; });
      await t.send();
      check("offline " + path + ": sends it once the connection is back", t.count(name) === 1, "sent=" + t.count(name));
      await t.context.close();
    }
    const link = "/auth/reset-password#access_token=" + session.access_token + "&refresh_token=test&expires_in=3600&token_type=bearer&type=recovery";
    const u = await open(link, { offline: true, until: "load" });
    await u.page.locator(".page .error").waitFor();
    const said = await u.error();
    await sleep(2600);
    check("offline a reset link: is not called expired, and the page stays", said === "You are offline. Your link is checked when the connection is back." && u.path() === "/auth/reset-password", said + " " + u.path());
    delete u.answers.user;
    await u.page.evaluate(() => { window.name = "online"; window.dispatchEvent(new Event("online")); });
    check("offline a reset link: works once the connection is back", await u.page.locator("#password").waitFor().then(() => true, () => false), u.path());
    await u.context.close();
  }

  // The browser says it is online, but the server cannot be reached or is down
  async function noAnswer() {
    const link = "/auth/reset-password#access_token=" + session.access_token + "&refresh_token=test&expires_in=3600&token_type=bearer&type=recovery";
    for (const [path, name] of [["/auth/login", "token"], ["/auth/register", "signup"], ["/auth/forgot-password", "recover"], [link, "user"]]) {
      const t = await open(path);
      await t.page.locator("form input").first().waitFor();
      for (const input of await t.page.locator("form input").all()) await input.fill((await input.getAttribute("id")) === "email" ? "uji@example.com" : "rahasia1");
      const said = [];
      for (const answer of ["none", [503, "down"]]) { t.answers[name] = answer; await t.send(); said.push(await t.error()); }
      check("no answer " + path.split("#")[0] + ": says that, in words, and can be sent again", said.every((s) => s === "The server did not answer. Check your connection, or try again later.") && (await t.page.locator(".send").isEnabled()), said.join(" / "));
      await t.context.close();
    }
  }

  const SIZES = [[280, 653], [320, 568], [360, 640], [390, 844], [600, 960], [667, 375], [820, 1180], [1024, 768], [1120, 800], [1440, 900], [1920, 1080]];
  const LONG = "nama.yang.panjang.sekali@perusahaan.co.id";

  async function sizes(path) {
    const bad = [];
    for (const [width, height] of SIZES) {
      const t = await open(path, { width, height, signedIn: path === "/auth/reset-password", until: "load" });
      await t.page.locator(path === "/" ? ".calendar.ready:not(.playing)" : "h1.ready b").first().waitFor();
      if (path === "/auth/reset-password") await t.page.locator("#password").waitFor();
      await sleep(250);
      const name = (path === "/" ? "landing" : path.split("/").pop()) + "_" + width;
      if (shots) await t.page.screenshot({ path: shots + "/" + name + ".png" });
      if (path !== "/") {
        await t.send();
        if (!(await t.error())) bad.push(width + ": no error line");
        if (await t.page.locator("#email").count()) await t.page.locator("#email").fill(LONG);
        await sleep(100);
      }
      bad.push(...(await t.page.evaluate((width) => {
        const found = [];
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) found.push("page is " + root.scrollWidth + " wide");
        for (const el of document.querySelectorAll("a, button:not(.calendar button)")) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.height < 43.5 || r.width < 40)) found.push("small target " + el.textContent.trim() + " " + Math.round(r.width) + "x" + Math.round(r.height));
          if (r.right > root.clientWidth + 1) found.push(el.textContent.trim() + " goes past the edge");
        }
        for (const line of document.querySelectorAll("h1 b")) {
          const r = line.getBoundingClientRect();
          const box = line.closest("h1").getBoundingClientRect();
          if (r.right > root.clientWidth + 1 || r.width < box.width * 0.95) found.push("title " + Math.round(r.width) + " of " + Math.round(box.width));
        }
        const email = document.querySelector("#email");
        if (email && email.scrollWidth > email.clientWidth) found.push("long address is cut: " + email.scrollWidth + " of " + email.clientWidth);
        const go = document.querySelector(".go");
        if (go && width < 768 && go.getBoundingClientRect().bottom > innerHeight + 1) found.push("Create account is off screen");
        return found.map((f) => width + ": " + f);
      }, width)));
      await t.context.close();
    }
    check(path + " fits at " + SIZES.length + " sizes", bad.length === 0, bad.join("; "));
  }

  await Promise.all([landing(), login(), register(), forgot()]);
  await Promise.all([newPassword(), sizes("/"), sizes("/auth/login"), sizes("/auth/register")]);
  await Promise.all([sizes("/auth/forgot-password"), sizes("/auth/reset-password"), noConnection(), noAnswer()]);
  await browser.close();
  console.log("pageerrors:", JSON.stringify(errors));
  console.log("ALL OK: " + (results.length > 0 && results.every(Boolean) && errors.length === 0));
}

eval(src + "\n(" + main.toString() + ")().catch((e) => { console.log('CRASH', e.message); process.exit(1); });");
