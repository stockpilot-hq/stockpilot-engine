// News reads (spec 293, ticket 301): the news routes read the `news_items` Part through the read module and nothing else.
// Each test publishes only the Part, opens a route over HTTP and checks what the screen would draw.
import type { NewsResponse, StockNewsResponse } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { publishPartsTo, smallParts, stockParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");
const item = (id: string, at: string, weight = 1) => ({
  id,
  link: `https://example.invalid/${id}`,
  title: `Title ${id}`,
  source: "Wire",
  published_at: at,
  source_count: 1,
  weight,
});
const impact = (item_id: string, symbol: string) => ({
  id: `${item_id}:${symbol}`,
  item_id,
  symbol,
  exchange: "NSE",
  relation: "self",
  direction: "good",
  size: "large",
  sector_only: false,
  why_en: "Profit up.",
  why_bn: "লাভ বেড়েছে।",
  weight: 3,
  judged_at: "2026-11-28T09:15:00+05:30",
});

async function app(items: unknown[]) {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // applies the migrations
  for (const p of smallParts(items))
    await t.db
      .prepare("insert into parts (dataset, run_id, part, body) values (?,?,?,?)")
      .bind("news_items", "n1", p.part, JSON.stringify(p.body))
      .run();
  await t.db
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,null,?,?,?,null,'{}')",
    )
    .bind("news_items", "n1", "2026-11-28", "2026-11-28T09:00:00+05:30", items.length)
    .run();
  return t;
}

describe("news from the news_items Part", () => {
  it("Market & News lists the newest stories first, each with its impacts, at most 100", async () => {
    const items = Array.from({ length: 120 }, (_, i) =>
      item(
        `g${String(i).padStart(3, "0")}`,
        `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T0${i % 10}:00:00+05:30`,
      ),
    );
    const t = await app(items);
    await t.signed("POST", "/api/news/impact", {
      rows: [impact("g027", "ABC")],
      judged_ids: ["g027"],
    });
    const r = (await (await t.app.request("/api/news")).json()) as NewsResponse;
    expect(r.items).toHaveLength(100);
    const dates = r.items.map((i) => i.published_at);
    expect(dates).toEqual([...dates].sort().reverse());
    const hit = r.items.find((i) => i.id === "g027");
    expect(hit?.impacts.map((x) => x.symbol)).toEqual(["ABC"]);
  });

  it("a stock's news is its impact rows joined to the Part's items", async () => {
    const t = await app([
      item("a", "2026-11-28T09:00:00+05:30"),
      item("b", "2026-11-27T09:00:00+05:30"),
    ]);
    await t.signed("POST", "/api/news/impact", {
      rows: [impact("a", "ABC"), impact("b", "XYZ"), impact("gone", "ABC")],
      judged_ids: [],
    });
    const r = (await (await t.app.request("/api/news/stock/abc")).json()) as StockNewsResponse;
    expect(r.news.map((n) => [n.id, n.impact.symbol])).toEqual([["a", "ABC"]]);
  });

  it("before the first run the screen has nothing, not an error", async () => {
    const t = await makeApp({ now: NOW });
    const r = (await (await t.app.request("/api/news")).json()) as NewsResponse;
    expect(r.items).toEqual([]);
  });

  it("the news Job reads the published items back, to keep what is still within 90 days", async () => {
    const t = await app([item("a", "2026-11-28T09:00:00+05:30")]);
    const r = (await (await t.signed("GET", "/api/news/items")).json()) as {
      rows: { id: string }[];
    };
    expect(r.rows.map((x) => x.id)).toEqual(["a"]);
    expect((await t.app.request("/api/news/items")).status).toBeGreaterThanOrEqual(400);
  });

  it("no news route names the old store", async () => {
    const t = await app([item("a", "2026-11-28T09:00:00+05:30")]);
    // The old store is gone from the schema, so a route that still read it would fail here.
    expect((await t.app.request("/api/news")).status).toBe(200);
    expect((await t.app.request("/api/news/stock/ABC")).status).toBe(200);
    expect((await t.signed("GET", "/api/news/items")).status).toBe(200);
  });
});

describe("the stocks a story touches arrive with the news", () => {
  const call = (symbol: string, verdict: string) => ({
    id: `${symbol}:2026-11-28:30`,
    symbol,
    exchange: "NSE",
    made_on: "2026-11-28",
    verdict,
    chance: 0.6,
    horizon_days: 30,
    limited: 0,
    similar_n: null,
    similar_beat: null,
  });

  async function withStocks() {
    const t = await app([item("a", "2026-11-28T09:00:00+05:30")]);
    const asOf = { asOf: "2026-11-28", rows: 1 };
    await publishPartsTo(
      t.db,
      "universe",
      "u1",
      stockParts([{ symbol: "ABC", name: "Abc Ltd", exchange: "NSE" }], "2026-11-28"),
      asOf,
    );
    await publishPartsTo(
      t.db,
      "facts",
      "f1",
      stockParts([{ symbol: "ABC", name: "Abc Ltd", sector: "Steel" }], "2026-11-28"),
      asOf,
    );
    await publishPartsTo(
      t.db,
      "history",
      "h1",
      [
        { part: "meta", body: { n: 1, rows: 1, as_of: "2026-11-28" } },
        {
          part: "s0000",
          body: {
            dates: ["2026-11-26", "2026-11-27", "2026-11-28"],
            rows: [{ symbol: "ABC", exchange: "NSE", c: [100, 102, 105], p: 102 }],
          },
        },
      ],
      asOf,
    );
    await publishPartsTo(
      t.db,
      "calls_runs",
      "c1",
      stockParts([call("ABC", "Hold")], "2026-11-28"),
      asOf,
    );
    await t.signed("POST", "/api/news/impact", {
      rows: [impact("a", "ABC"), impact("a", "ZZZ")],
      judged_ids: ["a"],
    });
    return t;
  }

  it("each touched stock has its name, chart closes, price, previous close and call chip", async () => {
    const t = await withStocks();
    const r = (await (await t.app.request("/api/news")).json()) as NewsResponse;
    expect(r.looks.ABC).toEqual({
      name: "Abc Ltd",
      spark: [100, 102, 105],
      price: 105,
      prev_close: 102,
      chip: "keep",
    });
  });

  it("a stock we know nothing about is all nulls, so the screen can say why", async () => {
    const t = await withStocks();
    const r = (await (await t.app.request("/api/news")).json()) as NewsResponse;
    expect(r.looks.ZZZ).toEqual({
      name: null,
      spark: [],
      price: null,
      prev_close: null,
      chip: null,
    });
  });

  it("a story's impacts carry only what a card draws", async () => {
    const t = await withStocks();
    const r = (await (await t.app.request("/api/news")).json()) as NewsResponse;
    expect(Object.keys(r.items[0]?.impacts[0] ?? {}).sort()).toEqual(
      ["direction", "id", "sector_only", "size", "symbol", "why_bn", "why_en"].sort(),
    );
  });
});
