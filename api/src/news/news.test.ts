// News routes that remain (spec 372, #380): the impact door and the published items the news Job reads back. The screens read
// news from the market and stock payloads, so there is no list route here any more.
import { describe, expect, it } from "vitest";
import { smallParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");
const item = (id: string, at: string) => ({
  id,
  link: `https://example.invalid/${id}`,
  title: `Title ${id}`,
  source: "Wire",
  published_at: at,
  source_count: 1,
  weight: 1,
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

describe("news routes", () => {
  it("the news Job reads the published items back, to keep what is still within 90 days", async () => {
    const t = await app([item("a", "2026-11-28T09:00:00+05:30")]);
    const r = (await (await t.signed("GET", "/api/news/items")).json()) as {
      rows: { id: string }[];
    };
    expect(r.rows.map((x) => x.id)).toEqual(["a"]);
    expect((await t.app.request("/api/news/items")).status).toBeGreaterThanOrEqual(400);
  });

  it("the impact door keeps a row once and answers which items were judged", async () => {
    const t = await app([item("a", "2026-11-28T09:00:00+05:30")]);
    const body = { rows: [impact("a", "ABC")], judged_ids: ["a"] };
    const first = (await (await t.signed("POST", "/api/news/impact", body)).json()) as {
      written: number;
    };
    const again = (await (await t.signed("POST", "/api/news/impact", body)).json()) as {
      written: number;
      ignored: number;
    };
    expect([first.written, again.written, again.ignored]).toEqual([1, 0, 1]);
    const judged = (await (await t.signed("GET", "/api/news/judged")).json()) as {
      item_ids: string[];
    };
    expect(judged.item_ids).toEqual(["a"]);
  });

  it("the person-facing lists are gone: the screens read the market and stock payloads", async () => {
    const t = await app([item("a", "2026-11-28T09:00:00+05:30")]);
    expect((await t.app.request("/api/news")).status).toBe(404);
    expect((await t.app.request("/api/news/stock/ABC")).status).toBe(404);
  });
});
