// Market & News from the market screen: stories in three sections (your stocks, Indian market, world), ranked by closeness to the
// owner's stocks, source weight, agreement and fade. A story that touches only a sector carries a grey mark and no direction.
// Absent when the screen holds no story; in English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import { NewsSection } from "./News";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const story = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: "2026-12-04T13:00:00+05:30",
  thumbnail: `https://img.example/${id}.jpg`,
  kind: "wire",
  region: "india",
  weight: 2,
  fade: 0.5,
  slow_fade: 0.9,
  size: null,
  sector: null,
  stocks: [],
  ...over,
});
const stock = (symbol: string, over: Record<string, unknown> = {}) => ({
  symbol,
  isin: `INE000${symbol}000`,
  name: `${symbol} Works Limited`,
  sector: "Autos",
  direction: "good",
  size: "small",
  why_en: "Orders rise.",
  why_bn: "অর্ডার বাড়ছে।",
  ...over,
});
const payload = (sections: Record<string, unknown>) => ({
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections },
});
const news = (stories: unknown[], sectors: Record<string, string[]> = {}) =>
  payload({
    news: { as_of: "2026-12-04", ranked_at: "2026-12-04T22:00:00+05:30", stories, sectors },
  });
const newsAt = (stories: unknown[], rankedAt: string) =>
  payload({ news: { as_of: "2026-11-28", ranked_at: rankedAt, stories, sectors: {} } });
const mine = {
  watch: [
    {
      id: "BBB",
      kind: "stock",
      name: null,
      isin: "INE000BBB000",
      added_at: "2026-11-01T10:00:00+05:30",
    },
  ],
  held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 10 }],
  held_as_of: "2026-12-03",
  not_now: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
};

function show(
  body: unknown,
  lang: "en" | "bn" = "en",
  owner: unknown = mine,
  overlays: Record<string, unknown> = {},
) {
  vi.stubGlobal("fetch", vi.fn(screenAnswers({ market: body }, owner, overlays)));
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <NewsSection />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const titles = (id: string) =>
  [...(screen.getByTestId(`news-${id}`).querySelectorAll("[data-testid=news-tile] h4") ?? [])].map(
    (h) => h.textContent,
  );

const latest = (stories: unknown[], rankedAt: string) => ({
  as_of: "2026-12-04",
  ranked_at: rankedAt,
  stories,
  sectors: {},
});

describe("Market news refreshed every 15 minutes (#446)", () => {
  it("shows the latest-news overlay in place of the screen's stories when it is the newer, and says when it was updated", async () => {
    show(newsAt([story("morning")], "2026-11-28T07:40:00+05:30"), "en", mine, {
      "news-latest": latest([story("morning"), story("midday")], "2026-11-28T09:45:00+05:30"),
    });
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(2));
    expect(titles("india").sort()).toEqual(["Story midday", "Story morning"]);
    expect(screen.getByTestId("freshness").textContent).toBe("Updated 9:45 am today");
  });

  it("keeps the screen's stories when the overlay is older than the screen (a morning run after a stale refresh)", async () => {
    show(newsAt([story("morning")], "2026-11-28T07:40:00+05:30"), "en", mine, {
      "news-latest": latest([story("old")], "2026-11-27T11:00:00+05:30"),
    });
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(titles("india")).toEqual(["Story morning"]);
  });

  it("ranks the overlay's stories for this owner like the screen's", async () => {
    show(newsAt([story("a")], "2026-11-28T07:40:00+05:30"), "en", mine, {
      "news-latest": latest(
        [story("a"), story("held", { stocks: [stock("AAA")] })],
        "2026-11-28T09:45:00+05:30",
      ),
    });
    await waitFor(() => expect(screen.getByTestId("news-yours")).toBeTruthy());
    expect(titles("yours")).toEqual(["Story held"]);
  });
});

