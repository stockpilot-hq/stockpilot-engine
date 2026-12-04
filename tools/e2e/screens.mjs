// Drives the five release screens and Admin in a real browser (Chromium via Playwright) at desktop and phone width,
// against the app run locally with the invented seed (api/src/previewseed). Not part of the CI gate (it needs a
// browser and a web build); run it by hand before a release:
//   pnpm --filter @stockpilot/web build && node tools/e2e/screens.mjs
// Needs `playwright` resolvable (NODE_PATH=$(npm root -g) where it is installed globally). Exits 1 on any failure.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const shots = process.env.SHOTS; // a folder: screenshots of every screen are written there

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

async function serve(port, seed) {
  const child = spawn("npx", ["tsx", "api/src/previewseed/local.ts"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), SEED: seed ? "yes" : "none" },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/api/ping`)).status < 500) return { base, stop: () => child.kill() };
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error("local app did not start");
}

/** Collects console errors, page errors and failed requests of a page. */
function watch(page) {
  const bad = [];
  page.on("console", (m) => {
    // Zod's eval probe is refused by the content policy and caught; it is the one known message.
    if (m.type() === "error" && !/script-src/.test(m.text())) bad.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => bad.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/api/forced")) bad.push(`${r.status()} ${r.url()}`);
  });
  return bad;
}

const sound = (page, what) =>
  page
    .evaluate(() => ({
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      junk: /\b(undefined|NaN|\[object)\b/.test(document.body.innerText),
      keys:
        document.body.innerText.match(
          /\b(?:shell|today|console|pf|stock|funds|news|worth|record|market|watchlist|admin|v2|v3|panes|mk|documents)\.[a-z][\w.]*/g,
        ) ?? [],
    }))
    .then((r) => {
      check(!r.sideways, `${what}: no sideways scroll`);
      check(!r.junk, `${what}: no undefined / NaN`);
      check(r.keys.length === 0, `${what}: no missing word keys ${r.keys.slice(0, 3)}`);
    });

async function full(base, browser, [size, width, height]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const bad = watch(page);
  const at = (p) => page.goto(base + p, { waitUntil: "networkidle" });
  const tag = (s) => `${size} ${s}`;
  const snap = (n) =>
    shots && page.screenshot({ path: `${shots}/${size}-${n}.png`, fullPage: true });

  // Today: every row names its stock, shows a price, and selects it in the stock pane beside the list.
  await at("/today");
  const rows = await page.$$(".lrow");
  check(rows.length >= 5, tag("today lists stocks"));
  check(
    (await page.textContent(".sk-list")).includes("Aranya Textiles"),
    tag("today shows a name"),
  );
  check(/₹\d/.test(await page.textContent(".lrow")), tag("today shows a price"));
  const text = await page.textContent("main");
  check(!/\d{4}-\d{2}-\d{2}/.test(text), tag("today shows no raw 2026-11-27 date"));
  check(!/No fresh call yet for/.test(text), tag("today has no paragraph of symbols"));
  await sound(page, tag("today"));
  await snap("today");
  await page.waitForSelector("[data-testid=stock-detail] h2", { state: "attached" });
  for (const name of ["Chandra Pharma", "Aranya Textiles"]) {
    await at("/today"); // on a phone the list gives way to the pane, so start from the list each time
    await page.click(`.lrow:has-text("${name}")`);
    await page.waitForFunction(
      (n) => document.querySelector("[data-testid=stock-detail] h2")?.textContent === n,
      name,
    );
    check(true, tag(`today row selects ${name} in the pane`));
  }
  // A star on Today is saved and is still on after a reload (stars load without opening Watchlist).
  await at("/today");
  const star = page.locator(".k-lrowwrap .k-star").first();
  const was = await star.getAttribute("aria-pressed");
  await star.click();
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const now = await page.locator(".k-lrowwrap .k-star").first().getAttribute("aria-pressed");
  check(now !== was, tag("today star survives a reload"));
  await page.locator(".k-lrowwrap .k-star").first().click();
  await page.waitForTimeout(300);

  // Stock pane: name, price, holding, watch star and hide both work.
  await at("/stock?s=ARTX");
  await page.waitForTimeout(400);
  await snap("stock");
  const body = await page.textContent("[data-testid=stock-detail]");
  check(body.includes("Aranya Textiles") && /₹\d/.test(body), tag("stock shows name and price"));
  check(
    (await page.locator("[data-testid=stock-holding]").count()) === 1,
    tag("stock shows what is held"),
  );
  check(/120 shares/.test(body), tag("stock holding quantity"));
  await sound(page, tag("stock"));
  await at("/stock?s=CHPH");
  check(
    (await page.locator("[data-testid=stock-holding-none]").count()) === 1,
    tag("stock not held says so"),
  );
  const watchBtn = page.getByTestId("stock-watch");
  const w0 = await watchBtn.getAttribute("aria-pressed");
  await watchBtn.click();
  await page.waitForTimeout(400);
  check((await watchBtn.getAttribute("aria-pressed")) !== w0, tag("stock watch action toggles"));
  await watchBtn.click();
  await page.waitForTimeout(300);
  await page.getByTestId("stock-hide").click();
  await page.waitForTimeout(300);
  check(
    /Back|snooze/i.test(await page.getByTestId("stock-hide").textContent()),
    tag("stock hide works"),
  );
  await page.getByTestId("stock-hide").click();
  await page.waitForTimeout(300);

  // Search stars and opens, also when already on a stock page.
  await page.fill(".search input", "aranya");
  await page.waitForSelector(".search-results button");
  await page.click(".search-row button >> nth=0");
  await page.waitForTimeout(500);
  check(
    (await page.textContent("[data-testid=stock-detail] h2")) === "Aranya Textiles",
    tag("search opens a stock"),
  );
  await page.fill(".search input", "gagan");
  await page.waitForSelector(".search-results button");
  await page.press(".search input", "Enter");
  await page.waitForTimeout(600);
  check(
    (await page.textContent("[data-testid=stock-detail] h2")) === "Gagan Power",
    tag("search from a stock page moves to the next"),
  );

  // Watchlist: price and date on each row, each row and the table open the pane.
  await at("/watchlist");
  await snap("watchlist");
  const rowCount = await page.locator(".lrow").count();
  check(rowCount >= 3, tag("watchlist has rows"));
  check(/₹\d/.test(await page.textContent(".lrow")), tag("watchlist row shows a price"));
  check((await page.locator(".lrow svg.sp").count()) > 0, tag("watchlist rows draw a small chart"));
  await sound(page, tag("watchlist"));
  for (let i = 0; i < rowCount; i++) {
    await at("/watchlist");
    await page.locator(".lrow").nth(i).click();
    await page.waitForTimeout(250);
    check(
      (await page.locator(".sk-pane h2").first().textContent()).length > 0,
      tag(`watchlist row ${i} opens the pane`),
    );
  }
  await at("/watchlist");
  await page.click(
    "[role=radio]:has-text('Table'), button:has-text('Table'), [role=tab]:has-text('Table')",
  );
  await page.waitForTimeout(250);
  check(
    (await page.locator(".k-table tbody tr").count()) === rowCount,
    tag("watchlist table lists every row"),
  );
  await page.locator(".k-table tbody tr button").first().click();
  await page.waitForTimeout(250);
  check((await page.locator(".sk-pane h2").count()) > 0, tag("watchlist table row opens the pane"));

  // Holdings: names, links, tabs.
  await at("/portfolio");
  await snap("holdings");
  check(
    (await page.textContent("[data-testid=holdings-table]")).includes("Dhruv Logistics"),
    tag("holdings show names"),
  );
  await sound(page, tag("holdings"));
  for (const [t, n] of [
    ["Kite", 4],
    ["Smallcase", 1],
    ["All", 5],
  ]) {
    await page.click(`[role=tab]:has-text("${t}")`);
    check(
      (await page.locator("[data-testid=holdings-table] tbody tr").count()) === n,
      tag(`holdings tab ${t}`),
    );
  }
  await page.click("[data-testid=holdings-table] a >> nth=0");
  await page.waitForSelector("[data-testid=stock-detail] h2");
  check(page.url().includes("/stock?s="), tag("holdings row opens the stock"));

  // Market and news.
  await at("/market");
  await snap("market");
  check(
    (await page.textContent(".mk")).includes("Chandra Pharma wins approval"),
    tag("market shows news"),
  );
  await sound(page, tag("market"));

  // Admin: a section switch writes, and the stock page then shows that section's banner.
  await at("/admin");
  await snap("admin");
  await sound(page, tag("admin"));
  const sw = page.locator('[data-section="stock.similar"] [role=switch]');
  await sw.click();
  await page.waitForTimeout(500);
  await at("/stock?s=ARTX");
  check(
    (await page.locator("[data-testid=banner-stock-similar]").count()) === 1,
    tag("admin section switch banners the section"),
  );
  await at("/admin");
  await page.locator('[data-section="stock.similar"] [role=switch]').click();
  await page.waitForTimeout(400);

  check(bad.length === 0, tag(`no console errors or failed requests ${bad.slice(0, 3)}`));
  await page.close();
}

/** tools/e2e/checks.json: a section that must render at each width in each language, sound and with its words. */
async function sections(base, browser) {
  const { sections } = JSON.parse(readFileSync(resolve(root, "tools/e2e/checks.json"), "utf8"));
  for (const c of sections)
    for (const width of c.widths)
      for (const locale of c.locales) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale });
        const page = await ctx.newPage();
        await page.goto(base + c.path, { waitUntil: "networkidle" });
        const there = await page.locator(c.selector).first().isVisible();
        check(there, `${c.id} ${width}px ${locale}: renders`);
        await sound(page, `${c.id} ${width}px ${locale}`);
        await ctx.close();
      }
}

async function failing(base, browser) {
  // One failing route: Today's read fails, the screen says so and offers Try again; nothing else breaks.
  // The service worker would answer from its stored copy, so it is blocked here.
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  const page = await ctx.newPage();
  await page.route("**/api/today", (r) => r.fulfill({ status: 500, body: "{}" }));
  await page.goto(`${base}/today`, { waitUntil: "networkidle" });
  const shown = await page.waitForSelector("[data-testid=today-failed]", { timeout: 5000 }).then(
    () => true,
    () => false,
  );
  check(shown, "failing /api/today shows Try again");
  await page.close();
  const p2 = await ctx.newPage();
  await p2.route("**/api/stocks/info**", (r) => r.fulfill({ status: 500, body: "{}" }));
  await p2.goto(`${base}/portfolio`, { waitUntil: "networkidle" });
  check(
    (await p2.textContent("[data-testid=holdings-table]")).includes("DHLG"),
    "holdings still list when prices fail",
  );
  await ctx.close();
}

async function empty(base, browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const bad = watch(page);
  for (const p of [
    "/today",
    "/portfolio",
    "/market",
    "/watchlist",
    "/stock?s=ZZZZ",
    "/stock",
    "/admin",
  ]) {
    await page.goto(base + p, { waitUntil: "networkidle" });
    await sound(page, `empty database ${p}`);
  }
  check(
    bad.filter((b) => !/404/.test(b)).length === 0,
    `empty database: no errors ${bad.slice(0, 3)}`,
  );
  await page.close();
}

const browser = await chromium.launch();
const seeded = await serve(8791, true);
const blank = await serve(8792, false);
try {
  // ONLY=sections runs just the checks.json sections (a new section's own check, without the whole walk).
  if (process.env.ONLY !== "sections") {
    for (const s of [
      ["d", 1440, 900],
      ["m", 390, 844],
    ])
      await full(seeded.base, browser, s);
  }
  await sections(seeded.base, browser);
  if (process.env.ONLY !== "sections") {
    await failing(seeded.base, browser);
    await empty(blank.base, browser);
  }
} finally {
  await browser.close();
  seeded.stop();
  blank.stop();
}
console.log(failures.length ? `\n${failures.length} failed` : "\nall passed");
process.exit(failures.length ? 1 : 0);
