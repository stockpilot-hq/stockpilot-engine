// The screen routes (ADR 0020, 0023): immutable screens, pointers with an ETag, one small owner-data call.
import { OwnerData, overlayPointerKey, RUN_POINTER_KEY, screenKey } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { memoryKv } from "../admin/controls";
import { makeApp } from "../testkit";
import { readScreen } from "./reader";
import { d1ScreenStore, kvScreenStore } from "./store";

async function appWithScreens() {
  const kv = memoryKv();
  const made = await makeApp({
    env: { SCREENS: kv } as never,
    now: () => new Date("2026-12-04T05:00:00Z"),
  });
  return { ...made, store: kvScreenStore(kv) };
}

it("serves a screen at its run address with the immutable header", async () => {
  const { app, store } = await appWithScreens();
  await store.put(screenKey("r1", "today"), '{"rows":[]}');
  const res = await app.request("/api/screen/r1/today");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.text()).toBe('{"rows":[]}');
});

it("answers 404 for a screen not stored, and never marks it immutable", async () => {
  const { app } = await appWithScreens();
  const res = await app.request("/api/screen/r1/today");
  expect(res.status).toBe(404);
  expect(res.headers.get("cache-control") ?? "").not.toContain("immutable");
});

it("rejects a run or name that is not a plain token", async () => {
  const { app } = await appWithScreens();
  expect((await app.request("/api/screen/r1/..%2Fx")).status).toBe(404);
});

