import { describe, expect, it } from "vitest";
import { STOCK_SHARDS, stockScreenName, stockShard } from "./screens";

// The expected shards are from Python's zlib.crc32(symbol) % 32: the Job and the client must agree on them.
describe("stock shards", () => {
  it("places a stock where the Python Job places it", () => {
    expect(STOCK_SHARDS).toBe(32);
    expect(stockShard("RELIANCE")).toBe(8);
    expect(stockShard("M&M")).toBe(8);
    expect(stockShard("TCS")).toBe(22);
    expect(stockShard("A")).toBe(11);
  });

  it("names the screen with a two-digit shard and ignores case", () => {
    expect(stockScreenName("tcs")).toBe("stock-22");
    expect(stockScreenName("A")).toBe("stock-11");
    expect(stockScreenName("ABB")).toMatch(/^stock-\d\d$/);
  });
});
