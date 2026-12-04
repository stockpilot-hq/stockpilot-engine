// The recorded whole-app run (spec 321, #330). On a fresh local database it:
//   1. starts the local app (api/src/previewseed/local.ts, SEED=none) serving web/dist;
//   2. runs the Jobs named in tools/e2e/jobs.json through the Job platform with STOCKPILOT_REPLAY=py/tests/fixtures/replay
//      (every request answers from a recording; none reaches the network) and sends their payloads to the app;
//   3. opens every section named in tools/e2e/checks.json in Chromium at 1440 px and 400 px, in English and Bengali.
// A check is { screen, section, expect: [regex], expect_bn: [regex], forbid: [text], as_of: true, max_open_ms }.
// Needs: `pnpm --filter @stockpilot/web build` done, `uv sync --frozen --project py`, and `playwright` resolvable
// (NODE_PATH=$(npm root -g) where it is installed globally). Exits 1 on any failure.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => JSON.parse(readFileSync(join(root, "tools/e2e", f), "utf8"));
const shots = process.env.SHOTS;
const PORT = Number(process.env.PORT ?? 8791);
const KEY = "k".repeat(40); // the local app's ingest key (api/src/previewseed/local.ts)
const SIZES = [
  ["1440px", 1440, 900],
  ["400px", 400, 800],
];

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

async function startApp(dir) {
  const child = spawn("npx", ["tsx", "api/src/previewseed/local.ts"], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), SEED: "none", SQLITE_PATH: join(dir, "app.db") },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${base}/api/ping`)).status < 500) return { base, stop: () => child.kill() };
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error("the local app did not start");
}

function runJobs(dir, spec) {
  const args = [
    "run",
    "--frozen",
    "--project",
    "py",
    "python",
    "-m",
    "stockpilot.platform",
    "--jobs",
    spec.jobs.join(","),
    "--local",
    join(dir, "releases"),
  ];
  if (spec.from) args.push("--from", spec.from);
  if (spec.to) args.push("--to", spec.to);
  const r = spawnSync("uv", args, {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      STOCKPILOT_REPLAY: join(root, "py/tests/fixtures/replay"),
      STOCKPILOT_API_URL: `http://127.0.0.1:${PORT}`,
      STOCKPILOT_INGEST_KEY: KEY,
    },
  });
  console.log(r.stdout.trimEnd());
  if (r.stderr.trim()) console.log(r.stderr.trimEnd());
  check(r.status === 0, `the Jobs ran on the recordings: ${spec.jobs.join(", ")}`);
  return r.status === 0;
}

async function openSection(browser, base, c, [size, width, height], lang) {
  const tag = `${c.screen}.${c.section} ${size} ${lang}`;
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript((l) => localStorage.setItem("sp.lang", l), lang);
  const page = await ctx.newPage();
  const bad = [];
  page.on("pageerror", (e) => bad.push(e.message));
  page.on("response", (r) => r.status() >= 500 && bad.push(`${r.status()} ${r.url()}`));
  const t0 = Date.now();
  await page.goto(`${base}/${c.screen}`);
  const sel = `[data-pane="${c.section}"]`;
  let text = "";
  try {
    await page.waitForSelector(`${sel}:not([aria-busy="true"]) :is(p, h2, h3, table, dl, div)`, {
      timeout: 15000,
    });
    await page.waitForFunction(
      (s) => !document.querySelector(`${s} [data-testid$="-loading"]`),
      sel,
      { timeout: 15000 },
    );
    text = (await page.textContent(sel)) ?? "";
  } catch (e) {
    check(false, `${tag}: the section did not draw (${e.message.split("\n")[0]})`);
    await ctx.close();
    return;
  }
  const ms = Date.now() - t0;
  const want = lang === "bn" && c.expect_bn ? c.expect_bn : c.expect;
  for (const re of want ?? []) check(new RegExp(re).test(text), `${tag}: shows /${re}/`);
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

async function main() {
  if (!existsSync(join(root, "web/dist/index.html")))
    throw new Error("build the web first: pnpm --filter @stockpilot/web build");
  const { chromium } = require("playwright");
  const dir = mkdtempSync(join(tmpdir(), "recorded-"));
  const app = await startApp(dir);
  const browser = await chromium.launch();
  try {
    if (runJobs(dir, read("jobs.json"))) {
      for (const c of read("checks.json").checks)
        for (const size of SIZES)
          for (const lang of ["en", "bn"]) await openSection(browser, app.base, c, size, lang);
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
