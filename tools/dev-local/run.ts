// `pnpm dev:local`: the App over a local SQLite file with invented data (about 200 stocks, a year of prices, a
// portfolio, watchlist, calls, news, funds). No Cloudflare, no network. See docs/local-db.md.
//   SQLITE_PATH  the database file (default .local/stockpilot.db; a fresh file is made and seeded)
//   PORT         default 8787
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sh = (cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

mkdirSync(`${root}/.local`, { recursive: true });
if (!existsSync(`${root}/web/dist/index.html`) || process.env.REBUILD) {
  sh("pnpm", ["gen"]);
  sh("pnpm", ["--filter", "@stockpilot/web", "build"]);
}
sh("pnpm", ["exec", "tsx", "api/testsupport/previewseed/local.ts"], {
  ...process.env,
  SQLITE_PATH: process.env.SQLITE_PATH ?? `${root}/.local/stockpilot.db`,
  SEED: process.env.SEED ?? "large",
}); // blocks while serving
