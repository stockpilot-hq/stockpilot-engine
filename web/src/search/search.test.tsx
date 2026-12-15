// The search box reads the `search` screen (the master rows) once, then searches in the browser (read when the box is first used): a stock or an ETF by name,
// symbol or ISIN, a fund by name, each with its board (the test shows a word as its key: no words are loaded); one search makes no request.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ID from "../../../py/tests/fixtures/public_ids.json";
import { screenAnswers } from "../panekit";
import { loadSearch } from "./loadSearch";
import { SearchBox } from "./SearchBox";

const rows = [
  [ID.SBIN, "SBIN", "State Bank of India", "stock", "main"],
  [ID.FORBESCO, "FORBESCO", "FORBES & COMPANY LTD.", "stock", "bse"],
  [ID.MHHL, "MHHL", "Mahamaya Hotels Limited", "stock", "sme"],
  [ID.PPFAS_FLEXI, "FLEXIETF", "Parag Parikh Flexi Cap ETF", "etf", "main"],
  [ID.AXIS_CHILDREN, "135762", "Axis Children's Fund - Direct Plan", "fund", ""],
];
const searchScreen = {
  key: "search",
  as_of: "2026-11-20",
  built_at: "2026-11-20T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections: { rows: { as_of: "2026-11-20", rows } } },
};
const owner = {
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  never_show: [],
  back_from_snooze: [],
  money_left: null,
};

function net(opts: { fail?: boolean } = {}) {
  const calls: string[] = [];
  const answer = screenAnswers({ search: searchScreen }, owner);
  const fetcher = vi.fn(async (url: string) => {
    calls.push(url);
    return opts.fail ? new Response("{}", { status: 500 }) : answer(url);
  });
  return { calls, fetcher: fetcher as unknown as typeof fetch };
}

describe("loadSearch", () => {
  it("reads the search screen of the run the pointer names, once", async () => {
    const n = net();
    const got = await loadSearch(new QueryClient(), n.fetcher);
    expect(got).toHaveLength(5);
    expect(n.calls).toEqual(["/api/pointer/run", "/api/screen/r1/search"]);
  });
  it("is null when the screen cannot be read", async () => {
    expect(await loadSearch(new QueryClient(), net({ fail: true }).fetcher)).toBeNull();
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
      expect(n.calls.filter((u) => u.startsWith("/api/screen/"))).toEqual([]); // opening a page reads no search list
      await userEvent.type(screen.getByRole("searchbox"), text);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
      expect(n.calls.filter((u) => u.startsWith("/api/screen/"))).toEqual([
        "/api/screen/r1/search",
      ]); // one read, however much is typed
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
  it("finds an ETF and says it is one", async () => {
    await typed("flexietf");
    expect(screen.getByText("Parag Parikh Flexi Cap ETF")).toBeTruthy();
    expect(screen.getByText("search.etf")).toBeTruthy();
  });
  it("shows the board of an SME stock and of a stock only BSE lists, and none for an NSE one", async () => {
    await typed("mhhl");
    expect(screen.getByText("search.sme")).toBeTruthy();
    cleanup();
    await typed("forbesco");
    expect(screen.getByText("search.bse")).toBeTruthy();
    cleanup();
    await typed("sbin");
    expect(screen.queryByText("search.sme")).toBeNull();
    expect(screen.queryByText("search.bse")).toBeNull();
  });
  it("finds a fund by name", async () => {
    await typed("children");
    expect(screen.getAllByText(/Axis Children/).length).toBeGreaterThan(0);
  });
});
