import { describe, expect, it } from "vitest";
import { stockIndex } from "./stockref";

const row = (symbol: string, isin: string | null, tag = symbol) => ({ symbol, isin, tag });

describe("stock matcher", () => {
  it("matches by ISIN first, so a renamed symbol keeps its row", () => {
    const rows = stockIndex([row("OLD", "INE000A00001"), row("NEW", "INE000B00002")]);
    expect(rows.find({ symbol: "RENAMED", isin: "INE000A00001" })?.tag).toBe("OLD");
  });

  it("an ISIN match beats a symbol match on another row", () => {
    const rows = stockIndex([row("ABC", null, "by symbol"), row("XYZ", "INE000A00001", "by isin")]);
    expect(rows.find({ symbol: "ABC", isin: "INE000A00001" })?.tag).toBe("by isin");
  });

  it("falls back to the symbol, in any case, when either side has no ISIN", () => {
    const rows = stockIndex([row("abc", null), row("DEF", "INE000D00004")]);
    expect(rows.find({ symbol: "ABC", isin: "INE000C00003" })?.symbol).toBe("abc");
    expect(rows.find({ symbol: "def", isin: null })?.symbol).toBe("DEF");
  });

  it("the same symbol on another ISIN is another stock", () => {
    const rows = stockIndex([row("OLD", "INE000A00001")]);
    expect(rows.find({ symbol: "OLD", isin: "INE000Q00007" })).toBeUndefined();
  });

  it("finds nothing in an empty index and takes rows one at a time", () => {
    const rows = stockIndex<ReturnType<typeof row>>();
    expect(rows.find({ symbol: "A", isin: null })).toBeUndefined();
    rows.add(row("A", null));
    expect(rows.find({ symbol: "a", isin: null })?.symbol).toBe("A");
  });
});
