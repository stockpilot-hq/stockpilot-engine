// The recorded whole-app run (spec 321, #330). On a fresh local database it:
//   1. starts the local app (api/testsupport/previewseed/local.ts, SEED=none) serving web/dist;
//   2. runs the Jobs named in tools/e2e/jobs.json through the Job platform with STOCKPILOT_REPLAY=py/tests/fixtures/real
//      (every request answers from a recording; none reaches the network) and sends their payloads to the app;
//   3. opens every section named in tools/e2e/checks.json in Chromium at 1440 px and 400 px, in English and Bengali.
// A check is { screen, section, expect: [regex], expect_bn: [regex], forbid: [text], as_of: true, max_open_ms } and may add:
//   path      the page to open (default /<screen>);  selector  what to read (default [data-pane="<section>"]);
//   pick      the text of a list row to click first (the docked pane changes; on a phone it opens full screen);
//   search    a symbol to type into the top-bar search and open from its results (the tab is kept, the stock opens in the pane);
//   click     a regex (or a list of them, pressed in turn) for the text of a tab, button or checkbox label to press first
//             (a screen's List / Table switch, the chart's range buttons and layer menu);
//   attrs     [{ selector, name, expect: regex }]: an element's attribute must match (the chart's data-markers);
//   hover     a selector inside the section to move the mouse over (the chart's readout shows the bar under it);
//   requests  { "<url part>": n }: exactly n responses came from urls holding the part (a stored screen opens in one request);
//   widths    sizes to run at (default both);  visible / hidden: { "<size>": [selector] } that must (not) show at that size.
// jobs.json may add `backfill` ({ jobs, from, to }: a run of the long-history recordings before the main one), `results_backfill` (the same shape, and `symbols` to narrow the stocks: a run after the main one that reaches the results back to 2024, as production's backfill does) and `trades` (INVENTED buys and sells the chart draws as dots, like `holdings`) and `watchlist`: symbols starred in the app before the pages open (owner rows, so a run has a list to pick from),
// and `analyse` ({ day, stocks }): the Analyse Job runs for each stock after the platform Jobs, on the fake model (STOCKPILOT_FAKE_MODEL),
// and `holdings` (with `holdings_synced_at`): INVENTED holdings written as one Kite sync before the pages open (owner data never
// enters the public repo, so a run has none of its own).
// Needs: `pnpm --filter @stockpilot/web build` done, `uv sync --frozen --project py`, and `playwright` resolvable
// (NODE_PATH=$(npm root -g) where it is installed globally). Exits 1 on any failure.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => JSON.parse(readFileSync(join(root, "tools/e2e", f), "utf8"));
const shots = process.env.SHOTS;
const PORT = Number(process.env.PORT ?? 8791);
const KEY = "k".repeat(40); // the local app's ingest key (api/testsupport/previewseed/local.ts)
const SIZES = [
  ["1440px", 1440, 900],
  ["400px", 400, 800],
];

const started = Date.now();
const BUDGET_MS = 5 * 60_000; // the CI job stops at 8 min and spends the first minutes on the build
const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

