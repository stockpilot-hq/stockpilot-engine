// Record: the scores the Live scorer keeps, drawn in both languages at desktop and phone widths; and what it says with no score yet.
import { type RecordScores, recordScreen } from "@stockpilot/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit";
import { setLang } from "../../theme/theme";
import { WordsProvider } from "../../words";
import pane from "./index";

const media = (phone: boolean) => (q: string) =>
  ({
    matches: phone && q.includes("max-width"),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }) as never;
afterEach(() => {
  setLang("en");
  cleanup();
  vi.unstubAllGlobals();
});

const scores: RecordScores = {
  as_of: "2026-12-03",
  windows: [
    {
      window_days: 63,
      months: 3,
      n: 40,
      standing: "lean",
      hit_share: 0.55,
      mean_excess: 0.0231,
      brier: 0.21,
      base_brier: 0.25,
      reliability: [
        { from: 0.2, to: 0.3, said: 0.25, happened: 0.3, n: 10 },
        { from: 0.7, to: 0.8, said: 0.74, happened: 0.7, n: 30 },
      ],
    },
    {
      window_days: 21,
      months: 1,
      n: 5,
      standing: "too_early",
      hit_share: 0.4,
      mean_excess: -0.011,
      brier: null,
      base_brier: null,
      reliability: [],
    },
  ],
  recent: [
    {
      symbol: "AAA",
      call_on: "2026-09-01",
      scored_on: "2026-12-01",
      window_days: 63,
      verdict: "Buy",
      chance: 0.74,
      hit: true,
      excess: 0.05,
    },
    {
      symbol: "BBB",
      call_on: "2026-10-30",
      scored_on: "2026-11-30",
      window_days: 21,
      verdict: "Sell",
      chance: null,
      hit: false,
      excess: -0.02,
    },
  ],
};
const none: RecordScores = {
  as_of: "2026-12-03",
  windows: scores.windows.map((w) => ({
    ...w,
    n: 0,
    standing: "too_early",
    hit_share: null,
    mean_excess: null,
    brier: null,
    base_brier: null,
    reliability: [],
  })),
  recent: [],
};

function mount(answer: unknown, lang: "en" | "bn" = "en", phone = false) {
  window.matchMedia = media(phone);
  setLang(lang);
  vi.stubGlobal("fetch", vi.fn(screenAnswers({ record: answer }, {})));
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  const C = pane.Component;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <C />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

it("shows the hit share, the excess over the TRI and the Brier score of each window, and how far to trust it", async () => {
  mount(recordScreen(scores));
  const three = await screen.findByTestId("record-window-63");
  expect(within(three).getByText("Over 3 months")).toBeTruthy();
  expect(within(three).getByText("40 calls scored")).toBeTruthy();
  expect(within(three).getByText("55%")).toBeTruthy();
  expect(within(three).getByText("+2.3%")).toBeTruthy();
  expect(within(three).getByText("0.210")).toBeTruthy();
  expect(within(three).getByText("0.250")).toBeTruthy();
  expect(
    within(three).getByText(/A lean, not yet a result; we wait for 100 scored calls/),
  ).toBeTruthy();
  const one = screen.getByTestId("record-window-21");
  expect(within(one).getByText("40%")).toBeTruthy();
  expect(within(one).getByText("−1.1%")).toBeTruthy();
  expect(within(one).queryByText("Brier score of our chances")).toBeNull(); // no chance was told for a month
  expect(within(one).getByText(/Too early to say; we wait for 30 scored calls/)).toBeTruthy();
  expect(screen.getByTestId("record-asof").textContent).toBe("Prices as of 3 Dec 2026");
});

it("draws the reliability table: the chance told against how often it happened", async () => {
  mount(recordScreen(scores));
  const bins = await screen.findAllByTestId("record-bin");
  expect(bins.map((b) => b.textContent)).toEqual(["20% to 30%25%30%10", "70% to 80%74%70%30"]);
});

it("lists the latest scored calls with their word, chance and result", async () => {
  mount(recordScreen(scores));
  const rows = await screen.findAllByTestId("record-row");
  expect(rows).toHaveLength(2);
  expect(within(rows[0] as HTMLElement).getByText("AAA")).toBeTruthy();
  expect(within(rows[0] as HTMLElement).getByText("Beat it")).toBeTruthy();
  expect(within(rows[0] as HTMLElement).getByText("+5.0%")).toBeTruthy();
  expect(within(rows[1] as HTMLElement).getByText("Fell short")).toBeTruthy();
  expect(within(rows[1] as HTMLElement).getByText("none told")).toBeTruthy();
});

for (const phone of [false, true]) {
  for (const lang of ["en", "bn"] as const) {
    it(`reads in ${lang} at ${phone ? "phone" : "desktop"} width with every part of the record present and no missing word`, async () => {
      mount(recordScreen(scores), lang, phone);
      const root = await screen.findByTestId("record");
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      for (const id of [
        "record-window-63",
        "record-window-21",
        "record-reliability",
        "record-recent",
      ])
        expect(screen.getByTestId(id)).toBeTruthy();
      expect(root.textContent).not.toMatch(/\b(?:record|shell|stock|fig)\.[a-z][\w.]*/);
      if (lang === "bn") {
        expect(root.textContent).toContain("আমাদের কলগুলো কেমন হয়েছে");
        expect(root.textContent).toMatch(/[০-৯]/);
      } else expect(root.textContent).toContain("How our calls have done");
    });
  }
}

it("says no call has finished yet, with no invented figure, when nothing is scored", async () => {
  mount(recordScreen(none));
  expect((await screen.findByTestId("record-none")).textContent).toMatch(
    /No call has finished its window yet/,
  );
  expect(screen.queryByTestId("record-reliability")).toBeNull();
  expect(screen.queryByTestId("record-recent")).toBeNull();
  expect(screen.getAllByText("0 calls scored")).toHaveLength(2);
});
