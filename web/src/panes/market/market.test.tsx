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

describe("the Market screen", () => {
  it("draws the news tiles beside the other sections, all from the one market payload", async () => {
    const asked: string[] = [];
    show((url) => {
      asked.push(url);
      return url.includes("/api/payload/market")
        ? Response.json(
            market({
              news: {
                as_of: "2026-12-04",
                stories: [
                  {
                    id: "a",
                    title: "Story a",
                    link: "https://news.example/a",
                    source: "Wire",
                    source_count: 1,
                    published_at: "2026-12-04T13:00:00+05:30",
                    thumbnail: "",
                    stocks: [],
                  },
                ],
              },
            }),
          )
        : Response.json({ flags: {} });
    });
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(1));
    expect(asked.some((u) => u.includes("/api/news"))).toBe(false);
  });

  it("the two later sections answer plainly, each under its own banner flag", async () => {
    show((url) =>
      url.includes("/api/flags") ? Response.json({ flags: {} }) : Response.json(market({})),
    );
    await waitFor(() => expect(screen.getByTestId("market-funds-empty")).toBeTruthy());
    expect(screen.getByTestId("market-exposure-empty")).toBeTruthy();
    cleanup();
    show((url) =>
      url.includes("/api/flags")
        ? Response.json({ flags: { "banner.market.funds": true } })
        : Response.json(market({})),
    );
    await waitFor(() => expect(screen.getByTestId("banner-market-funds")).toBeTruthy());
    expect(screen.queryByTestId("market-funds-empty")).toBeNull();
  });
});
