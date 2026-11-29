// R35: search runs in the browser over the published file. One search makes zero requests (so zero database reads),
// the pointer is read once a day, and the old search endpoint is never called.
import { type StockListFile, searchStocks } from "@stockpilot/contract";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SearchBox } from "./SearchBox";
import { loadStockList } from "./stocklist";

const file: StockListFile = {
  run_id: "universe-20261129-aaaa1111",
  as_of: "2026-11-29",
  rows: [
    {
      symbol: "TARANG",
      name: "Tarang Telecom Limited",
      exchange: "NSE",
      segment: "NSE",
      aliases: "tarang telecom|tarang",
      status: "listed",
    },
    {
      symbol: "TARANG",
      name: "Tarang Telecom Limited",
      exchange: "BSE",
      segment: "BSE",
      aliases: "tarang telecom|tarang",
      status: "listed",
    },
    {
      symbol: "TAROLD",
      name: "Tarang Old Limited",
      exchange: "NSE",
      segment: "NSE",
      aliases: "tarang old|tarold",
      status: "delisted",
    },
    {
      symbol: "MITRA",
      name: "Mitra Software Limited",
      exchange: "NSE",
      segment: "NSE",
      aliases: "mitra software|mitra",
      status: "listed",
    },
  ],
};

function net() {
  const calls: string[] = [];
  const fetcher = vi.fn(async (url: string) => {
    calls.push(url);
    if (url === "/api/data/stocklist")
      return new Response(JSON.stringify({ file: "/data/stocklist.0123456789ab.json" }));
    if (url === "/data/stocklist.0123456789ab.json") return new Response(JSON.stringify(file));
    return new Response("{}", { status: 404 });
  });
  return { calls, fetcher: fetcher as unknown as typeof fetch };
}
const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
};

describe("stock list file", () => {
  it("reads the pointer once a day, then only the cached file", async () => {
    const n = net();
    const store = memory();
    const day = new Date("2026-11-29T05:00:00Z");
    expect(await loadStockList(n.fetcher, store, day)).toHaveLength(4);
    expect(await loadStockList(n.fetcher, store, day)).toHaveLength(4);
    expect(n.calls.filter((c) => c === "/api/data/stocklist")).toHaveLength(1);
    await loadStockList(n.fetcher, store, new Date("2026-11-30T05:00:00Z"));
    expect(n.calls.filter((c) => c === "/api/data/stocklist")).toHaveLength(2);
  });

  it("is null when nothing is published, or the file is malformed", async () => {
    const none = vi.fn(
      async () => new Response(JSON.stringify({ file: null })),
    ) as unknown as typeof fetch;
    expect(await loadStockList(none, memory())).toBeNull();
    const bad = vi.fn(async (u: string) =>
      u.startsWith("/api")
        ? new Response(JSON.stringify({ file: "/data/x" }))
        : new Response('{"rows":1}'),
    ) as unknown as typeof fetch;
    expect(await loadStockList(bad, memory())).toBeNull();
  });

  it("ranks like the search endpoint does: exact symbol, NSE before BSE, delisted last", () => {
    expect(searchStocks(file.rows, "tar").map((r) => `${r.symbol}:${r.exchange}`)).toEqual([
      "TARANG:NSE",
      "TARANG:BSE",
      "TAROLD:NSE",
    ]);
    expect(searchStocks(file.rows, "mitra soft")[0]?.symbol).toBe("MITRA");
  });
});

describe("search box", () => {
  it("one search makes zero requests after the file loads, and never calls /api/stocks/search", async () => {
    const n = net();
    const real = globalThis.fetch;
    globalThis.fetch = n.fetcher;
    try {
      render(<SearchBox />);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      const loaded = n.calls.length;
      expect(loaded).toBeGreaterThan(0);
      await userEvent.type(screen.getByRole("searchbox"), "tarang");
      await act(async () => {
        await new Promise((r) => setTimeout(r, 300));
      });
      expect(screen.getAllByText("Tarang Telecom Limited").length).toBeGreaterThan(0);
      expect(n.calls.length).toBe(loaded);
      expect(n.calls.some((c) => c.includes("/api/stocks/search"))).toBe(false);
    } finally {
      globalThis.fetch = real;
    }
  });
});
