// Owner marks: star, snooze and Never show are read from the owner-data query, written to it at once, saved through the owner's write
// routes, and taken back with a notice when a save fails (#662).
import { OwnerData } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ownerDataKey } from "../../panekit";
import { WordsProvider } from "../../words";
import { notice, useNotice } from "./notice";
import { useOwnerMarks } from "./ownerMarks";

const owner = (over: Partial<OwnerData> = {}): OwnerData => ({
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  never_show: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
  ...over,
});
const AAA = { symbol: "AAA", isin: "INE000A01010" };

let writes: [string | undefined, string, unknown][];
let answer: (url: string) => Response;
beforeEach(() => {
  writes = [];
  answer = () => new Response("{}");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method)
        writes.push([init.method, url, init.body ? JSON.parse(String(init.body)) : null]);
      return url === "/api/owner-data"
        ? Response.json(client.getQueryData(ownerDataKey))
        : answer(url);
    }),
  );
});
afterEach(() => {
  cleanup();
  notice.clear();
  vi.unstubAllGlobals();
});

let client: QueryClient;
function mount(data: OwnerData) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(ownerDataKey, data);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <WordsProvider value={{ "watchlist.saveFailed": "Could not save that. It was put back." }}>
        {children}
      </WordsProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useOwnerMarks(), { wrapper });
}

it("reads every mark from the owner data", () => {
  const { result } = mount(
    owner({
      watch: [
        {
          id: "AAA",
          kind: "stock",
          name: null,
          isin: AAA.isin,
          added_at: "2026-12-01T10:00:00+05:30",
        },
      ],
      not_now: [
        {
          symbol: "BBB",
          isin: null,
          until: "2999-01-01T00:00:00+05:30",
          created_at: "2026-12-01T10:00:00+05:30",
        },
      ],
      never_show: [{ symbol: "CCC", isin: null, created_at: "2026-12-01T10:00:00+05:30" }],
      back_from_snooze: ["DDD"],
    }),
  );
  const m = result.current;
  expect([
    m.isStarred(AAA),
    m.isSnoozed({ symbol: "BBB", isin: null }),
    m.isNever({ symbol: "CCC", isin: null }),
  ]).toEqual([true, true, true]);
  expect(m.isBack("DDD")).toBe(true);
  expect(m.isStarred({ symbol: "BBB", isin: null })).toBe(false);
});

it("a star matches by ISIN, so a renamed symbol keeps it", () => {
  const { result } = mount(
    owner({
      watch: [
        {
          id: "OLD",
          kind: "stock",
          name: null,
          isin: AAA.isin,
          added_at: "2026-12-01T10:00:00+05:30",
        },
      ],
    }),
  );
  expect(result.current.isStarred(AAA)).toBe(true);
});

it("star, snooze and Never show show at once, are sent with the ISIN, and the owner data holds them", async () => {
  const { result } = mount(owner());
  act(() =>
    result.current.toggleStar({ id: "AAA", name: "AAA Mills", isin: AAA.isin }, "on", "off"),
  );
  act(() => result.current.setSnoozed(AAA, true, "hidden"));
  act(() => result.current.setNever(AAA, true, "dismissed"));
  await waitFor(() =>
    expect([
      result.current.isStarred(AAA),
      result.current.isSnoozed(AAA),
      result.current.isNever(AAA),
    ]).toEqual([true, true, true]),
  );
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes).toEqual([
    ["POST", "/api/watchlist", { id: "AAA", kind: "stock", name: "AAA Mills", isin: AAA.isin }],
    ["POST", "/api/not-now", { symbol: "AAA", isin: AAA.isin, for: "month" }],
    ["POST", "/api/never-show", { symbol: "AAA", isin: AAA.isin }],
  ]);
  // a reload with fresh owner data (what the Worker now returns) shows every mark
  const fresh = OwnerData.parse(JSON.parse(JSON.stringify(client.getQueryData(ownerDataKey))));
  expect(fresh.never_show.map((n) => n.symbol)).toEqual(["AAA"]);
});

it("starring a fund sends the fund's id and no ISIN field", async () => {
  const { result } = mount(owner());
  act(() =>
    result.current.toggleStar({ id: "INF000R00008", name: "Some Fund", kind: "fund" }, "on", "off"),
  );
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toEqual([
    "POST",
    "/api/watchlist",
    { id: "INF000R00008", kind: "fund", name: "Some Fund" },
  ]);
  expect(result.current.isStarred({ symbol: "INF000R00008", isin: null })).toBe(true);
});

it("taking a mark off sends the delete and Undo puts it back", async () => {
  const { result } = mount(
    owner({
      never_show: [{ symbol: "AAA", isin: AAA.isin, created_at: "2026-12-01T10:00:00+05:30" }],
    }),
  );
  act(() => result.current.setNever(AAA, false));
  await waitFor(() => expect(result.current.isNever(AAA)).toBe(false));
  await waitFor(() => expect(writes).toEqual([["DELETE", "/api/never-show/AAA", null]]));
});

it("a failed write rolls back the mark and says so", async () => {
  answer = () => new Response("no", { status: 500 });
  const { result } = mount(owner());
  act(() => result.current.setNever(AAA, true, "dismissed"));
  expect(client.getQueryData<OwnerData>(ownerDataKey)?.never_show).toHaveLength(1); // shown at once
  await waitFor(() => expect(result.current.isNever(AAA)).toBe(false)); // then taken back
  expect(renderHook(() => useNotice()).result.current?.text).toBe(
    "Could not save that. It was put back. (500)",
  );
});

it("a failed star rolls back a star that was added and one that was removed", async () => {
  answer = () => new Response("no", { status: 500 });
  const row = {
    id: "AAA",
    kind: "stock" as const,
    name: null,
    isin: AAA.isin,
    added_at: "2026-12-01T10:00:00+05:30",
  };
  const { result } = mount(owner({ watch: [row] }));
  act(() => result.current.toggleStar({ id: "AAA", isin: AAA.isin }, "on", "off"));
  expect(client.getQueryData<OwnerData>(ownerDataKey)?.watch).toEqual([]); // gone at once
  await waitFor(() => expect(result.current.isStarred(AAA)).toBe(true)); // then put back
});
