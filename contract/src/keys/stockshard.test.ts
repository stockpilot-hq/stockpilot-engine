import { describe, expect, it } from "vitest";
import { STOCK_SHARDS, stockScreenName, stockShard } from "./keys";

// The expected shards are from Python's zlib.crc32(symbol) % 256: the Job and the client must agree on them.
describe("stock shards", () => {
  it("places a stock where the Python Job places it", () => {
    expect(STOCK_SHARDS).toBe(256);
    expect(stockShard("RELIANCE")).toBe(104);
    expect(stockShard("M&M")).toBe(136);
    expect(stockShard("TCS")).toBe(246);
    expect(stockShard("A")).toBe(139);
  });

  it("names the screen `stock-NN` (`stock-NNN` from shard 100) and ignores case", () => {
    expect(stockScreenName("tcs")).toBe("stock-246");
    expect(stockScreenName("A")).toBe("stock-139");
    expect(stockScreenName("ABB")).toMatch(/^stock-\d{2,3}$/);
  });
});
