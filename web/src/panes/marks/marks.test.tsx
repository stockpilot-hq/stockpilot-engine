// What changed: marks from the published screen, unseen ones first, each a plain sentence in English and Bengali; opening a stock or
// pressing "mark all seen" records it, and Today shows a strip of what is unseen.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { screenAnswers } from "../../panekit/screenstub";
import { WordsProvider } from "../../words";
import { MarksPane } from "./index";
import { ChangedStrip } from "./Strip";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mark = (isin: string, kind: string, run: string, over: Record<string, unknown> = {}) => ({
  isin,
  symbol: isin.slice(6, 9),
  name: `${isin.slice(6, 9)} Mills`,
  kind,
  from: null,
  to: null,
  run,
  ...over,
});
const marksScreen = (items: unknown[]) => ({
  key: "marks",
  as_of: "2026-12-05",
  built_at: "2026-12-05T20:00:00+05:30",
  hash: "m".repeat(64),
  body: { version: 1, sections: { changes: { as_of: "2026-12-05", items } } },
});
const owner = (marks_seen: Record<string, string> = {}) => ({
  watch: [],
  held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 10 }],
  held_as_of: null,
  not_now: [],
  back_from_snooze: [],
  marks_seen,
  money_left: null,
});

const ITEMS = [
  mark("INE000AAA000", "verdict", "r2", { from: "Hold", to: "Buy" }),
  mark("INE000AAA000", "chance", "r2", { from: "50", to: "62" }),
  mark("INE000BBB000", "result", "r2", { to: "Q2 results" }),
  mark("INE000CCC000", "news", "r1", { to: "Big order" }),
];

function open(
  lang: "en" | "bn",
  Component: React.ComponentType,
  seen: Record<string, string> = {},
  items: unknown[] = ITEMS,
) {
  const posts: unknown[] = [];
  const answer = screenAnswers({ marks: marksScreen(items) }, owner(seen));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({});
      }
      return answer(url);
    }),
  );
  const words = discoverWords(
    import.meta.glob("../../words/*.json", { eager: true }) as never,
    lang,
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WordsProvider value={words}>
        <Component />
      </WordsProvider>
    </QueryClientProvider>,
  );
  return posts;
}

describe("What changed page", () => {
  it("lists each changed stock with a plain sentence per change", async () => {
    open("en", MarksPane);
    await screen.findByText("AAA Mills");
    expect(screen.getByText("The call moved from Hold to Buy.")).toBeTruthy(); // AAA is held, so its Hold reads Hold
    expect(screen.getByText("The chance moved from 50% to 62%.")).toBeTruthy();
    expect(screen.getByText("New results filed: Q2 results.")).toBeTruthy();
    expect(screen.getByText("In the news: Big order.")).toBeTruthy();
  });

  it("puts what the person has not opened first, and what they have opened under Earlier", async () => {
    open("en", MarksPane, { INE000AAA000: "r2" });
    await screen.findByText("BBB Mills");
    const names = screen.getAllByTestId("mark-stock").map((e) => e.getAttribute("data-isin"));
    expect(names).toEqual(["INE000BBB000", "INE000CCC000", "INE000AAA000"]);
    expect(screen.getAllByTestId("mark-unseen")).toHaveLength(2);
  });

  it("mark all seen records the newest run and nothing else", async () => {
    const posts = open("en", MarksPane);
    fireEvent.click(await screen.findByRole("button", { name: "Mark all seen" }));
    await waitFor(() => expect(posts).toEqual([{ all: true, run: "r2" }]));
  });

  it("opening a stock records its newest run for that stock", async () => {
    const posts = open("en", MarksPane);
    fireEvent.click(await screen.findByRole("link", { name: /BBB Mills/ }));
    await waitFor(() => expect(posts).toEqual([{ isin: "INE000BBB000", run: "r2" }]));
  });

  it("says plainly when nothing has changed", async () => {
    open("en", MarksPane, {}, []);
    expect(await screen.findByText("Nothing has changed since the last run.")).toBeTruthy();
  });

  it("speaks Bengali with no English sentence or key left over", async () => {
    open("bn", MarksPane);
    await screen.findByText("AAA Mills");
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/marks\.|The call moved|Mark all seen|In the news|New results/);
  });
});

describe("Today's change strip", () => {
  it("shows how many stocks changed since the person last looked, with the names", async () => {
    open("en", ChangedStrip);
    expect((await screen.findByTestId("changed-strip")).textContent).toContain("3 stocks changed");
    expect(screen.getByText("AAA Mills")).toBeTruthy();
  });

  it("shows nothing once everything is seen", async () => {
    open("en", ChangedStrip, { "*": "r2" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("changed-strip")).toBeNull();
  });

  it("shows nothing, and no error, when no marks screen has been published", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => screenAnswers({}, owner())(url)),
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <WordsProvider value={{}}>
          <ChangedStrip />
        </WordsProvider>
      </QueryClientProvider>,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(document.body.textContent).toBe("");
  });
});