describe("Market news tiles", () => {
  it("draws each story as a tile with its picture, link, source and the stocks it names", async () => {
    show(
      news([
        story("a", {
          source_count: 3,
          stocks: [
            stock("AAA"),
            stock("ZZZ", {
              name: "Zzz Bank Limited",
              direction: "bad",
              why_en: "Margins fall.",
              why_bn: "মার্জিন কমছে।",
            }),
          ],
        }),
        story("b", { thumbnail: "", source: "Daily" }),
      ]),
    );
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(2));
    const [a, b] = screen.getAllByTestId("news-tile");
    const link = a?.querySelector("a[href='https://news.example/a']");
    expect(link?.textContent).toBe("Story a");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toContain("noopener");
    expect(a?.querySelector("img")?.getAttribute("src")).toBe("https://img.example/a.jpg");
    expect(a?.textContent).toContain("Wire");
    expect(a?.textContent).toContain("3 sources");
    expect(a?.textContent).toContain("AAA Works Limited");
    expect(a?.textContent).toContain("Good for it");
    expect(a?.textContent).toContain("Orders rise.");
    expect(a?.textContent).toContain("Margins fall.");
    expect(a?.querySelector("a[href='/stock?s=ZZZ']")?.textContent).toContain("Zzz Bank Limited");
    expect(b?.querySelector("img")).toBeNull();
    expect(b?.textContent).toContain("Daily");
    expect(b?.textContent).not.toContain("sources");
  });

  it("shows your stocks first, then the Indian market, then the world, each ranked", async () => {
    show(
      news(
        [
          story("india-low", { weight: 1 }),
          story("world-high", { region: "world", weight: 3 }),
          story("india-high", { weight: 3 }),
          story("world-low", { region: "world", weight: 1 }),
          story("watched", { stocks: [stock("BBB")] }),
          story("held", { stocks: [stock("AAA")] }),
        ],
        {},
      ),
    );
    await waitFor(() => expect(screen.getByTestId("news-yours")).toBeTruthy());
    const heads = [...document.querySelectorAll("[data-pane=news] h3.mk-sec")].map(
      (h) => h.textContent,
    );
    expect(heads).toEqual(["Your stocks", "Indian market", "World"]);
    expect(titles("yours")).toEqual(["Story held", "Story watched"]);
    expect(titles("india")).toEqual(["Story india-high", "Story india-low"]);
    expect(titles("world")).toEqual(["Story world-high", "Story world-low"]);
  });

  it("says why a story is in your stocks: we hold it, we watch it, or it is a sector we hold", async () => {
    show(
      news(
        [
          story("held", { stocks: [stock("AAA")] }),
          story("watched", { stocks: [stock("BBB")] }),
          story("sector", { sector: "Steel", weight: 1 }),
        ],
        { Steel: ["AAA"] },
      ),
    );
    await waitFor(() => expect(screen.getByTestId("news-yours")).toBeTruthy());
    const [held, watched, sector] = screen.getAllByTestId("news-tile");
    expect(held?.textContent).toContain("We hold it");
    expect(watched?.textContent).toContain("On our watchlist");
    expect(sector?.textContent).toContain("A sector we hold");
  });

  it("marks a story that touches only a sector with a grey mark and no direction", async () => {
    show(news([story("s", { sector: "Banks" })]));
    await waitFor(() => expect(screen.getByTestId("news-sector")).toBeTruthy());
    const tile = screen.getByTestId("news-tile");
    expect(screen.getByTestId("news-sector").textContent).toBe("Sector news: Banks");
    expect(screen.getByTestId("news-sector").className).toContain("sector");
    expect(tile.textContent).not.toMatch(/Good for it|Bad for it|Mixed/);
    expect(tile.querySelector("[data-testid=news-impact]")).toBeNull();
  });

  it("leaves a section out when it has no story", async () => {
    show(news([story("a")]));
    await waitFor(() => expect(screen.getByTestId("news-india")).toBeTruthy());
    expect(screen.queryByTestId("news-yours")).toBeNull();
    expect(screen.queryByTestId("news-world")).toBeNull();
  });

  it("says which day the stories are up to", async () => {
    show(news([story("a")]));
    await waitFor(() => expect(screen.getByTestId("news-asof")).toBeTruthy());
    expect(screen.getByTestId("news-asof").textContent).toBe("Stories up to 4 Dec 2026.");
  });

  it("decodes entities the feeds leave in a title", async () => {
    show(news([story("a", { title: "Tom &amp; Jerry rally" })]));
    await waitFor(() =>
      expect(screen.getByTestId("news-tile").textContent).toContain("Tom & Jerry"),
    );
  });

  it("is absent when the screen holds no story", async () => {
    show(
      payload({
        news: { as_of: null, ranked_at: "2026-12-04T22:00:00+05:30", stories: [], sectors: {} },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("news-loading")).toBeNull());
    expect(document.querySelector("[data-pane=news]")).toBeNull();
    cleanup();
    show(payload({}));
    await waitFor(() => expect(screen.queryByTestId("news-loading")).toBeNull());
    expect(document.querySelector("[data-pane=news]")).toBeNull();
  });

  it("speaks Bengali", async () => {
    show(news([story("a", { source_count: 2, sector: "Banks" })]), "bn");
    await waitFor(() => expect(screen.getByTestId("news-tile")).toBeTruthy());
    expect(screen.getByTestId("news-asof").textContent).toContain("পর্যন্ত");
    expect(screen.getByTestId("news-tile").textContent).toContain("2টি সূত্র");
    expect(screen.getByTestId("news-sector").textContent).toContain("সেক্টর");
    expect(document.querySelector("h3.mk-sec")?.textContent).toBe("ভারতের বাজার");
  });
});
