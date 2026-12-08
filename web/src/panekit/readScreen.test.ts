// readScreen(name, run?): the one typed read of a stored screen (ADR 0020). It names the run through the pointer unless the
// caller already has it, then reads the screen at the run's address and checks it against the contract.
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { PaneHttpError } from "./fetchPane";
import { readScreen, readScreenFor, readScreenKept } from "./readScreen";

const market = {
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections: {} },
};

function fakeStore(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    return url in answers
      ? Response.json(answers[url])
      : Response.json({ error: "not found" }, { status: 404 });
  };
  return { asked, fetcher };
}

describe("readScreen", () => {
  it("reads the pointer, then the screen at that run's address", async () => {
    const { asked, fetcher } = fakeStore({
      "/api/pointer/run": { run: "r7" },
      "/api/screen/r7/market": market,
    });
    const got = await readScreen("market", undefined, fetcher);
    expect(got.as_of).toBe("2026-12-04");
    expect(asked).toEqual(["/api/pointer/run", "/api/screen/r7/market"]);
  });

  it("reads a screen the publish did not rewrite at the run the pointer lists for it (#502)", async () => {
    const { asked, fetcher } = fakeStore({
      "/api/pointer/run": { run: "r8", screens: { market: "r7" } },
      "/api/screen/r7/market": market,
    });
    await readScreen("market", undefined, fetcher);
    expect(asked).toEqual(["/api/pointer/run", "/api/screen/r7/market"]);
  });

  it("keeps a screen the publish did not rewrite in the cache across publishes", async () => {
    const client = new QueryClient();
    const { asked, fetcher } = fakeStore({
      "/api/pointer/run": { run: "r8", screens: { market: "r7" } },
      "/api/screen/r7/market": market,
    });
    await readScreenKept(client, "market", fetcher);
    await readScreenKept(client, "market", fetcher);
    expect(asked.filter((u) => u.startsWith("/api/screen/"))).toEqual(["/api/screen/r7/market"]);
  });

  it("is one request when the run is known", async () => {
    const { asked, fetcher } = fakeStore({ "/api/screen/r7/market": market });
    await readScreen("market", "r7", fetcher);
    expect(asked).toEqual(["/api/screen/r7/market"]);
  });

  it("refuses a screen that breaks its shape", async () => {
    const { fetcher } = fakeStore({
      "/api/screen/r7/market": { ...market, key: "today" },
    });
    await expect(readScreen("market", "r7", fetcher)).rejects.toThrow();
  });

  it("raises an HTTP error when the screen is not stored", async () => {
    const { fetcher } = fakeStore({ "/api/pointer/run": { run: "r7" } });
    await expect(readScreen("market", undefined, fetcher)).rejects.toBeInstanceOf(PaneHttpError);
  });
});

describe("readScreenFor", () => {
  const watchlist = {
    key: "watchlist",
    as_of: "2026-12-04",
    built_at: "2026-12-04T20:00:00+05:30",
    hash: "d".repeat(64),
    body: { version: 1, sections: { stocks: { as_of: "2026-12-04", stocks: [] } } },
  };

  it("reads Today, Watchlist and the marks narrowed to the owner, in one request and no pointer", async () => {
    const { asked, fetcher } = fakeStore({ "/api/my/screen/watchlist": watchlist });
    const got = await readScreenFor(new QueryClient(), "watchlist", fetcher);
    expect(got.key).toBe("watchlist");
    expect(asked).toEqual(["/api/my/screen/watchlist"]);
  });

  it("asks again each time, since a star changes what the owner's list holds", async () => {
    const { asked, fetcher } = fakeStore({ "/api/my/screen/watchlist": watchlist });
    const client = new QueryClient();
    await readScreenFor(client, "watchlist", fetcher);
    await readScreenFor(client, "watchlist", fetcher);
    expect(asked).toHaveLength(2);
  });

  it("reads any other screen as built, kept for its run", async () => {
    const { asked, fetcher } = fakeStore({
      "/api/pointer/run": { run: "r7" },
      "/api/screen/r7/market": market,
    });
    await readScreenFor(new QueryClient(), "market", fetcher);
    expect(asked).toEqual(["/api/pointer/run", "/api/screen/r7/market"]);
  });
});
