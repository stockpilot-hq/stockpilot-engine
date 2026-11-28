// Screenshots of the five screens (Today, Watchlist, Stock, Portfolio = Holdings, Market & News) at 1440 px dark and
// light and 400 px light, on the real-size invented seed (about 75 held, 40 watched; api/src/previewseed, SEED=large).
// Names match docs/prototypes/ui/baseline so each can be put next to its baseline:
//   pnpm --filter @stockpilot/web build && NODE_PATH=$(npm root -g) node tools/e2e/shots.mjs docs/prototypes/ui/after-r10
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = process.argv[2] ?? "docs/prototypes/ui/after-r10";
const port = 8799;
const child = spawn("npx", ["tsx", "api/src/previewseed/local.ts"], {
  cwd: root,
  env: { ...process.env, PORT: String(port), SEED: "large" },
  stdio: "ignore",
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(`${base}/api/ping`)).status < 500) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
const SCREENS = [
  ["today", "/today"],
  ["watchlist", "/watchlist"],
  ["stock", "/stock?s=ARTX"],
  ["portfolio", "/portfolio"],
  ["market", "/market"],
];
const browser = await chromium.launch();
for (const [tag, width, height, scheme] of [
  ["d1440-dark", 1440, 900, "dark"],
  ["d1440-light", 1440, 900, "light"],
  ["m400-light", 400, 860, "light"],
]) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
  const page = await ctx.newPage();
  for (const [name, path] of SCREENS) {
    await page.goto(base + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/${name}-${tag}.png` });
  }
  await ctx.close();
}
await browser.close();
child.kill();
