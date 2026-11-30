// The read module (spec 293, ticket 300): the routes that read shared data read Parts, and nothing else. Each test
// publishes only Parts (no `dataset_rows`), opens a route over HTTP and checks what it answers; the last one fails when
// any statement of any of these routes names the old store.
import type { IndicesResponse, ListsResponse } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { keyedParts, type PartBody, smallParts, stockParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");
const DAY = "2026-11-27";

type T = Awaited<ReturnType<typeof makeApp>>;

/** A dataset published as Parts only: the parts and the run's pointer. */
async function publish(t: T, dataset: string, parts: PartBody[], rows: number) {
  for (const p of parts)
    await t.db
      .prepare("insert into parts (dataset, run_id, part, body) values (?,?,?,?)")
      .bind(dataset, `${dataset}-1`, p.part, JSON.stringify(p.body))
      .run();
  await t.db
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,null,?,?,?,null,'{}')",
    )
    .bind(dataset, `${dataset}-1`, DAY, `${DAY}T18:00:00+05:30`, rows)
    .run();
}

const stock = (symbol: string, name: string, exchange = "NSE") => ({
  id: `${exchange}:${symbol}`,
  symbol,
  exchange,
  segment: exchange,
  name,
  isin: "",
  aliases: `${name.toLowerCase()}|${symbol.toLowerCase()}`,
  status: "listed",
});

async function app() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // applies the migrations
  const rows = [stock("ARTX", "Artex Industries"), stock("BHCM", "Bharat Chemicals")];
  await publish(t, "universe", stockParts(rows, DAY), rows.length);
  const facts = rows.map((r) => ({ ...r, sector: "Energy" }));
  await publish(t, "facts", stockParts(facts, DAY), facts.length);
  const market = [
    { day: DAY, nifty_close: 24850.35, nifty_prev_close: 24751.2, sentences_json: "[]" },
  ];
  await publish(t, "market", smallParts(market), 1);
  const lists = [
    {
      id: "top10:ARTX",
      list: "top10",
      symbol: "ARTX",
      exchange: "NSE",
      position: 1,
      reasons_json: JSON.stringify([{ key: "r", en: "Strong", bn: "ভালো" }]),
      updated_at: `${DAY}T18:00:00+05:30`,
    },
  ];
  await publish(t, "lists", smallParts(lists), lists.length);
  const calendar = [{ date: "2026-11-30", kind: "holiday", symbol: null, reason: "Test holiday" }];
  await publish(t, "calendar", smallParts(calendar), calendar.length);
  const news = [{ id: "n1", title: "Artex wins an order", link: "https://example.test/n1" }];
  await publish(t, "news_items", smallParts(news), news.length);
  const funds = [{ id: "F1", name: "Test Fund", navs_json: "[]" }];
  await publish(t, "funds", keyedParts(funds, DAY, "navs_json"), funds.length);
  return t;
}

