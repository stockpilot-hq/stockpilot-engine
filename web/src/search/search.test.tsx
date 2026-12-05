// The search box reads the `search` payload (Parts of master rows) once, then searches in the browser: a stock by name,
// symbol or ISIN, a fund by name; one search makes no request.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ID from "../../../py/tests/fixtures/public_ids.json";
import { loadSearch, SEARCH_URL } from "./payload";
import { SearchBox } from "./SearchBox";

const rows = [
  [
    [ID.SBIN, "SBIN", "State Bank of India", "stock", "NSE"],
    [ID.FORBESCO, "FORBESCO", "FORBES & COMPANY LTD.", "stock", "BSE"],
  ],
  [[ID.PPFAS_FLEXI, "122639", "Parag Parikh Flexi Cap Fund - Direct Plan - Growth", "fund", "MF"]],
];

function net(opts: { fail?: boolean } = {}) {
  const calls: string[] = [];
  const fetcher = vi.fn(async (url: string) => {
    calls.push(url);
    if (url === "/api/owner-data")
      return Response.json({
        watch: [],
        held: [],
        held_as_of: null,
        not_now: [],
        back_from_snooze: [],
        money_left: null,
      });
    if (opts.fail) return new Response("{}", { status: 500 });
    const part = Number(new URL(url, "http://x").searchParams.get("part") ?? 0);
    const body = { part, parts: 2, as_of: "2026-11-20", rows: rows[part] };
    return new Response(JSON.stringify({ key: "search", as_of: "2026-11-20", body }));
  });
  return { calls, fetcher: fetcher as unknown as typeof fetch };
}

describe("loadSearch", () => {
  it("reads every Part the first one announces", async () => {
    const n = net();
    const got = await loadSearch(n.fetcher);
    expect(got).toHaveLength(3);
    expect(n.calls.sort()).toEqual([SEARCH_URL, `${SEARCH_URL}?part=1`]);
  });
  it("is null when the payload cannot be read", async () => {
    expect(await loadSearch(net({ fail: true }).fetcher)).toBeNull();
  });
});

afterEach(cleanup);

describe("search box", () => {
  async function typed(text: string) {
    const n = net();
    const real = globalThis.fetch;
    globalThis.fetch = n.fetcher;
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <SearchBox />
        </QueryClientProvider>,
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      const loaded = n.calls.length;
      await userEvent.type(screen.getByRole("searchbox"), text);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
      expect(n.calls.length).toBe(loaded);
    } finally {
      globalThis.fetch = real;
    }
  }
  it("finds a stock by name", async () => {
    await typed("bank of india");
    expect(screen.getAllByText("State Bank of India").length).toBeGreaterThan(0);
  });
  it("finds a stock by ISIN", async () => {
    await typed(ID.FORBESCO);
    expect(screen.getAllByText("FORBES & COMPANY LTD.").length).toBeGreaterThan(0);
  });
  it("finds a fund by name", async () => {
    await typed("flexi cap");
    expect(screen.getAllByText(/Parag Parikh Flexi Cap Fund/).length).toBeGreaterThan(0);
  });
});
