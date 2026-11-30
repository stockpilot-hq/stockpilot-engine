// `pnpm shots:local [folder]`: starts the local app on a throwaway database, signs in as the bot, and screenshots
// Today, Holdings, Watchlist, Worth following, Market, News and a stock page at 1440 and 400 px (default folder .local/shots).
// Needs Chromium through Playwright (`require('playwright')`) and a web build (`pnpm --filter @stockpilot/web build`).
import { type ChildProcess, execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// --refusing: the database refuses every query (REFUSE=1 in local.ts); the shots are named refusing-<screen>-<width>.png.
const refusing = process.argv.includes("--refusing");
const out = resolve(
  process.argv.slice(2).find((a) => !a.startsWith("--")) ?? `${root}/.local/shots`,
);
// SHOTS_URL: shoot an app that is already running (the full-stack run, v3.2 #298) instead of starting one on a throwaway database.
// --five: only the five screens (Today, Holdings, Watchlist, Market, the Stock page; SHOTS_STOCK names the stock, default ARTX).
// Every run also writes timings.json beside the shots: how long each screen took to open (to network idle), in ms.
const port = Number(process.env.PORT ?? 8798);
const base = process.env.SHOTS_URL ?? `http://127.0.0.1:${port}`;
const five = process.argv.includes("--five");
const stock = process.env.SHOTS_STOCK ?? "ARTX";
const botKey = "local-bot-key-".repeat(3); // the made-up key local.ts uses

function playwright() {
  const req = createRequire(import.meta.url);
  try {
    return req("playwright");
  } catch {
    return createRequire(`${execSync("npm root -g").toString().trim()}/`)("playwright");
  }
}

const FIVE: [string, string][] = [
  ["today", "/today"],
  ["holdings", "/portfolio"],
  ["watchlist", "/watchlist"],
  ["market", "/market"],
  ["stock", `/stock?s=${stock}`],
];
const SCREENS: [string, string][] = five
  ? FIVE
  : refusing
    ? [
        ["today", "/today"],
        ["watchlist", "/watchlist"],
        ["worth", "/worth"],
        ["holdings", "/portfolio"],
        ["funds", "/funds"],
      ]
    : [
        ["today", "/today"],
        ["holdings", "/portfolio"],
        ["watchlist", "/watchlist"],
        ["worth", "/worth"],
        ["market", "/market"],
        ["news", "/market#news"],
        ["stock", `/stock?s=${stock}`],
        ["funds", "/funds"],
      ];
const WIDTHS: [number, number][] = [
  [1440, 900],
  [400, 860],
];

const timings: { screen: string; width: number; ms: number }[] = [];
let server: ChildProcess | undefined;
try {
  mkdirSync(out, { recursive: true });
  if (!process.env.SHOTS_URL)
    server = spawn("pnpm", ["exec", "tsx", "api/src/previewseed/local.ts"], {
      cwd: root,
      env: {
        ...process.env,
        PORT: String(port),
        SEED: "large",
        ...(refusing ? { REFUSE: "1" } : {}),
        SQLITE_PATH: `${mkdtempSync(`${tmpdir()}/sp-local-`)}/db.sqlite`,
      },
      stdio: process.env.SHOTS_LOG ? "inherit" : "ignore",
    });
  for (let i = 0; ; i++) {
    try {
      // Any answer counts as up: a refusing database answers /api/ping with 503.
      await fetch(`${base}/api/ping`);
      break;
    } catch {}
    if (i > 120) throw new Error("the local app did not start");
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await playwright().chromium.launch();
  for (const [width, height] of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const login = await ctx.request.post(`${base}/login/bot`, {
      headers: { Authorization: `Bearer ${botKey}` },
    });
    if (!login.ok()) throw new Error(`bot sign-in answered ${login.status()}`);
    const page = await ctx.newPage();
    for (const [name, path] of SCREENS) {
      const t0 = Date.now();
      await page.goto(base + path, { waitUntil: "networkidle" });
      timings.push({ screen: name, width, ms: Date.now() - t0 });
      await page.waitForTimeout(600);
      const file = `${out}/${refusing ? "refusing-" : ""}${name}-${width}.png`;
      await page.screenshot({ path: file, fullPage: true });
      console.log(file);
    }
    await ctx.close();
  }
  await browser.close();
  writeFileSync(`${out}/timings.json`, JSON.stringify(timings, null, 1));
} finally {
  server?.kill();
}
