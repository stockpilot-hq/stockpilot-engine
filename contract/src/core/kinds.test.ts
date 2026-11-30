import { describe, expect, it } from "vitest";
import { datasets } from "../datasets";
import { DataKind, datasetKinds, kindOf, OWNER_TABLES, RECORD_TABLES } from "./kinds";

describe("the five kinds of data (ADR 0011)", () => {
  it("are owner data, records, price history, published data and controls", () => {
    expect(DataKind.options).toEqual([
      "owner_data",
      "record",
      "price_history",
      "published_data",
      "controls",
    ]);
  });
  it("record_runs is published data, not owner data", () =>
    expect(kindOf("record_runs")).toBe("published_data"));
  it("news is published data", () => expect(kindOf("news_items")).toBe("published_data"));
  it("what a person gives is owner data", () => {
    expect(kindOf("documents")).toBe("owner_data");
    expect(kindOf("feedback")).toBe("owner_data");
  });
  it("names every dataset, and no table is both owner and record", () => {
    expect(Object.keys(datasetKinds).sort()).toEqual(Object.keys(datasets).sort());
    expect(OWNER_TABLES.filter((t) => (RECORD_TABLES as readonly string[]).includes(t))).toEqual(
      [],
    );
  });
  it("lists the record tables by name, archived days, long-term marks and smallcase orders among them", () => {
    for (const t of [
      "archived_days",
      "long_term_marks",
      "smallcase_orders",
      "calls",
      "call_scores",
    ])
      expect(RECORD_TABLES).toContain(t);
  });
});
