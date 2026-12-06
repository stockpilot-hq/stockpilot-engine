import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watch } from "./watch";

// The owner's star and snooze are saved with the stock's ISIN, so a symbol rename keeps them (ADR 0014, #404).
const sent = () =>
  (fetch as unknown as { mock: { calls: [string, RequestInit | undefined][] } }).mock.calls.map(
    ([url, init]) => [init?.method, url, init?.body ? JSON.parse(String(init.body)) : null],
  );

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}")),
  );
});
afterEach(() => vi.unstubAllGlobals());

it("starring a stock sends its ISIN", () => {
  watch.toggleStar({ id: "AAA", name: "AAA Mills", isin: "INE000A00001" }, "on", "off");
  expect(sent()).toEqual([
    [
      "POST",
      "/api/watchlist",
      { id: "AAA", kind: "stock", name: "AAA Mills", isin: "INE000A00001" },
    ],
  ]);
});

it("starring a fund sends the fund's id and no ISIN field", () => {
  watch.toggleStar({ id: "INE000R00008", name: "Some Fund", kind: "fund" }, "on", "off");
  expect(sent()).toEqual([
    ["POST", "/api/watchlist", { id: "INE000R00008", kind: "fund", name: "Some Fund" }],
  ]);
});

it("hiding a stock for a while sends its ISIN", () => {
  watch.set("snooze", "BBB", true, undefined, "INE000B00002");
  expect(sent()).toEqual([
    ["POST", "/api/not-now", { symbol: "BBB", isin: "INE000B00002", for: "month" }],
  ]);
});
