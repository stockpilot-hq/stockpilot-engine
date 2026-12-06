// The Market screen as a whole: its news section sits beside the others, and no section is a "Later" placeholder: every block on the
// screen has something in it. The sections themselves are tested in news, indices, flowsmovers and sector tests.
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
  kind: "wire",
  region: "india",
  weight: 2,
  fade: 0.5,
  slow_fade: 0.9,
  size: null,
  sector: null,
  stocks: [],
};
const owner = {
  watch: [],
  held: [],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
};

/** The Worker as the Market screen sees it: the pointer, the screen at its run, and the flags the banners read. */
const store =
  (flags: Record<string, boolean>, sections: Record<string, unknown>) => (url: string) =>
    url === "/api/pointer/run"
      ? Response.json({ run: "r1" })
      : url === "/api/screen/r1/market"
        ? Response.json(market(sections))
        : url === "/api/owner-data"
          ? Response.json(owner)
          : Response.json({ flags });

describe("the Market screen", () => {
  it("draws every section from the one stored screen: a pointer and a screen, nothing else", async () => {
    const asked: string[] = [];
    show((url) => {
      asked.push(url);
      return store(
        {},
        {
          news: {
            as_of: "2026-12-04",
            ranked_at: "2026-12-04T22:00:00+05:30",
            stories: [story],
            sectors: {},
          },
        },
      )(url);
    });
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(1));
    expect(asked.filter((u) => u.startsWith("/api/screen/"))).toEqual(["/api/screen/r1/market"]);
    expect(asked.filter((u) => u === "/api/pointer/run")).toHaveLength(1);
    expect(asked.filter((u) => u === "/api/owner-data")).toHaveLength(1);
    expect(asked.some((u) => u.includes("/api/payload") || u.includes("/api/news"))).toBe(false);
  });

  it("has no Later placeholder: no section stands in for data that does not exist", async () => {
    show(store({}, {}));
    await new Promise((r) => setTimeout(r, 50)); // long enough for the flags and the screen to answer; a placeholder would show by now
    expect(document.body.textContent).not.toMatch(/Later|not ready yet/);
    expect(screen.queryByTestId("market-funds-empty")).toBeNull();
    expect(screen.queryByTestId("market-exposure-empty")).toBeNull();
  });
});