describe("the routes that read Parts", () => {
  it("search finds a stock of the universe Parts", async () => {
    const t = await app();
    const res = await t.app.request("/api/stocks/search?q=artex");
    const body = (await res.json()) as { hits: { symbol: string }[] };
    expect(body.hits.map((h) => h.symbol)).toEqual(["ARTX"]);
  });

  it("a stock page knows a stock of the universe Parts, and not one that is not in them", async () => {
    const t = await app();
    const known = (await (await t.app.request("/api/stocks/bhcm")).json()) as {
      known: boolean;
      entry: { name: string } | null;
    };
    expect(known.known).toBe(true);
    expect(known.entry?.name).toBe("Bharat Chemicals");
    const unknown = (await (await t.app.request("/api/stocks/NOPE")).json()) as { known: boolean };
    expect(unknown.known).toBe(false);
  });

  it("stock info names a stock and gives its sector from the Parts", async () => {
    const t = await app();
    const res = await t.app.request("/api/stocks/info?symbols=ARTX");
    const body = (await res.json()) as {
      stocks: { symbol: string; name: string; sector: string }[];
    };
    expect(body.stocks[0]).toMatchObject({
      symbol: "ARTX",
      name: "Artex Industries",
      sector: "Energy",
    });
  });

  it("the Nifty comes from the market Part", async () => {
    const t = await app();
    const got = (await (await t.app.request("/api/market/indices")).json()) as IndicesResponse;
    expect(got.indices[0]).toMatchObject({ close: 24850.35, change_pct: 0.4 });
  });

  it("the lists come from the lists Part, each stock named", async () => {
    const t = await app();
    const got = (await (await t.app.request("/api/lists")).json()) as ListsResponse;
    const top = got.lists.find((l) => l.list === "top10");
    expect(top?.rows.map((r) => [r.symbol, r.name])).toEqual([["ARTX", "Artex Industries"]]);
  });

  it("Today shows the market Part", async () => {
    const t = await app();
    const got = (await (await t.app.request("/api/today")).json()) as {
      market: { nifty_close: number } | null;
    };
    expect(got.market).toMatchObject({ nifty_close: 24850.35 });
  });

  it("the universe Job reads the whole universe from the Parts", async () => {
    const t = await app();
    const res = await t.signed("GET", "/api/stocks/universe");
    expect(((await res.json()) as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it("the analyse Job reads a stock's facts from the Parts", async () => {
    const t = await app();
    const res = await t.signed("GET", "/api/analyse/inputs/ARTX");
    expect(((await res.json()) as { facts: { sector: string } | null }).facts?.sector).toBe(
      "Energy",
    );
  });

  it("/api/data answers a small dataset's rows and its run summary from the Parts", async () => {
    const t = await app();
    const got = (await (await t.app.request("/api/data/calendar")).json()) as {
      run_id: string;
      as_of: string;
      rows: { reason: string }[];
    };
    expect(got.run_id).toBe("calendar-1");
    expect(got.as_of).toBe(DAY);
    expect(got.rows.map((r) => r.reason)).toEqual(["Test holiday"]);
  });

  it("/api/data answers a per-stock dataset's rows from all its slices", async () => {
    const t = await app();
    const got = (await (await t.app.request("/api/data/facts")).json()) as {
      rows: { symbol: string }[];
    };
    expect(got.rows.map((r) => r.symbol).sort()).toEqual(["ARTX", "BHCM"]);
  });

  it("a Job reads the facts through job-data", async () => {
    const t = await app();
    const got = (await (await t.signed("GET", "/api/job-data/facts")).json()) as {
      rows: unknown[];
    };
    expect(got.rows).toHaveLength(2);
  });

  it("a dataset with no run answers no rows", async () => {
    const t = await app();
    const got = (await (await t.app.request("/api/data/dividends")).json()) as {
      run_id: string | null;
      rows: unknown[];
    };
    expect(got).toMatchObject({ run_id: null, rows: [] });
  });

  it("the morning email lists the calendar and the news from the Parts", async () => {
    const t = await app();
    const html = await (await t.withSecret("/api/email/owner")).text();
    expect(html).toContain("Test holiday");
    expect(html).toContain("Artex wins an order");
  });

  it("the fund call inputs give the fund from the funds Part", async () => {
    const t = await app();
    const got = (await (await t.signed("GET", "/api/fundcall/inputs/F1")).json()) as {
      fund: { name: string; navs_json?: string } | null;
    };
    expect(got.fund?.name).toBe("Test Fund");
    expect(got.fund).not.toHaveProperty("navs_json");
  });

  it("none of these routes names the old store", async () => {
    const t = await app();
    const seen: string[] = [];
    const prepare = t.db.prepare.bind(t.db);
    t.db.prepare = ((sql: string) => {
      seen.push(sql);
      return prepare(sql);
    }) as typeof t.db.prepare;
    for (const path of [
      "/api/stocks/search?q=art",
      "/api/stocks/ARTX",
      "/api/stocks/ARTX/chart",
      "/api/stocks/info?symbols=ARTX,BHCM",
      "/api/market/indices",
      "/api/lists",
      "/api/today",
      "/api/calls/ARTX",
      "/api/data/calendar",
      "/api/data/facts",
    ])
      expect((await t.app.request(path)).status, path).toBeLessThan(500);
    await t.signed("GET", "/api/stocks/universe");
    await t.signed("GET", "/api/analyse/inputs/ARTX");
    await t.signed("GET", "/api/job-data/facts");
    await t.signed("GET", "/api/fundcall/inputs/F1");
    expect(seen.filter((s) => /dataset_rows|held_rows/.test(s))).toEqual([]);
  });
});
