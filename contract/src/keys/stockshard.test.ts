import { describe, expect, it } from "vitest";
import { STOCK_SHARDS, stockScreenName, stockShard } from "./keys";

// The expected shards are from Python's zlib.crc32(symbol) % 128: the Job and the client must agree on them.
describe("stock shards", () => {
  it("places a stock where the Python Job places it", () => {
    expect(STOCK_SHARDS).toBe(128);
    expect(stockShard("RELIANCE")).toBe(104);
    expect(stockShard("M&M")).toBe(8);
    expect(stockShard("TCS")).toBe(118);
    expect(stockShard("A")).toBe(11);
  });

  it("names the screen `stock-NN` (`stock-NNN` from shard 100) and ignores case", () => {
    expect(stockScreenName("tcs")).toBe("stock-118");
    expect(stockScreenName("A")).toBe("stock-11");
    expect(stockScreenName("ABB")).toMatch(/^stock-\d{2,3}$/);
  });
});
