// C-078-1: news collect publishes items as a Part; cards read them, newest first.
import { describe, expect, it } from "vitest";
import { makeApp } from "../api/src/testkit";

const item = (id: string, source: string, weight: number, at: string) => ({
  id,
  link: `https://example.com/${id}`,
  title: `Title ${id}`,
  source,
  published_at: at,
  source_count: 1,
  weight,
});

describe("C-078-1 news items", () => {
  it("publishes the items as a Part and a card lists them, newest first, with their impacts", async () => {
    const t = await makeApp();
    const rows = [
      item("b", "Blog", 1, "2026-11-28T07:00:00+05:30"),
      item("f", "NSE", 3, "2026-11-28T09:00:00+05:30"),
      item("w", "Reuters", 2, "2026-11-28T08:00:00+05:30"),
    ];
    const parts = await t.signed("POST", "/api/publish/parts", {
      dataset: "news_items",
      run_id: "n1",
      expected_rows: 1,
      parts: [{ part: "all", body: { rows } }],
    });
    expect(parts.status).toBe(200);
    await t.signed("POST", "/api/publish/rows", {
      dataset: "news_items",
      source: "feeds",
      fetched_at: "2026-11-28T09:00:00+05:30",
      as_of: "2026-11-28",
      run_id: "n1",
      rows,
    });
    expect(
      (await t.signed("POST", "/api/publish/finish", { dataset: "news_items", run_id: "n1" }))
        .status,
    ).toBe(200);
    const r = (await (await t.app.request("/api/news")).json()) as {
      items: { id: string; impacts: unknown[] }[];
    };
    expect(r.items.map((i) => i.id)).toEqual(["f", "w", "b"]);
    expect(r.items.every((i) => Array.isArray(i.impacts))).toBe(true);
  });
});
