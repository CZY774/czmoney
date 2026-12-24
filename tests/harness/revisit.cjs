// Revisit check: each page shows cached data at once while Supabase and /api are slow (2000ms),
// also after the app was closed and opened again, and its height stays the same when the answers arrive.
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src.replace('const outDir = process.argv[2];', 'const outDir = "out3";') + `
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await mock(context);
  await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
  const page = await context.newPage();
  const nav = (label) => page.locator("nav a:visible", { hasText: label }).first();

  // 1. Fill the cache: one normal visit to each page
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  for (const label of ["Budgets", "Reports", "Settings"]) {
    await nav(label).click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
  }

  // 2. Delay Supabase and /api responses by 2000ms (the mocks still answer, just late)
  const delay = async (route) => { await new Promise((r) => setTimeout(r, 2000)); return route.fallback(); };
  await context.route(SUPA + "/**", delay);
  await context.route(BASE + "/api/**", delay);

  // 3. Revisit each page; read state 300ms after the click
  const checks = {
    Month: { content: 'text=Gaji bulanan >> visible=true' },
    Budgets: { content: 'button.budget:visible' },
    Reports: { content: 'button.category:visible >> text=Everything' },
    Settings: { content: 'h2:visible >> text=Invested' },
  };
  const results = [];
  for (const label of ["Month", "Budgets", "Reports", "Settings"]) {
    await nav(label).click();
    await page.waitForTimeout(300);
    const loadingText = await page.locator("p:visible").filter({ hasText: /^Loading$/ }).count();
    const pulse = await page.locator(".animate-pulse:visible").count();
    const content = await page.locator(checks[label].content).count();
    const deleteBtns = await page.locator("button:visible", { hasText: "Delete" }).count();
    const ok = loadingText === 0 && pulse === 0 && content > 0;
    results.push(ok);
    console.log(label.padEnd(13), "| loadingText:", loadingText, "| pulse:", pulse, "| content:", content, "| delete buttons:", deleteBtns, "|", ok ? "OK" : "FAIL");
    await page.waitForTimeout(2500);
  }

  // 4. Typing during the delay is not overwritten when the profile response arrives
  await nav("Month").click();
  await page.waitForTimeout(300);
  await nav("Settings").click();
  const input = page.locator("#savings-target");
  await input.waitFor({ state: "visible" });
  await input.fill("4567890");
  await page.waitForTimeout(2500);
  const value = await input.inputValue();
  console.log("Settings typed target kept:", value === "4.567.890", "| value:", JSON.stringify(value));
  await page.close();

  // 5. The app closed and opened again on each page
  // The service worker keeps the fonts. Here they come from the disk, so a slow connection does not
  // put the text in another font first, which breaks its lines elsewhere.
  await context.route("**/fonts/*.woff2", (route) => route.fulfill({ path: __dirname + "/../../static/fonts/" + route.request().url().split("/").pop() }));
  const opened = { "/budgets": "Food & Drink", "/reports": "AI summary", "/settings": "3 September 2026" };
  const sizes = [[390, 844], [1440, 900]];
  await Promise.all(sizes.flatMap(([width, height]) => Object.entries(opened).map(async ([path, word]) => {
    const again = await context.newPage();
    await again.setViewportSize({ width, height });
    await again.addInitScript((word) => {
      const seen = (window.__seen = { waited: false, heights: [] });
      const look = () => {
        const main = document.querySelector("main");
        if (main) {
          seen.waited ||= /^Loading$/m.test(main.innerText) || main.querySelector(".animate-pulse") !== null;
          const last = seen.heights.at(-1);
          if (main.textContent.toLowerCase().includes(word.toLowerCase()) && (!last || Math.abs(main.scrollHeight - last[1]) > 2)) seen.heights.push([Math.round(performance.now()), main.scrollHeight]);
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, word);
    await again.goto(BASE + path);
    await again.waitForFunction(() => window.__seen.heights.length > 0, null, { timeout: 20000 });
    await again.waitForTimeout(5000);
    const seen = await again.evaluate(() => window.__seen);
    const ok = !seen.waited && seen.heights.length === 1;
    results.push(ok);
    console.log("opened again", path.padEnd(9), "at", width, "| Loading or skeleton:", seen.waited, "| [ms, height]:", JSON.stringify(seen.heights), "|", ok ? "OK" : "FAIL");
    await again.close();
  })));

  // 6. The first visit after signing in. Month has read the other pages ahead, and each opens
  // filled, with one height. "early" opens Reports before that is done, with every answer at
  // another time: what is under the AI summary comes in one go, and nothing on screen moves.
  const phone = async (ahead) => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    await mock(c);
    const net = { ms: 200, asked: [] };
    const late = async (route) => {
      const url = new URL(route.request().url());
      const other = url.pathname.startsWith("/api/") || url.searchParams.get("select")?.includes("monthly_limit") || url.pathname.endsWith("investment_snapshots");
      if (other && !url.pathname.endsWith("/version")) net.asked.push(url.pathname.split("/").pop());
      await new Promise((r) => setTimeout(r, other ? (ahead?.[url.pathname.split("/").pop()] ?? ahead?.rest ?? net.ms) : net.ms));
      return route.fallback();
    };
    await c.route(SUPA + "/**", late);
    await c.route(BASE + "/api/**", late);
    await c.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
    const p = await c.newPage();
    await p.goto(BASE + "/");
    await p.locator(".calendar.ready").waitFor();
    const visit = async (path, word, ms) => {
      await p.evaluate(([path, word]) => {
        const seen = (window.__visit = { waited: false, apart: 0, empty: 0, moved: [], heights: [] });
        const tops = {};
        const main = document.querySelector("main");
        const look = () => {
          if (window.__visit !== seen) return;
          if (location.pathname === path && !main.querySelector(".calendar")) {
            seen.waited ||= /^Loading$/m.test(main.innerText);
            if (main.querySelector(".category") && !main.querySelector(".letters")) seen.apart++;
            if (main.querySelector("#h-targets") && !main.querySelector("dt")) seen.empty++;
            for (const h of main.querySelectorAll("h2[id]")) {
              const top = Math.round(h.getBoundingClientRect().top + scrollY);
              if (Math.abs(top - (tops[h.id] ??= top)) > 2) { seen.moved.push(h.id + " " + (top - tops[h.id])); tops[h.id] = top; }
            }
            if (main.textContent.toLowerCase().includes(word) && Math.abs(main.scrollHeight - (seen.heights.at(-1) ?? 0)) > 2) seen.heights.push(main.scrollHeight);
          }
          requestAnimationFrame(look);
        };
        look();
      }, [path, word]);
      await p.locator('a[href="' + path + '"]:visible').first().click();
      await p.waitForTimeout(ms);
      return p.evaluate(() => window.__visit);
    };
    return { p, c, net, visit };
  };
  const first = await phone();
  await first.p.waitForTimeout(2500);
  const prepared = first.net.asked.length;
  first.net.ms = 2000;
  for (const [path, word] of [["/reports", "transport is steady"], ["/budgets", "no limit yet"], ["/settings", "3 september 2026"]]) {
    const seen = await first.visit(path, word, 3200);
    const ok = !seen.waited && !seen.apart && seen.heights.length === 1;
    results.push(ok);
    console.log("first visit ", path.padEnd(9), "at 390 | Loading:", seen.waited, "| list without letters:", seen.apart, "| heights:", JSON.stringify(seen.heights), "|", ok ? "OK" : "FAIL");
  }
  first.net.asked.length = 0;
  first.net.ms = 0;
  await first.p.goto(BASE + "/", { waitUntil: "networkidle" });
  await first.p.waitForTimeout(500);
  const once = prepared > 0 && first.net.asked.length === 0;
  results.push(once);
  console.log("Month reads the other pages once:", prepared, "requests, then", first.net.asked.length, first.net.asked.join(), "|", once ? "OK" : "FAIL");
  await first.c.close();
  for (const [label, times] of [["insights last", { rest: 800, "ai-summary": 1400, insights: 2200 }], ["insights first", { rest: 2200, "ai-summary": 1400, insights: 800 }]]) {
    const early = await phone(times);
    const seen = await early.visit("/reports", "ai summary", 4000);
    const whole = await early.p.evaluate(() => document.querySelectorAll("#h-targets, #h-insights").length === 2);
    const calm = whole && !seen.apart && !seen.empty && seen.moved.length === 0 && seen.heights.length <= 2;
    results.push(calm);
    console.log("early visit  /reports  at 390 |", label, "| list without letters:", seen.apart, "| Targets without lines:", seen.empty, "| moved:", JSON.stringify(seen.moved), "| heights:", JSON.stringify(seen.heights), "|", calm ? "OK" : "FAIL");
    await early.c.close();
  }

  // 7. A page left before its font is there does not throw. A new context has no font yet.
  await Promise.all([["/", "/budgets"], ["/budgets", "/reports"], ["/reports", "/budgets"]].map(async ([from, to]) => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    await mock(c);
    await c.route((url) => url.pathname.endsWith(".woff2"), async (route) => { await new Promise((r) => setTimeout(r, 5000)); return route.continue().catch(() => {}); });
    await c.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); }, [STORAGE_KEY, JSON.stringify(session)]);
    const p = await c.newPage(), errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(BASE + from, { waitUntil: "commit" });
    await p.locator("main .figure").first().waitFor({ state: "attached" });
    await p.waitForTimeout(300);
    const waiting = await p.evaluate(() => [...document.fonts].some((f) => f.status === "loading"));
    await p.locator('a[href="' + to + '"]:visible').first().click();
    await p.locator("main .figure .line i").first().waitFor({ state: "attached", timeout: 20000 });
    await p.waitForTimeout(300);
    const ok = waiting && errors.length === 0;
    results.push(ok);
    console.log("left early   " + from.padEnd(9), "| font on its way:", waiting, "| errors:", JSON.stringify(errors), "|", ok ? "OK" : "FAIL");
    await c.close();
  }));
  await browser.close();
  console.log("ALL OK:", results.every(Boolean) && value === "4.567.890");
})();`);
