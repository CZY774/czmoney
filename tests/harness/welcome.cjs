// Welcome modal (4 steps) at narrow and landscape phone sizes, plus desktop.
// Usage: node welcome.cjs <outDir>   (BASE_URL optional, default http://localhost:5173)
const src = require("fs").readFileSync(__dirname + "/form.cjs", "utf8").split("// ---- form check")[0];
eval(src + `
const VIEWPORTS = [[280, 653], [320, 568], [360, 740], [390, 844], [667, 375], [1440, 900]];
const MODAL_SEL = '[role="dialog"][aria-labelledby="modal-title"]';
const PROFILE_URL = SUPA + "/rest/v1/profiles";

// Profile with onboarding_completed false. Registered after mock(), so it wins over the shared fixture.
async function openWithOnboardingOpen(context) {
  await mock(context);
  await context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("checklist_dismissed", "true"); } catch {} }, [STORAGE_KEY, JSON.stringify(session)]);
  const pending = Object.assign({}, profile, { onboarding_completed: false });
  await context.route((url) => url.href.indexOf(PROFILE_URL) === 0, async (route) => {
    const req = route.request();
    if (req.method() !== "GET") return route.fallback();
    const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    return json(route, single ? pending : [pending]);
  });
}

// Runs in the page. Measures the open modal at the current step (scroll reset to the top first).
function measureWelcomeStep(sel) {
  const dlg = document.querySelector(sel);
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = { vw, vh, problems: [] };
  if (!dlg) { out.problems.push("modal not found"); return out; }
  const sheet = dlg.firstElementChild;
  const scroller = sheet.querySelector(".overflow-y-auto");
  if (scroller) scroller.scrollTop = 0;
  const sr = sheet.getBoundingClientRect();
  out.sheetBox = [Math.round(sr.left), Math.round(sr.top), Math.round(sr.right), Math.round(sr.bottom)];
  out.sheetH = Math.round(sr.height);
  out.sheetFits = sr.left >= -0.5 && sr.right <= vw + 0.5 && sr.top >= -0.5 && sr.bottom <= vh + 0.5;
  out.scrollerScrollable = !!scroller && scroller.scrollHeight > scroller.clientHeight + 1;
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) out.problems.push("page horizontal overflow " + de.scrollWidth + ">" + de.clientWidth);
  const stepEl = sheet.querySelector("p");
  out.stepText = stepEl ? stepEl.textContent.trim() : "";
  // horizontal overflow or clipped text inside the modal
  for (const el of sheet.querySelectorAll("*")) {
    if (el.clientWidth === 0) continue;
    if (el.scrollWidth > el.clientWidth + 1) {
      const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
      out.problems.push((hasText ? "clipped text " : "overflow ") + el.tagName.toLowerCase() + " \\"" + (el.textContent || "").trim().slice(0, 30) + "\\" " + el.scrollWidth + ">" + el.clientWidth);
    }
  }
  const btns = Array.from(sheet.querySelectorAll("button"));
  const find = (re) => btns.find((b) => re.test(b.textContent.trim()));
  const named = { skip: find(/^Skip$/), back: find(/^Back$/), next: find(/^(Next|Get started)$/) };
  out.buttons = {};
  const boxes = [];
  for (const k of ["skip", "back", "next"]) {
    const b = named[k];
    if (!b) { out.buttons[k] = null; continue; }
    const r = b.getBoundingClientRect();
    const inView = r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh;
    out.buttons[k] = { label: b.textContent.trim(), box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], h: Math.round(r.height), inView };
    if (r.height < 43.5) out.problems.push(k + " height " + Math.round(r.height));
    if (!inView) out.problems.push(k + " not fully in viewport");
    boxes.push([k, r]);
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i][1], b = boxes[j][1];
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.problems.push(boxes[i][0] + " overlaps " + boxes[j][0]);
  }
  return out;
}

// Runs in the page. Scrolls a button into view inside the modal and checks a tap at its centre reaches it.
function reachWelcomeButton(args) {
  const sel = args[0], label = args[1];
  const dlg = document.querySelector(sel);
  if (!dlg) return false;
  const b = Array.from(dlg.querySelectorAll("button")).find((x) => x.textContent.trim() === label);
  if (!b) return false;
  b.scrollIntoView({ block: "center" });
  const r = b.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const ok = cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight;
  const hit = ok ? document.elementFromPoint(cx, cy) : null;
  const reachable = !!hit && b.contains(hit);
  const scroller = dlg.querySelector(".overflow-y-auto");
  if (scroller) scroller.scrollTop = 0;
  return reachable;
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE });
  let allOk = true;

  for (const [vw, vh] of VIEWPORTS) {
    const mobile = vw < 768;
    const context = await browser.newContext({ viewport: { width: vw, height: vh }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await openWithOnboardingOpen(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));
    const upserts = [];
    page.on("request", (r) => { if (r.url().indexOf(PROFILE_URL) === 0 && r.method() !== "GET") upserts.push(r.postData() || ""); });
    await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForSelector(MODAL_SEL, { state: "visible", timeout: 15000 });
    await page.waitForTimeout(400);

    const problems = [];
    const steps = [];
    for (let step = 1; step <= 4; step++) {
      const m = await page.evaluate(measureWelcomeStep, MODAL_SEL);
      m.step = step;
      const expectBack = step > 1;
      if (!!m.buttons.back !== expectBack) m.problems.push("back button " + (expectBack ? "missing" : "present on step 1"));
      if (!m.stepText.startsWith("Step " + step + " of 4")) m.problems.push("step text is " + JSON.stringify(m.stepText));
      // a button that is below the fold must still be reachable by scrolling inside the modal
      m.reachable = {};
      for (const k of ["skip", "back", "next"]) {
        const b = m.buttons[k];
        if (b && !b.inView) m.reachable[k] = await page.evaluate(reachWelcomeButton, [MODAL_SEL, b.label]);
      }
      await page.screenshot({ path: path.join(outDir, vw + "x" + vh + "_step" + step + ".png") });
      steps.push(m);
      if (step < 4) await page.locator(MODAL_SEL).getByRole("button", { name: "Next", exact: true }).click();
      await page.waitForTimeout(250);
    }
    for (const m of steps) for (const p of m.problems) problems.push("step" + m.step + ": " + p);
    const anyTaller = steps.some((m) => !m.sheetFits);

    // Click through to "Get started"
    await page.locator(MODAL_SEL).getByRole("button", { name: "Get started", exact: true }).click();
    const closed = await page.waitForFunction((sel) => !document.querySelector(sel), MODAL_SEL, { timeout: 5000 }).then(() => true, () => false);
    await page.waitForTimeout(300);
    const completedSent = upserts.some((b) => b.indexOf("onboarding_completed") >= 0 && b.indexOf("true") >= 0);
    if (!closed) problems.push("modal did not close after Get started");
    if (!completedSent) problems.push("no profiles update with onboarding_completed true (" + upserts.length + " writes)");
    if (errors.length) problems.push("page errors: " + errors.join(" | "));

    const ok = problems.length === 0;
    allOk = allOk && ok;
    const sheetInfo = steps.map((m) => "s" + m.step + "=" + m.sheetH + "/" + vh + (m.sheetFits ? "" : " (taller)")).join(" ");
    const reach = steps.map((m) => "s" + m.step + ":" + Object.keys(m.reachable).map((k) => k + "=" + m.reachable[k]).join(",")).filter((x) => x.slice(-1) !== ":").join(" ");
    console.log(vw + "x" + vh + " " + (ok ? "OK" : "FAIL") + " | sheet " + sheetInfo + (anyTaller ? " | footer reachable by scroll: " + (reach || "n/a") : "") + " | closed=" + closed + " completedWrite=" + completedSent + (problems.length ? "\\n   " + problems.join("\\n   ") : ""));
    await context.close();
  }

  // Skip on a fresh load at 390
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await openWithOnboardingOpen(context);
    const page = await context.newPage();
    const upserts = [];
    page.on("request", (r) => { if (r.url().indexOf(PROFILE_URL) === 0 && r.method() !== "GET") upserts.push(r.postData() || ""); });
    await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForSelector(MODAL_SEL, { state: "visible", timeout: 15000 });
    await page.locator(MODAL_SEL).getByRole("button", { name: "Skip", exact: true }).click();
    const closed = await page.waitForFunction((sel) => !document.querySelector(sel), MODAL_SEL, { timeout: 5000 }).then(() => true, () => false);
    await page.waitForTimeout(300);
    const completedSent = upserts.some((b) => b.indexOf("onboarding_completed") >= 0 && b.indexOf("true") >= 0);
    const skipOk = closed && completedSent;
    allOk = allOk && skipOk;
    console.log("390x844 skip on fresh load " + (skipOk ? "OK" : "FAIL") + " | closed=" + closed + " completedWrite=" + completedSent);
    await context.close();
  }

  await browser.close();
  console.log("ALL OK: " + allOk);
})();
`);
