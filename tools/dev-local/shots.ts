// `pnpm shots:local [folder]`: starts the local app on a throwaway database, signs in as the bot, and screenshots
// Today, Holdings, Watchlist, Worth following, Market, News and a stock page at 1440 and 400 px (default folder .local/shots).
// Needs Chromium through Playwright (`require('playwright')`) and a web build (`pnpm --filter @stockpilot/web build`).
import { type ChildProcess, execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(process.argv[2] ?? `${root}/.local/shots`);
const port = Number(process.env.PORT ?? 8798);
const base = `http://127.0.0.1:${port}`;
const botKey = "local-bot-key-".repeat(3); // the made-up key local.ts uses

function playwright() {
  const req = createRequire(import.meta.url);
  try {
    return req("playwright");
  } catch {
    return createRequire(`${execSync("npm root -g").toString().trim()}/`)("playwright");
  }
}

const SCREENS: [string, string][] = [
  ["today", "/today"],
  ["holdings", "/portfolio"],
  ["watchlist", "/watchlist"],
  ["worth", "/worth"],
  ["market", "/market"],
  ["news", "/market#news"],
  ["stock", "/stock?s=ARTX"],
  ["funds", "/funds"],
];
const WIDTHS: [number, number][] = [
  [1440, 900],
  [400, 860],
];

let server: ChildProcess | undefined;
try {
  mkdirSync(out, { recursive: true });
  server = spawn("pnpm", ["exec", "tsx", "api/src/previewseed/local.ts"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      SEED: "large",
      SQLITE_PATH: `${mkdtempSync(`${tmpdir()}/sp-local-`)}/db.sqlite`,
    },
    stdio: "ignore",
  });
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/api/ping`)).status < 500) break;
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
      await page.goto(base + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      const file = `${out}/${name}-${width}.png`;
      await page.screenshot({ path: file, fullPage: true });
      console.log(file);
    }
    await ctx.close();
  }
  await browser.close();
} finally {
  server?.kill();
}
