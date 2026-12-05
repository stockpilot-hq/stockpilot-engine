// The read module (spec 293, ticket 300): the routes that read shared data read Parts, and nothing else. Each test
// publishes only Parts, opens a route over HTTP and checks what it answers; the last one runs every one of them on the
// schema without the old store (#306), so a route that still read it would fail.
import type { IndicesResponse } from "@stockpilot/contract";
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

  it("every one of these routes answers on the schema without the old store", async () => {
    const t = await app();
    for (const path of [
      "/api/stocks/info?symbols=ARTX,BHCM",
      "/api/market/indices",
      "/api/today",
      "/api/calls/ARTX",
    ])
      expect((await t.app.request(path)).status, path).toBeLessThan(500);
    await t.signed("GET", "/api/analyse/inputs/ARTX");
  });
});
