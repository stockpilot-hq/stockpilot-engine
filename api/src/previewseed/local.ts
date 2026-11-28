// The whole app on a laptop with the invented screens data: `pnpm --filter @stockpilot/web build`, then
// `SQLITE_PATH=... tsx api/src/previewseed/local.ts`. The same app as node.ts, with seedScreens run first.
import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry, repoRoot } from "../../migrate/discover";
import { createApp, type Env } from "../app";
import { seedScreens } from "./screens";

const db = new SqliteD1(process.env.SQLITE_PATH ?? ":memory:");
const api = createApp({
  d1: db,
  env: { SP_ENV: "dev", INGEST_HMAC_KEY: "k".repeat(40) } as Env,
  registry: await loadRegistry(),
  version: "local",
});
await api.request("/api/ping"); // the first request applies the migrations
if (process.env.SEED !== "none")
  console.log("seeded", await seedScreens(db as never, { large: process.env.SEED === "large" }));
const server = new Hono();
server.route("/", api);
if (existsSync(`${repoRoot}/web/dist`)) {
  server.use("*", serveStatic({ root: "./web/dist" }));
  server.get("*", serveStatic({ path: "./web/dist/index.html" }));
}
serve({ fetch: server.fetch, port: Number(process.env.PORT ?? 8787), hostname: "127.0.0.1" }, (i) =>
  console.log(`local preview on ${i.port}`),
);
