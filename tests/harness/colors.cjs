// Donut colors on /reports: "No Category" never takes a palette color ahead of a named category.
// Usage: node colors.cjs <outDir>   (BASE_URL optional, default http://localhost:5173)
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src + `
const PALETTE_FILE = __dirname + "/../../src/lib/config/chartPalette.ts";
const palSrc = fs.readFileSync(PALETTE_FILE, "utf8");
const PALETTE = (palSrc.split("CHART_PALETTE = [")[1].split("] as const")[0].match(/#[0-9a-fA-F]{6}/g) || []);
const OTHER_HEX = palSrc.match(/CHART_OTHER_COLOR = "(#[0-9a-fA-F]{6})"/)[1];
const PAL_HEX = PALETTE.map((h) => h.toLowerCase());
const OTHER_HEX_L = OTHER_HEX.toLowerCase();
const NO_CAT = "No Category";

// This month's expenses. [name or null, amount]; null is an uncategorized row.
const monthRows = (spec) => spec.map(([name, amount], i) => ({
  id: "m" + i, user_id: UID, txn_date: day(1), category_id: null, type: "expense", amount,
  description: "row " + i, created_at: day(1) + "T10:00:00Z", categories: name ? { name } : null,
}));
// Trends that contain only the given names (the default fixture has 9 names, so it fills the slots itself).
const trendsOf = (names, period) => {
  const months = [];
  for (let i = period - 1; i >= 0; i--) months.push(ym(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return { months, categories: names.map((name) => ({ name, amounts: months.map(() => 100000) })) };
};

// Reads the donut legend: [{ label, color }], color = the legend marker fill (lowercase hex).
function readDonutLegend() {
  const out = [];
  for (const c of document.querySelectorAll(".apexcharts-canvas")) {
    if (!c.querySelector(".apexcharts-pie")) continue;
    for (const s of c.querySelectorAll(".apexcharts-legend-series")) {
      const label = ((s.querySelector(".apexcharts-legend-text") || {}).textContent || "").trim();
      const path = s.querySelector(".apexcharts-legend-marker path");
      out.push({ label, color: path ? (path.getAttribute("fill") || "").toLowerCase() : "" });
    }
  }
  return out;
}

const colorOf = (legend, label) => { const x = legend.find((i) => i.label === label); return x ? x.color : null; };
const paletteIndex = (c) => PAL_HEX.indexOf(c);

async function runScenario(browser, title, rows, trendNames, expect) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  await mock(context);
  await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
  await context.route((u) => u.origin === SUPA && u.pathname === "/rest/v1/transactions", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return json(route, rows);
  });
  // Phase a holds the trends response, so yearTrend is still null. Phase b releases it.
  let release;
  const gate = new Promise((r) => { release = r; });
  let holding = true;
  await context.route((u) => u.pathname === "/api/reports/category-trends", async (route) => {
    if (holding) await gate;
    const period = Number(new URL(route.request().url()).searchParams.get("period") || 12);
    return json(route, { success: true, data: trendNames ? trendsOf(trendNames, period) : trends(period) });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
  await page.goto(BASE + "/reports", { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => Array.from(document.querySelectorAll(".apexcharts-canvas")).some((c) => c.querySelector(".apexcharts-pie") && c.querySelector(".apexcharts-legend-series")), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  const results = [];
  const legendA = await page.evaluate(readDonutLegend);
  results.push(["a before yearTrend", legendA]);
  holding = false;
  release();
  await page.waitForTimeout(1500);
  const legendB = await page.evaluate(readDonutLegend);
  results.push(["b after yearTrend", legendB]);
  await context.close();

  const lines = [];
  let ok = true;
  for (const [phase, legend] of results) {
    const desc = legend.map((i) => i.label + "=" + (paletteIndex(i.color) >= 0 ? "p" + paletteIndex(i.color) : (i.color === OTHER_HEX_L ? "other-gray" : i.color))).join(", ");
    const r = expect(phase, legend);
    ok = ok && r.ok;
    lines.push("  " + phase + ": " + desc + " -> " + (r.ok ? "PASS" : "FAIL") + (r.why ? " (" + r.why + ")" : ""));
  }
  console.log(title + (errors.length ? " pageerrors=" + JSON.stringify(errors) : ""));
  lines.forEach((l) => console.log(l));
  if (errors.length) ok = false;
  return ok;
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE });
  const SIX = ["Food & Drink", "Transport", "Shopping", "Bills & Utilities", "Entertainment", "Healthcare"];
  const THREE = ["Food & Drink", "Transport", "Shopping"];
  const rows6 = monthRows([[null, 5000000], [SIX[0], 900000], [SIX[1], 800000], [SIX[2], 700000], [SIX[3], 600000], [SIX[4], 500000], [SIX[5], 400000]]);
  const rows3 = monthRows([[null, 3000000], [THREE[0], 900000], [THREE[1], 800000], [THREE[2], 700000]]);

  const noCatPaletteFree = (phase, legend) => {
    const c = colorOf(legend, NO_CAT);
    // Absent (folded into Other) or gray is fine; a palette color is not.
    if (c === null || c === OTHER_HEX_L) return { ok: true };
    return { ok: paletteIndex(c) < 0, why: "No Category has palette color p" + paletteIndex(c) };
  };
  const six = (phase, legend) => {
    const r = noCatPaletteFree(phase, legend);
    if (!r.ok) return r;
    // Before yearTrend loads, the 6 named categories are the only ranking, so all 6 take slots.
    // After it loads, the 12-month ranking decides which named categories get slots, so only No Category is checked.
    if (phase.indexOf("b") === 0) return r;
    const named = legend.filter((i) => i.label !== NO_CAT && i.label !== "Lainnya");
    const bad = named.filter((i) => paletteIndex(i.color) < 0);
    return { ok: bad.length === 0, why: bad.length ? "named without palette: " + bad.map((i) => i.label).join(",") : "" };
  };
  const three = (phase, legend) => {
    const exp = [[THREE[0], 0], [THREE[1], 1], [THREE[2], 2], [NO_CAT, 3]];
    const bad = exp.filter(([name, idx]) => colorOf(legend, name) !== PAL_HEX[idx]);
    return { ok: bad.length === 0, why: bad.length ? bad.map(([n, i]) => n + " expected p" + i + " got " + (colorOf(legend, n) === null ? "missing" : (paletteIndex(colorOf(legend, n)) >= 0 ? "p" + paletteIndex(colorOf(legend, n)) : colorOf(legend, n))) ).join("; ") : "" };
  };

  const s1 = await runScenario(browser, "S6: No Category largest + 6 named", rows6, null, six);
  const s2 = await runScenario(browser, "S3: No Category largest + 3 named (trends hold only those 3)", rows3, THREE, three);
  await browser.close();
  console.log("ALL OK: " + (s1 && s2));
})();
`);
