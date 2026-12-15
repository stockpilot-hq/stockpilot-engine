import {
  type AnalyseCall,
  RUN_POINTER_KEY,
  screenKey,
  stockScreenName,
} from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp } from "../app";
import { d1ScreenStore } from "../screenstore/store";
import { KEY, makeApp } from "../testkit";
import { analyseRoutes } from "./routes";

const CALL = {
  as_of: "2026-12-02",
  symbol: "ABC",
  verdict: "Buy",
  chance: 0.6,
  horizon_days: 63,
  months: 3,
  low: 9,
  likely: 11,
  high: 13,
  could_rise_to: 13,
  sell_at_once_at: 9,
  up_at: null,
  down_at: null,
  base_rate: 0.5,
  base_cases: 40,
  limited: false,
  sentences: [{ key: "why", en: "Steady.", bn: "স্থির।" }],
};

const call = (over: Partial<AnalyseCall> = {}): AnalyseCall => ({
  symbol: "ABC",
  day: "2026-11-28",
  call: "buy",
  chance_pct: 62,
  source: "model",
  summary_en: "Cheap.",
  summary_bn: "সস্তা।",
  reasons: [{ text_en: "P/E 12.", text_bn: "P/E ১২।", evidence: ["fact:pe"] }],
  risks: [],
  model: "haiku",
  note: null,
  ...over,
});

