// v3.1 S4, Market and news and Today: the index's day change and a story's stock move say why they are empty.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../areas";
import { IndicesStrip } from "../panekit";
import { WordsProvider } from "../words";
import market from "./market";

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const view = (node: React.ReactNode, lang: "en" | "bn" = "en") =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider
        value={discoverWords(import.meta.glob("../words/*.json", { eager: true }) as never, lang)}
      >
        {node}
      </WordsProvider>
    </QueryClientProvider>,
  );
const serve = (routes: Record<string, unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const hit = Object.entries(routes).find(([p]) => String(url).includes(p));
      return hit ? Response.json(hit[1]) : Response.json({ error: "none" }, { status: 404 });
    }),
  );

it("the Nifty's day change says it is not available yet, in English and Bengali", async () => {
  const indices = {
    as_of: "2026-11-27T15:30:00+05:30",
    indices: [{ id: "nifty50", name: "Nifty 50", close: 24850.35, change_pct: null }],
  };
  serve({ "/api/market/indices": indices });
  view(<IndicesStrip />);
  expect((await screen.findByText("Nifty 50")).closest("li")?.textContent).toContain(
    "no day change yet",
  );
  cleanup();
  view(<IndicesStrip />, "bn");
  const li = (await screen.findByText("Nifty 50")).closest("li");
  expect(li?.textContent).not.toMatch(/panes\./);
  expect(li?.textContent).not.toContain("no day change yet");
});

it.each([
  [0.4, "up 0.4% on the day"],
  [-0.4, "down 0.4% on the day"],
  [0, "unchanged on the day"],
])("the Nifty's day change %j reads in words, not a signed number", async (change_pct, words) => {
  serve({
    "/api/market/indices": {
      as_of: "2026-11-27T15:30:00+05:30",
      indices: [{ id: "nifty50", name: "Nifty 50", close: 24850.35, change_pct }],
    },
  });
  view(<IndicesStrip />);
  const text = (await screen.findByText("Nifty 50")).closest("li")?.textContent;
  expect(text).toContain(words);
  expect(text).not.toContain("no day change yet");
  expect(text).not.toMatch(/[+\-−]\d/);
  cleanup();
  view(<IndicesStrip />, "bn");
  const bn = (await screen.findByText("Nifty 50")).closest("li")?.textContent;
  expect(bn).not.toMatch(/panes\./);
  expect(bn).not.toContain(words);
  expect(bn).not.toContain("{pct}");
});

it("a story's stock without a day move says so", async () => {
  const Market = market.Component;
  serve({
    "/api/news": {
      items: [
        {
          id: "n1",
          link: "https://example.test/n1",
          title: "Alfa wins an order",
          source: "Demo Wire",
          published_at: "2026-11-27T10:00:00+05:30",
          source_count: 1,
          weight: 2,
          impacts: [
            {
              id: "n1:ALFA",
              item_id: "n1",
              symbol: "ALFA",
              exchange: "NSE",
              relation: "self",
              direction: "good",
              size: "small",
              sector_only: false,
              why_en: "",
              why_bn: "",
              weight: 1,
              judged_at: "2026-11-27T10:00:00+05:30",
            },
          ],
        },
      ],
    },
    "/api/stocks/info": {
      stocks: [
        {
          symbol: "ALFA",
          name: "Alfa Works",
          sector: null,
          spark: [],
          price: 100,
          prev_close: null,
          price_on: "2026-11-27",
        },
      ],
    },
    "/api/market/indices": { as_of: null, indices: [] },
  });
  view(<Market />);
  expect(await screen.findByText("Alfa Works")).toBeTruthy();
  expect(await screen.findByText("no move yet")).toBeTruthy();
});
