// The Market screen as a whole: its news tile section sits beside the others, and the two later sections answer plainly,
// each under its own banner flag. The sections themselves are tested in news, indices, flowsmovers and sector tests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import pane from "./index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const market = (sections: Record<string, unknown>) => ({
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections },
});

function show(answer: (url: string) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => answer(String(url))),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    "en",
  );
  const C = pane.Component;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <C />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const story = {
  id: "a",
  title: "Story a",
  link: "https://news.example/a",
  source: "Wire",
  source_count: 1,
  published_at: "2026-12-04T13:00:00+05:30",
  thumbnail: "",
  stocks: [],
};

/** The Worker as the Market screen sees it: the pointer, the screen at its run, and the flags the banners read. */
const store =
  (flags: Record<string, boolean>, sections: Record<string, unknown>) => (url: string) =>
    url === "/api/pointer/run"
      ? Response.json({ run: "r1" })
      : url === "/api/screen/r1/market"
        ? Response.json(market(sections))
        : Response.json({ flags });

describe("the Market screen", () => {
  it("draws every section from the one stored screen: a pointer and a screen, nothing else", async () => {
    const asked: string[] = [];
    show((url) => {
      asked.push(url);
      return store({}, { news: { as_of: "2026-12-04", stories: [story] } })(url);
    });
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(1));
    expect(asked.filter((u) => u.startsWith("/api/screen/"))).toEqual(["/api/screen/r1/market"]);
    expect(asked.filter((u) => u === "/api/pointer/run")).toHaveLength(1);
    expect(asked.some((u) => u.includes("/api/payload") || u.includes("/api/news"))).toBe(false);
  });

  it("the two later sections answer plainly, each under its own banner flag", async () => {
    show(store({}, {}));
    await waitFor(() => expect(screen.getByTestId("market-funds-empty")).toBeTruthy());
    expect(screen.getByTestId("market-exposure-empty")).toBeTruthy();
    cleanup();
    show(store({ "banner.market.funds": true }, {}));
    await waitFor(() => expect(screen.getByTestId("banner-market-funds")).toBeTruthy());
    expect(screen.queryByTestId("market-funds-empty")).toBeNull();
  });
});
