// Test helpers for the model gate: the real app over SQLite.
import { SqliteD1 } from "../../../adapters/src/core";
import { loadRegistry } from "../../migrate/discover";
import { createApp, type Env, sign } from "../app";
import { KEY } from "../testkit";

export async function jobsApp(opts: { now?: () => Date; env?: Partial<Env> } = {}) {
  const db = new SqliteD1();
  const registry = await loadRegistry();
  const env = {
    INGEST_HMAC_KEY: KEY,
    HEALTH_SECRET: "h".repeat(24),
    SP_ENV: "dev",
    ...opts.env,
  } as never;
  const app = createApp({ d1: db, env, registry, version: "v1", now: opts.now });
  const signed = async (method: string, path: string, body?: unknown) => {
    const raw = body === undefined ? "" : JSON.stringify(body);
    return app.request(path, {
      method,
      body: body === undefined ? undefined : raw,
      headers: { "content-type": "application/json", "x-signature": await sign(KEY, raw) },
    });
  };
  return { app, db, signed };
}
