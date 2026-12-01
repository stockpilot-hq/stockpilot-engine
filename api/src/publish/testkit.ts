// Test helpers for the publishing checks: the real app over SQLite with the publish and data areas
// pointed at small test datasets (a file dataset, row and run checks).
import { type Dataset, kindOf } from "@stockpilot/contract";
import { z } from "zod";
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry } from "../../migrate/discover";
import { createApp, sign } from "../app";
import { dataRoutes } from "../data/routes";
import { KEY } from "../testkit";
import { type Datasets, defaultDatasets } from "./lib";
import { publishRoutes } from "./routes";

export const Item = z.object({ id: z.string().min(1), n: z.number() });

const base = {
  job: "ping",
  schedule: "in tests",
  freshnessHours: 24,
  recomputable: true,
} as const;

const testOnly = {
  small: {
    ...base,
    name: "small",
    checks: { row: ["id is not empty", "n is not negative"], run: ["at least two rows"] },
    row: Item,
    rowCheck: (r) => ((r.n as number) < 0 ? "n is negative" : null),
    runCheck: (run) => (run.rowCount < 2 ? "fewer than two rows" : null),
  },
  roomy: { ...base, name: "roomy", checks: { row: ["id"], run: [] }, row: Item },
  big: {
    ...base,
    name: "big",
    checks: { row: [], run: ["at least two rows"] },
    row: Item,
    delivery: "file",
    runCheck: (run) => (run.rowCount < 2 ? "too few rows" : null),
  },
} satisfies Record<string, Dataset>;
export const testDatasets: Datasets = { ...defaultDatasets, ...testOnly };

export async function publishApp(opts: { now?: () => Date; fetch?: typeof fetch } = {}) {
  const db = new SqliteD1();
  const sql: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (text: string) => {
    sql.push(text);
    return prepare(text);
  };
  const registry = await loadRegistry();
  const kindFor = (n: string) => (n in testOnly ? "published_data" : kindOf(n));
  registry.areas = registry.areas.map((a) =>
    a.name === "publish"
      ? { ...a, routes: (ctx) => publishRoutes(ctx, testDatasets, kindFor) }
      : a.name === "data"
        ? { ...a, routes: (ctx) => dataRoutes(ctx, { datasets: testDatasets, fetch: opts.fetch }) }
        : a,
  );
  const env = { INGEST_HMAC_KEY: KEY, HEALTH_SECRET: "h".repeat(24), SP_ENV: "dev" } as never;
  const app = createApp({ d1: db, env, registry, version: "v1", now: opts.now });
  const signed = async (path: string, body: unknown) => {
    const raw = JSON.stringify(body);
    return app.request(path, {
      method: "POST",
      body: raw,
      headers: { "content-type": "application/json", "x-signature": await sign(KEY, raw) },
    });
  };
  const prov = (dataset: string, run_id: string, as_of = "2026-11-27") => ({
    dataset,
    run_id,
    source: "test",
    fetched_at: "2026-11-27T10:00:00+05:30",
    as_of,
  });
  /** A Job's parts call: these rows as the dataset's Part `all` under the run id. */
  const parts = (dataset: string, run_id: string, rs: unknown[]) =>
    signed("/api/publish/parts", { dataset, run_id, parts: [{ part: "all", body: { rows: rs } }] });
  const finish = (dataset: string, run_id: string, extra: object = {}) =>
    signed("/api/publish/finish", { ...prov(dataset, run_id), ...extra });
  /** Parts, then the finish that counts them: what a Job's publish does. */
  const publish = async (dataset: string, run_id: string, rs: unknown[], extra: object = {}) => {
    await parts(dataset, run_id, rs);
    return finish(dataset, run_id, { rows: rs.length, ...extra });
  };
  const read = (dataset: string, headers: Record<string, string> = {}) =>
    app.request(`/api/data/${dataset}`, { headers });
  return { app, db, parts, finish, publish, read, signed, prov, sql };
}
export const items = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, n: from + i }));
