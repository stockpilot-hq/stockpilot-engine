import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { AS_OF_HEADER } from "./serve";

let at = new Date("2026-11-28T06:00:00Z").getTime();
const NOW = () => new Date(at);

it("a screen answer carries a tag, a matching tag gets 304, and a database refusal serves the last answer", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const first = await t.app.request("/api/market/indices");
  expect(first.status).toBe(200);
  const tag = first.headers.get("etag");
  expect(tag).toBeTruthy();
  const again = await t.app.request("/api/market/indices", {
    headers: { "if-none-match": tag as string },
  });
  expect(again.status).toBe(304);

  // A minute on (the pointer kept in memory has expired), the database refuses every read with its limit error.
  const kept = NOW().toISOString();
  at += 60_000;
  const prepare = t.db.prepare.bind(t.db);
  t.db.prepare = (() => {
    throw new Error("D1_ERROR: daily read limit reached");
  }) as never;
  const refused = await t.app.request("/api/market/indices");
  expect(refused.status).toBe(200);
  expect(refused.headers.get(AS_OF_HEADER)).toBe(kept);
  expect(await refused.text()).toBe(await first.clone().text());
  t.db.prepare = prepare;
});

it("a matching tag on a fresh answer is a 304 that reads no row; a write by the person clears it", async () => {
  at = new Date("2026-11-28T06:00:00Z").getTime();
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const first = await t.app.request("/api/market/indices");
  const tag = first.headers.get("etag") as string;
  const prepare = t.db.prepare.bind(t.db);
  let prepared = 0;
  t.db.prepare = ((sql: string) => {
    prepared++;
    return prepare(sql);
  }) as never;
  const ask = () => t.app.request("/api/market/indices", { headers: { "if-none-match": tag } });
  // A 304 sent before the route runs carries no content-type; one the route produced does.
  const early = (r: Response) => r.status === 304 && !r.headers.get("content-type");

  at += 10_000;
  const fresh = await ask();
  expect(early(fresh)).toBe(true);
  expect(prepared).toBe(0);

  // A write request from the same person drops what was kept: the route runs again (still a 304: same answer).
  await t.app.request("/api/market/indices", { method: "POST" });
  const afterWrite = await ask();
  expect(afterWrite.status).toBe(304);
  expect(early(afterWrite)).toBe(false);

  // Past the fresh window the route runs again too.
  at += 60_000;
  const stale = await ask();
  expect(stale.status).toBe(304);
  expect(early(stale)).toBe(false);
});