async function startApp(dir) {
  const base = `http://127.0.0.1:${PORT}`;
  // a stray app already on the port would answer for ours and the run would read its data: stop instead
  if (
    await fetch(`${base}/api/ping`).then(
      () => true,
      () => false,
    )
  )
    throw new Error(`something already answers on port ${PORT}; stop it or set PORT`);
  const child = spawn("npx", ["tsx", "api/testsupport/previewseed/local.ts"], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), SEED: "none", SQLITE_PATH: join(dir, "app.db") },
    stdio: "ignore",
    detached: true, // its own process group: npx starts the app two processes down, and stopping must take them all
  });
  const stop = () => {
    try {
      process.kill(-child.pid);
    } catch {}
  };
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${base}/api/ping`)).status < 500) return { base, stop };
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error("the local app did not start");
}

/** Model data production holds and the recordings do not (tools/e2e/prefill.py): priced funds the master list has never heard of. */
function prefill(dir, mode) {
  const r = spawnSync(
    "uv",
    [
      "run",
      "--frozen",
      "--project",
      "py",
      "python",
      "tools/e2e/prefill.py",
      join(dir, "releases"),
      join(root, "tools/e2e/jobs.json"),
      mode,
    ],
    { cwd: root, encoding: "utf8" },
  );
  console.log(`${r.stdout}${r.stderr}`.trimEnd());
  check(r.status === 0, `the model store holds the ${mode}`);
  return r.status === 0;
}

/** The Jobs of `names` (a Job or a group of config/jobs.json), registry order, less the ones jobs.json lists as `unrecorded`. */
function jobNames(names, skip = []) {
  const registry = JSON.parse(readFileSync(join(root, "config/jobs.json"), "utf8"));
  const all = Object.keys(registry);
  return all.filter(
    (n) => !skip.includes(n) && names.some((x) => x === n || registry[n].group === x),
  );
}

function runJobs(dir, spec) {
  const jobs = jobNames(spec.jobs, spec.unrecorded);
  const args = [
    "run",
    "--frozen",
    "--project",
    "py",
    "python",
    "tools/e2e/replay_run.py", // the platform entry, with the recordings' whole-market answers made from the per-stock ones
    "--jobs",
    jobs.join(","),
    "--local",
    join(dir, "releases"),
  ];
  if (spec.from) args.push("--from", spec.from);
  if (spec.to) args.push("--to", spec.to);
  // per-stock sources (the filing indexes) ask for the stocks the recording holds, not the whole master list
  args.push(
    "--symbols",
    (
      spec.symbols ??
      JSON.parse(readFileSync(join(root, "py/tests/fixtures/real/PLAN.json"), "utf8")).symbols
    ).join(","),
  );
  const r = spawnSync("uv", args, {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      STOCKPILOT_REPLAY: join(root, "py/tests/fixtures/real"),
      STOCKPILOT_API_URL: `http://127.0.0.1:${PORT}`,
      STOCKPILOT_INGEST_KEY: KEY,
      STOCKPILOT_FAKE_MODEL: "1",
    },
  });
  console.log(r.stdout.trimEnd());
  if (r.stderr.trim()) console.log(r.stderr.trimEnd());
  check(r.status === 0, `the Jobs ran on the recordings: ${jobs.join(", ")}`);
  return r.status === 0;
}

/** The deploy's own live-site check (tools/live-check) against this local app: the one "site is up" request (#512). */
function runLiveCheck(base) {
  const r = spawnSync("node", ["tools/live-check/live-check.mjs"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, APP_URL: base },
  });
  console.log(`${r.stdout}${r.stderr}`.trimEnd());
  check(r.status === 0, "the live-site check passes: the app is up");
}

/** The Analyse Job for each stock jobs.json names, once the stock payloads are in (the fake model answers; no Claude runs). */
function runAnalyse(spec) {
  for (const symbol of spec.analyse?.stocks ?? []) {
    const r = spawnSync(
      "uv",
      [
        "run",
        "--frozen",
        "--project",
        "py",
        "python",
        "-m",
        "stockpilot.platform",
        "--jobs",
        "analyse",
        "--local",
        mkdtempSync(join(tmpdir(), "analyse-")),
        "--subject",
        symbol,
        "--from",
        spec.analyse.day,
        "--to",
        spec.analyse.day,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          STOCKPILOT_API_URL: `http://127.0.0.1:${PORT}`,
          STOCKPILOT_INGEST_KEY: KEY,
          STOCKPILOT_FAKE_MODEL: "1",
        },
      },
    );
    if (r.status !== 0) console.log(`${r.stdout}\n${r.stderr}`.trimEnd());
    check(r.status === 0, `the Analyse Job ran for ${symbol} on the fake model`);
  }
}

/** Stars the symbols one second apart, so the newest is the top row of the Watchlist whatever the clock does. */
async function seedWatchlist(base, symbols) {
  for (const id of symbols) {
    const res = await fetch(`${base}/api/watchlist`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, kind: "stock" }),
    });
    check(res.ok, `starred ${id} on the Watchlist (${res.status})`);
    await new Promise((r) => setTimeout(r, 1100));
  }
}

/** Writes the invented holdings as one Kite sync into the local app's database. */
function seedHoldings(dir, holdings, at) {
  const db = new DatabaseSync(join(dir, "app.db"));
  const add = db.prepare(
    "insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values ('invented', 'kite', ?, 'stock', ?, null, ?, ?)",
  );
  for (const h of holdings) add.run(at, h.symbol, h.quantity, h.avg_price);
  db.close();
  check(true, `synced ${holdings.length} invented holdings (${at})`);
}

/** Writes the invented trades (owner data never enters the public repo) the chart draws as dots. */
function seedTrades(dir, trades) {
  const db = new DatabaseSync(join(dir, "app.db"));
  const add = db.prepare(
    "insert into trades (trade_key, account, source, source_ref, kind, symbol, isin, side, trade_date, quantity, price) values (?, 'invented', 'kite', ?, 'stock', ?, null, ?, ?, ?, ?)",
  );
  trades.forEach((t, i) =>
    add.run(`invented-${i}`, `invented-${i}`, t.symbol, t.side, t.date, t.quantity, t.price),
  );
  db.close();
  check(true, `added ${trades.length} invented trades`);
}

