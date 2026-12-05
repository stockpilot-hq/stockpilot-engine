// Market & News tiles from the market payload (the news_feed Job): thumbnail, story link, source, time and the stocks each
// story names; absent when the payload holds no story; in English and Bengali.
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
  stocks: [],
  ...over,
});
const payload = (sections: Record<string, unknown>) => ({
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: "d".repeat(64),
  body: { version: 1, sections },
});

function show(body: unknown, lang: "en" | "bn" = "en") {
  vi.stubGlobal("fetch", vi.fn(screenAnswers({ market: body })));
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

describe("Market news tiles", () => {
  it("draws each story as a tile with its picture, link, source and the stocks it names", async () => {
    show(
      payload({
        news: {
          as_of: "2026-12-04",
          stories: [
            story("a", {
              source_count: 3,
              stocks: [
                {
                  symbol: "AAA",
                  name: "Aaa Works Limited",
                  direction: "good",
                  why_en: "Orders rise.",
                  why_bn: "অর্ডার বাড়ছে।",
                },
                {
                  symbol: "BBB",
                  name: "Bbb Bank Limited",
                  direction: "bad",
                  why_en: "Margins fall.",
                  why_bn: "মার্জিন কমছে।",
                },
              ],
            }),
            story("b", { thumbnail: "", source: "Daily" }),
          ],
        },
      }),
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
    expect(a?.textContent).toContain("Aaa Works Limited");
    expect(a?.textContent).toContain("Good for it");
    expect(a?.textContent).toContain("Orders rise.");
    expect(a?.textContent).toContain("Margins fall.");
    expect(a?.querySelector("a[href='/stock?s=BBB']")?.textContent).toContain("Bbb Bank Limited");
    expect(b?.querySelector("img")).toBeNull();
    expect(b?.textContent).toContain("Daily");
    expect(b?.textContent).not.toContain("sources");
  });

  it("says which day the stories are up to", async () => {
    show(payload({ news: { as_of: "2026-12-04", stories: [story("a")] } }));
    await waitFor(() => expect(screen.getByTestId("news-asof")).toBeTruthy());
    expect(screen.getByTestId("news-asof").textContent).toBe("Stories up to 4 Dec 2026.");
  });

  it("decodes entities the feeds leave in a title", async () => {
    show(
      payload({
        news: { as_of: "2026-12-04", stories: [story("a", { title: "Tom &amp; Jerry rally" })] },
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("news-tile").textContent).toContain("Tom & Jerry"),
    );
  });

  it("is absent when the payload holds no story", async () => {
    show(payload({ news: { as_of: null, stories: [] } }));
    await waitFor(() => expect(screen.queryByTestId("news-loading")).toBeNull());
    expect(document.querySelector("[data-pane=news]")).toBeNull();
    cleanup();
    show(payload({}));
    await waitFor(() => expect(screen.queryByTestId("news-loading")).toBeNull());
    expect(document.querySelector("[data-pane=news]")).toBeNull();
  });

  it("speaks Bengali", async () => {
    show(
      payload({ news: { as_of: "2026-12-04", stories: [story("a", { source_count: 2 })] } }),
      "bn",
    );
    await waitFor(() => expect(screen.getByTestId("news-asof").textContent).toContain("পর্যন্ত"));
    expect(screen.getByTestId("news-tile").textContent).toContain("2টি সূত্র");
  });
});