describe("analyse routes", () => {
  it("stores one call per stock and day: a second press the same day replaces the first", async () => {
    const t = await makeApp();
    expect((await t.signed("POST", "/api/analyse/call", call())).status).toBe(200);
    expect((await t.signed("POST", "/api/analyse/call", call({ chance_pct: 65 }))).status).toBe(
      200,
    );
    const rows = (await t.db
      .prepare("select chance_pct from analyse_calls where symbol = 'ABC'")
      .all()) as { results: { chance_pct: number }[] };
    expect(rows.results).toEqual([{ chance_pct: 65 }]);
  });

  it("has no database read for the pane: the answer reaches it as the stock's overlay (#448)", async () => {
    const t = await makeApp();
    await t.signed("POST", "/api/analyse/call", call());
    expect((await t.app.request("/api/analyse/ABC")).status).toBe(404);
  });

  it("refuses a model call without Bengali", async () => {
    const t = await makeApp();
    const res = await t.signed("POST", "/api/analyse/call", call({ summary_bn: "Cheap." }));
    expect(res.status).toBe(422);
  });

  it("serves public inputs to a signed Job only", async () => {
    const t = await makeApp();
    expect((await t.app.request("/api/analyse/inputs/ABC")).status).toBe(401);
    const res = await t.signed("GET", "/api/analyse/inputs/ABC");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { call: unknown; history: unknown[]; news: unknown[] };
    expect(body.call).toBeNull();
    expect(body.history).toEqual([]);
  });

  it("the inputs are the stock's shard entry: name, closes, the code's call and the stories tagged to it", async () => {
    const t = await makeApp();
    await t.app.request("/api/ping"); // the first request makes the tables
    const store = d1ScreenStore(t.db as never);
    const story = (stocks: unknown[]) => ({
      id: "s1",
      title: "Abc wins an order",
      link: "https://example.com/s1",
      source: "Wire",
      source_count: 1,
      published_at: "2026-12-02T09:00:00+05:30",
      thumbnail: "",
      kind: "wire",
      region: "india",
      weight: 2,
      fade: 0.5,
      slow_fade: 0.9,
      size: "small",
      sector: null,
      stocks,
    });
    const abc = {
      head: { symbol: "ABC", name: "Abc Ltd", isin: "INE000A01010", exchange: "NSE" },
      chart: {
        as_of: "2026-12-02",
        symbol: "ABC",
        d: ["2026-12-01", "2026-12-02"],
        o: [null, null],
        h: [null, null],
        l: [null, null],
        c: [10, 11],
        v: [null, null],
        ma50: [null, null],
        ma200: [null, null],
      },
      call: CALL, // the shard holds the slow part; the bundle's line below holds the word and chance
      news: {
        as_of: "2026-12-02",
        symbol: "ABC",
        stories: [
          story([
            {
              symbol: "ABC",
              isin: "INE000A01010",
              name: "Abc Ltd",
              sector: null,
              size: "small",
              direction: "good",
              why_en: "Orders rise.",
              why_bn: "অর্ডার বাড়ছে।",
            },
            {
              symbol: "XYZ",
              isin: "INE000X01010",
              name: "Xyz Ltd",
              sector: null,
              size: "small",
              direction: "bad",
              why_en: "Other.",
              why_bn: "অন্য।",
            },
          ]),
        ],
      },
    };
    const shard = stockScreenName("ABC");
    await store.put(RUN_POINTER_KEY, '{"run":"r1"}');
    await store.put(
      screenKey("r1", shard),
      JSON.stringify({
        key: shard,
        as_of: "2026-12-02",
        hash: "0".repeat(8),
        body: { version: 1, stocks: { ABC: abc } },
      }),
    );
    await store.put(
      screenKey("r1", "bundle"),
      JSON.stringify({
        key: "bundle",
        as_of: "2026-12-02",
        hash: "0".repeat(8),
        body: {
          version: 1,
          stocks: {
            ABC: {
              close: 11,
              prev_close: 10,
              delivery_pct: null,
              price_on: "2026-12-02",
              verdict: "Buy",
              chance: 0.6,
              call_on: "2026-12-02",
            },
          },
        },
      }),
    );
    const body = (await (await t.signed("GET", "/api/analyse/inputs/abc")).json()) as unknown;
    expect(body).toEqual({
      name: "Abc Ltd",
      call: CALL,
      history: [
        { date: "2026-12-01", close: 10 },
        { date: "2026-12-02", close: 11 },
      ],
      news: [{ id: "s1", title: "Abc wins an order", direction: "good", why_en: "Orders rise." }],
    });
  });

  it("has no holding, tax or account column", async () => {
    const t = await makeApp();
    const cols = (await t.db
      .prepare("select name from pragma_table_info('analyse_calls')")
      .all()) as { results: { name: string }[] };
    expect(cols.results.map((c) => c.name).join(" ")).not.toMatch(/hold|tax|account|lot|qty/);
  });

  it("the button dispatches the Job at once and keeps no run record", async () => {
    const github = fakeGithub();
    const registry = await loadRegistry();
    registry.areas = registry.areas.map((a) =>
      a.name === "analyse" ? { ...a, routes: (ctx) => analyseRoutes(ctx, { github }) } : a,
    );
    const app = createApp({
      d1: new SqliteD1(),
      env: { INGEST_HMAC_KEY: KEY, HEALTH_SECRET: "h".repeat(24), SP_ENV: "dev" } as never,
      registry,
    });
    const first = await app.request("/api/analyse/abc/run", { method: "POST" });
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ state: "queued" });
    expect(github.dispatched).toHaveLength(1);
    expect(github.dispatched[0]?.workflow).toBe("run.yml");
    expect(github.dispatched[0]?.inputs.jobs).toBe("analyse");
    expect(github.dispatched[0]?.inputs.subject).toBe("ABC");
    expect((await app.request("/api/analyse/ABC%21/run", { method: "POST" })).status).toBe(400);
    expect(github.dispatched).toHaveLength(1);
  });

  it("a press that GitHub refuses says it failed, and the next press starts again", async () => {
    let refuse = true;
    const github = fakeGithub({ failDispatch: () => refuse });
    const registry = await loadRegistry();
    registry.areas = registry.areas.map((a) =>
      a.name === "analyse" ? { ...a, routes: (ctx) => analyseRoutes(ctx, { github }) } : a,
    );
    const app = createApp({
      d1: new SqliteD1(),
      env: { INGEST_HMAC_KEY: KEY, HEALTH_SECRET: "h".repeat(24), SP_ENV: "dev" } as never,
      registry,
    });
    const first = await app.request("/api/analyse/abc/run", { method: "POST" });
    expect(first.status).toBe(502);
    expect(((await first.json()) as { state: string }).state).toBe("failed");
    refuse = false;
    expect((await app.request("/api/analyse/abc/run", { method: "POST" })).status).toBe(202);
    expect(github.dispatched).toHaveLength(1);
  });
});