it.each([["/api/pointer/run", RUN_POINTER_KEY]])(
  "%s is no-cache with an ETag and answers 304 on a match",
  async (path, key) => {
    const { app, store } = await appWithScreens();
    await store.put(key, '{"run":"r1"}');
    const first = await app.request(path);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-cache");
    const etag = first.headers.get("etag") as string;
    expect(etag).toBeTruthy();
    const again = await app.request(path, { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    // The pointer moves: the old tag no longer matches.
    await store.put(key, '{"run":"r2"}');
    const moved = await app.request(path, { headers: { "if-none-match": etag } });
    expect(moved.status).toBe(200);
    expect(await moved.text()).toBe('{"run":"r2"}');
  },
);

it("serves an overlay with a short cache and an ETag, 304 on a match, and one write moves it", async () => {
  const { app, store } = await appWithScreens();
  const path = "/api/pointer/overlay/analyse.M-and-M";
  expect((await app.request(path)).status).toBe(404);
  await store.put(overlayPointerKey("analyse.M-and-M"), '{"day":"2026-12-04"}');
  const first = await app.request(path);
  expect(first.headers.get("cache-control")).toBe("private, max-age=30");
  const etag = first.headers.get("etag") as string;
  expect((await app.request(path, { headers: { "if-none-match": etag } })).status).toBe(304);
  await store.put(overlayPointerKey("analyse.M-and-M"), '{"day":"2026-12-05"}');
  const moved = await app.request(path, { headers: { "if-none-match": etag } });
  expect(await moved.text()).toBe('{"day":"2026-12-05"}');
});

it("lets a Job write an overlay in one signed call and refuses a key that is not one", async () => {
  const { signed, store } = await appWithScreens();
  const put = (key: string, body: string) => signed("POST", "/api/screens/put", { key, body });
  expect((await put("pointer:overlay:analyse.M-and-M", '{"a":1}')).status).toBe(200);
  expect(await store.get(overlayPointerKey("analyse.M-and-M"))).toBe('{"a":1}');
  expect((await put("pointer:overlay:a/b", "{}")).status).toBe(400);
});

it("answers 404 for a pointer not yet written", async () => {
  const { app } = await appWithScreens();
  expect((await app.request("/api/pointer/run")).status).toBe(404);
});

it("reads from D1 when no KV namespace is bound", async () => {
  const { app, db } = await makeApp();
  expect((await app.request("/api/pointer/run")).status).toBe(404); // boots the app, so the table exists
  await d1ScreenStore(db).put(RUN_POINTER_KEY, '{"run":"r9"}');
  const res = await app.request("/api/pointer/run");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe('{"run":"r9"}');
});

it("gives the owner's watchlist, holdings, hidden stocks and money left in one small call", async () => {
  const { app, db } = await appWithScreens();
  await app.request("/api/ping");
  const trade = `insert into trades (trade_key,account,source,source_ref,kind,symbol,isin,side,trade_date,quantity,price,currency,status)
    values ('t1','a','tradebook','r','stock','CCC',null,'buy','2026-12-02',10,100,'INR','confirmed');`;
  await db.exec(
    `insert into watchlist (id, kind, name, added_at, isin) values ('AAA','stock',null,'2026-11-10T10:00:00+05:30','INE000A01010'),('FUND1','fund','A fund','2026-11-11T10:00:00+05:30',null);
     insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values
       ('a','kite','2026-11-01T10:00:00+05:30','stock','OLD',null,1,1),
       ('a','kite','2026-11-02T10:00:00+05:30','stock','CCC','INE000C01010',3,1),
       ('b','kite','2026-11-02T10:00:00+05:30','stock','CCC','INE000C01010',2,1);
     insert into not_now (symbol, isin, until, created_at) values ('DDD','INE000D01010','2999-01-01T00:00:00+05:30','2026-11-12T10:00:00+05:30');
     insert into never_show (symbol, isin, created_at) values ('EEE','INE000E01010','2026-11-13T10:00:00+05:30');
     insert into money_budgets (month, amount_inr, updated_at) values ('2026-12', 10000, '2026-12-01T10:00:00+05:30');
     ${trade}`,
  );
  const res = await app.request("/api/owner-data");
  expect(res.headers.get("cache-control")).toBe("private, no-cache");
  const body = OwnerData.parse(await res.json());
  expect(body.watch.map((w) => [w.id, w.kind, w.isin]).sort()).toEqual([
    ["AAA", "stock", "INE000A01010"],
    ["FUND1", "fund", null],
  ]);
  expect(body.held).toEqual([{ symbol: "CCC", isin: "INE000C01010", quantity: 5 }]);
  expect(body.held_as_of).toBe("2026-11-02");
  expect(body.not_now.map((n) => [n.symbol, n.isin])).toEqual([["DDD", "INE000D01010"]]);
  expect(body.never_show.map((n) => [n.symbol, n.isin])).toEqual([["EEE", "INE000E01010"]]);
  expect(body.back_from_snooze).toEqual([]);
  expect(body.money_left).toBe(9000);
});

it("says nothing when the owner has nothing, and no money left to count without a budget", async () => {
  const { app } = await appWithScreens();
  const body = OwnerData.parse(await (await app.request("/api/owner-data")).json());
  expect(body).toEqual({
    watch: [],
    held: [],
    held_as_of: null,
    not_now: [],
    never_show: [],
    back_from_snooze: [],
    marks_seen: {},
    money_left: null,
  });
});

it("a signed Job write puts a screen and the pointer, and they are then served", async () => {
  const { app, signed } = await appWithScreens();
  const screen = '{"key":"market","hash":"h"}';
  const put = (key: string, body: string) => signed("POST", "/api/screens/put", { key, body });
  expect((await put("screen:r1:market", screen)).status).toBe(200);
  expect((await put("pointer:run", '{"run":"r1"}')).status).toBe(200);
  expect(await (await app.request("/api/screen/r1/market")).text()).toBe(screen);
  expect(await (await app.request("/api/pointer/run")).text()).toBe('{"run":"r1"}');
});

it("an unsigned write is refused", async () => {
  const { app } = await appWithScreens();
  const res = await app.request("/api/screens/put", {
    method: "POST",
    body: JSON.stringify({ key: "pointer:run", body: "{}" }),
  });
  expect(res.status).toBe(401);
});

it.each([
  ["screen:r1", "{}"],
  ["screen:../x:market", "{}"],
  ["other:key", "{}"],
  ["screen:r1:market", "not json"],
])("refuses a write of %s with body %s", async (key, body) => {
  const { signed } = await appWithScreens();
  expect((await signed("POST", "/api/screens/put", { key, body })).status).toBe(400);
});

it("writes the D1 fallback when no namespace is bound", async () => {
  const { app, signed } = await makeApp();
  await app.request("/api/ping");
  await signed("POST", "/api/screens/put", { key: "pointer:run", body: '{"run":"r3"}' });
  expect(await (await app.request("/api/pointer/run")).text()).toBe('{"run":"r3"}');
});

it("sums a stock held under two symbols into one row, because the join is by ISIN", async () => {
  const { app, db } = await appWithScreens();
  await app.request("/api/ping");
  await db.exec(
    `insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values
       ('a','kite','2026-11-02T10:00:00+05:30','stock','OLDNAME','INE000C01010',3,1),
       ('b','kite','2026-11-02T10:00:00+05:30','stock','NEWNAME','INE000C01010',2,1);`,
  );
  const body = OwnerData.parse(await (await app.request("/api/owner-data")).json());
  expect(body.held.map((h) => [h.isin, h.quantity])).toEqual([["INE000C01010", 5]]);
});

it("reads a corrupt pointer or screen as no screen, not as an error", async () => {
  const { store, db } = await appWithScreens();
  const kv = memoryKv();
  const ctx = { env: { SCREENS: kv } as never, d1: db as never };
  await kvScreenStore(kv).put(RUN_POINTER_KEY, "not json {");
  expect(await readScreen(ctx, "today")).toBeNull();
  await kvScreenStore(kv).put(RUN_POINTER_KEY, '{"run":"r1"}');
  await kvScreenStore(kv).put(screenKey("r1", "today"), "also not json");
  expect(await readScreen(ctx, "today")).toBeNull();
  expect(store).toBeDefined();
});
