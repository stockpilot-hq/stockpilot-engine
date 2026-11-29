// The whole app on a laptop with the invented screens data: `pnpm --filter @stockpilot/web build`, then
// `SQLITE_PATH=... tsx api/src/previewseed/local.ts`. The same app as node.ts, with seedScreens run first.
import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry, repoRoot } from "../../migrate/discover";
import { createApp, type Env } from "../app";
import { seedFull } from "./full";
import { seedScreens } from "./screens";

/** A made-up key for the local app only: it opens nothing but this laptop database. */
export const LOCAL_BOT_KEY = "local-bot-key-".repeat(3);

const db = new SqliteD1(process.env.SQLITE_PATH ?? ":memory:");
const api = createApp({
  d1: db,
  // SP_ENV=dev lets every guard in as the owner; the bot key and cookie key are set too, so POST /login/bot works as on production.
  env: {
    SP_ENV: "dev",
    INGEST_HMAC_KEY: "k".repeat(40),
    SP_BOT_KEY: LOCAL_BOT_KEY, // never the real SP_BOT_KEY a session may have in its environment
    SP_COOKIE_KEY: "local-cookie-key-".repeat(3),
  } as Env,
  registry: await loadRegistry(),
  version: "local",
});
await api.request("/api/ping"); // the first request applies the migrations
if (process.env.SEED !== "none") {
  const full = process.env.SEED === "full"; // about 8,000 stocks, the size of production
  console.log(
    "seeded",
    await seedScreens(db as never, { large: process.env.SEED === "large" || full }),
  );
  if (full) console.log("full size", seedFull(db));
}
const server = new Hono();
server.route("/", api);
if (existsSync(`${repoRoot}/web/dist`)) {
  server.use("*", serveStatic({ root: "./web/dist" }));
  server.get("*", serveStatic({ path: "./web/dist/index.html" }));
}
serve(
  {
    fetch: server.fetch,
    port: Number(process.env.PORT ?? 8787),
    hostname: process.env.HOST ?? "127.0.0.1",
  },
  (i) => console.log(`local preview on ${i.port}`),
);
