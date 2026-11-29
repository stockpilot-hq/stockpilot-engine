// The whole app on a laptop with the invented screens data: `pnpm --filter @stockpilot/web build`, then
// `SQLITE_PATH=... tsx api/src/previewseed/local.ts`. The same app as node.ts, with seedScreens run first.
import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { bannerKey } from "@stockpilot/contract";
import { Hono } from "hono";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry, repoRoot } from "../../migrate/discover";
import { createApp, type Env } from "../app";
import { memoryKv } from "../controls/controls";
import { seedFull } from "./full";
import { seedScreens } from "./screens";

/** A made-up key for the local app only: it opens nothing but this laptop database. */
export const LOCAL_BOT_KEY = "local-bot-key-".repeat(3);

const db = new SqliteD1(process.env.SQLITE_PATH ?? ":memory:");
// REFUSE=1 shows the app as it is when the database is at its daily limit: the seeded Parts are copied to the controls KV
// (as the publish door does on production), then every database query is refused.
const controls = memoryKv();
const api = createApp({
  d1: db,
  // SP_ENV=dev lets every guard in as the owner; the bot key and cookie key are set too, so POST /login/bot works as on production.
  env: {
    SP_ENV: "dev",
    INGEST_HMAC_KEY: "k".repeat(40),
    SP_BOT_KEY: LOCAL_BOT_KEY, // never the real SP_BOT_KEY a session may have in its environment
    SP_COOKIE_KEY: "local-cookie-key-".repeat(3),
    CONTROLS: controls,
  } as unknown as Env,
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
if (process.env.REFUSE === "1") {
  const copy = (await db.prepare("select dataset, run_id, part, body from parts").all()) as {
    results: { dataset: string; run_id: string; part: string; body: string }[];
  };
  const at = new Date().toISOString();
  for (const r of copy.results)
    await controls.put(
      `part:${r.dataset}/${r.part}`,
      `{"run_id":${JSON.stringify(r.run_id)},"at":${JSON.stringify(at)},"body":${r.body}}`,
    );
  // Worth is closed by default until the owner opens it; the flags live in KV, which still answers.
  await controls.put("flag:all", JSON.stringify({ [bannerKey("worth")]: false }));
  // The seed holds the lists as table rows; the Job also publishes them as a Part, which is what KV copies.
  const lists = (await db
    .prepare(
      "select body from dataset_rows where dataset = 'lists' and run_id = (select run_id from pointers where dataset = 'lists') order by seq",
    )
    .all()) as { results: { body: string }[] };
  if (lists.results.length)
    await controls.put(
      "part:lists/all",
      `{"run_id":"seed","at":${JSON.stringify(at)},"body":{"rows":[${lists.results.map((r) => r.body).join(",")}]}}`,
    );
  const limit = () => {
    throw new Error("D1_ERROR: daily read limit reached");
  };
  db.prepare = limit as never;
  db.exec = limit as never;
  db.batch = limit as never;
  console.log("refusing every query; Part copies in KV:", copy.results.length);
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