async function openSection(browser, base, c, [size, width, height], lang) {
  if (c.widths && !c.widths.includes(width)) return;
  const tag = `${c.screen}.${c.section} ${size} ${lang}${c.pick ? ` (row ${c.pick})` : ""}${c.search ? ` (search ${c.search})` : ""}${c.click ? ` (${[c.click].flat().join(", ")})` : ""}`;
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript((l) => localStorage.setItem("sp.lang", l), lang);
  const page = await ctx.newPage();
  const bad = [];
  page.on("pageerror", (e) => bad.push(e.message));
  const asked = [];
  page.on("response", (r) => {
    asked.push(r.url());
    if (r.status() >= 500) bad.push(`${r.status()} ${r.url()}`);
  });
  let t0 = Date.now();
  await page.goto(`${base}${c.path ?? `/${c.screen}`}`);
  const sel = c.selector ?? `[data-pane="${c.section}"]`;
  let text = "";
  let ms = 0;
  try {
    if (c.pick) {
      // Opening the screen is checked by the checks that pick nothing; here the clock times the pane changing.
      await page.locator("button.lrow", { hasText: c.pick }).first().waitFor({ timeout: 15000 });
      t0 = Date.now();
      await page.locator("button.lrow", { hasText: c.pick }).first().click();
    }
    if (c.search) {
      // Type into the top-bar search and open the result whose symbol is exactly `search`: the tab stays, the stock opens in its pane.
      const box = page.getByRole("searchbox");
      await box.waitFor({ timeout: 15000 });
      await page.waitForSelector("[data-pane], [data-testid^=banner-]", { timeout: 15000 });
      t0 = Date.now();
      await box.fill(c.search);
      await page
        .locator(".search-row > button:not(.search-star)")
        .filter({ has: page.locator("b", { hasText: new RegExp(`^${c.search}$`) }) })
        .first()
        .click({ timeout: 15000 });
    }
    for (const [i, name] of [c.click ?? []].flat().entries()) {
      const re = new RegExp(name);
      const target = page
        .locator("[role=tab], button, label")
        .filter({ hasText: re })
        .or(page.getByRole("button", { name: re }))
        .first();
      await target.waitFor({ timeout: 15000 });
      if (i === 0) t0 = Date.now();
      await target.click();
    }
    await page.waitForSelector(
      c.selector ? sel : `${sel}:not([aria-busy="true"]) :is(p, h2, h3, table, dl, div)`,
      { timeout: 15000 },
    );
    await page.waitForFunction(
      (s) => !document.querySelector(`:is(${s}) [data-testid$="-loading"]`),
      sel,
      { timeout: 15000 },
    );
    ms = Date.now() - t0;
    if (c.hover) {
      const target = page.locator(`${sel} ${c.hover}`).first();
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (box) {
        // near the top edge: the trade dots sit on the price line, and a dot under the mouse takes the hover from the chart
        const top = box.y + Math.min(12, box.height / 4);
        await page.mouse.move(box.x + box.width * 0.4, top);
        await page.mouse.move(box.x + box.width * 0.45, top, { steps: 4 });
      }
      await page.waitForTimeout(300);
    }
    text = (await page.locator(sel).first().textContent()) ?? "";
  } catch (e) {
    check(false, `${tag}: the section did not draw (${e.message.split("\n")[0]})`);
    await ctx.close();
    return;
  }
  const want = lang === "bn" && c.expect_bn ? c.expect_bn : c.expect;
  for (const re of want ?? []) {
    const found = new RegExp(re).test(text);
    check(found, `${tag}: shows /${re}/`);
    if (!found) console.log(`     it shows: ${text.replace(/\s+/g, " ").trim().slice(0, 400)}`);
  }
  for (const bit of c.forbid ?? [])
    check(!text.toLowerCase().includes(bit.toLowerCase()), `${tag}: no "${bit}"`);
  if (c.as_of) {
    const line =
      (await page
        .locator(`${sel} [data-testid$="-asof"]`)
        .first()
        .textContent()
        .catch(() => "")) ?? "";
    check(/\d{4}|[০-৯]{4}/.test(line), `${tag}: has an "as of" line (${line.trim()})`);
  }
  for (const a of c.attrs ?? []) {
    const got = (await page.locator(a.selector).first().getAttribute(a.name)) ?? "";
    check(
      new RegExp(a.expect).test(got),
      `${tag}: ${a.selector} ${a.name}="${got}" matches /${a.expect}/`,
    );
  }
  if (c.requests) await page.waitForLoadState("networkidle");
  for (const [part, n] of Object.entries(c.requests ?? {})) {
    const got = asked.filter((u) => u.includes(part)).length;
    check(got === n, `${tag}: ${got} request(s) to ${part} (want ${n})`);
  }
  for (const q of c.visible?.[size] ?? [])
    check(await page.locator(q).first().isVisible(), `${tag}: ${q} is visible`);
  for (const q of c.hidden?.[size] ?? [])
    check(!(await page.locator(q).first().isVisible()), `${tag}: ${q} is hidden`);
  check(!/\b(undefined|NaN|\[object)\b/.test(text), `${tag}: no undefined / NaN`);
  check(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
    `${tag}: no sideways scroll`,
  );
  check(bad.length === 0, `${tag}: no page errors or 5xx ${bad.slice(0, 2)}`);
  check(
    ms <= (c.max_open_ms ?? 1000),
    `${tag}: opened in ${ms} ms (limit ${c.max_open_ms ?? 1000})`,
  );
  if (shots)
    await page.screenshot({
      path: `${shots}/${c.screen}-${c.section}-${size}-${lang}.png`,
      fullPage: true,
    });
  await ctx.close();
}

/** The browser keeps stored screens: a tab opened a second time asks the run pointer and never the screen, and the app's fonts load. */
async function warmOpen(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const asked = [];
  const fonts = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  page.on("response", (r) => {
    if (r.url().endsWith(".woff2")) fonts.push(r.status());
  });
  await page.goto(`${base}/market`, { waitUntil: "networkidle" });
  const screens = () => asked.filter((u) => u.startsWith("/api/screen/") && u.endsWith("/market"));
  check(
    screens().length === 1,
    `first open of Market: ${screens().length} screen request(s) (want 1)`,
  );
  await page.click('a[href="/today"]');
  await page.waitForLoadState("networkidle");
  await page.click('a[href="/market"]');
  await page.waitForSelector("[data-pane=market-card]");
  await page.waitForLoadState("networkidle");
  check(
    screens().length === 1,
    `second open of Market: ${screens().length} screen request(s) in all (want 1)`,
  );
  check(
    asked.filter((u) => u === "/api/pointer/run").length >= 2,
    "the second open asks the run pointer again",
  );
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
  );
  check(
    loaded.some((f) => f.includes("Google Sans Flex")),
    `the Latin font loads (${loaded.join(", ") || "none"})`,
  );
  check(
    fonts.length > 0 && fonts.every((c) => c === 200),
    `font files answered ${fonts.join(", ")}`,
  );
  await ctx.close();
}

async function main() {
  if (!existsSync(join(root, "web/dist/index.html")))
    throw new Error("build the web first: pnpm --filter @stockpilot/web build");
  const { chromium } = require("playwright");
  const dir = mkdtempSync(join(tmpdir(), "recorded-"));
  const app = await startApp(dir);
  const browser = await chromium.launch();
  try {
    const spec = read("jobs.json");
    // the one-time backfill first (the long-history recordings), then the recent window on top, as production runs them
    prefill(dir, "priced funds");
    // the corporate actions production holds (the weekly Job's table) go in once the backfill has priced the stocks they belong to
    if (
      (!spec.backfill || (runJobs(dir, spec.backfill) && prefill(dir, "corporate actions"))) &&
      runJobs(dir, spec) &&
      (!spec.results_backfill || runJobs(dir, spec.results_backfill))
    ) {
      runLiveCheck(app.base);
      runAnalyse(spec);
      seedHoldings(dir, spec.holdings ?? [], spec.holdings_synced_at);
      seedTrades(dir, spec.trades ?? []);
      await seedWatchlist(app.base, spec.watchlist ?? []);
      for (const c of read("checks.json").checks)
        for (const size of SIZES)
          for (const lang of ["en", "bn"]) {
            // each wait is finite, but a screen that fails every case still adds up: say so instead of being cancelled by CI's job timeout
            if (Date.now() - started > BUDGET_MS) {
              check(
                false,
                `out of time (${BUDGET_MS / 60000} min) before ${c.screen}.${c.section}`,
              );
              throw new Error("the checks ran out of time");
            }
            await openSection(browser, app.base, c, size, lang);
          }
      await warmOpen(browser, app.base);
    }
  } finally {
    await browser.close();
    app.stop();
  }
  console.log(failures.length ? `\n${failures.length} failed` : "\nall passed");
  process.exit(failures.length ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
