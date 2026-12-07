// Past news (#458): the days that hold news, newest first, and one day's stories in the same three sections as the latest news.
// Both come from overlays (the day list, then the picked day). Absent while no day is kept; in English and Bengali.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { ArchiveSection } from "./Archive";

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
  published_at: "2026-12-03T13:00:00+05:30",
  thumbnail: "",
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
const held = {
  symbol: "AAA",
  isin: "INE000AAA000",
  name: "AAA Works Limited",
  sector: "Autos",
  direction: "good",
  size: "small",
  why_en: "Orders rise.",
  why_bn: "অর্ডার বাড়ছে।",
};
const day = (d: string, stories: unknown[]) => ({
  as_of: d,
  ranked_at: `${d}T23:59:59+05:30`,
  stories,
  sectors: {},
});
const owner = {
  watch: [],
  held: [{ symbol: "AAA", isin: "INE000AAA000", quantity: 10 }],
  held_as_of: "2026-12-03",
  not_now: [],
  back_from_snooze: [],
  marks_seen: {},
  money_left: null,
};

function show(overlays: Record<string, unknown>, lang: "en" | "bn" = "en") {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = String(url);
      asked.push(path);
      const name = /^\/api\/pointer\/overlay\/(.+)$/.exec(path)?.[1];
      if (name !== undefined && name in overlays) return Response.json(overlays[name]);
      if (path === "/api/owner-data") return Response.json(owner);
      if (path.includes("/api/flags")) return Response.json({ flags: {} });
      return Response.json({ error: "not found" }, { status: 404 });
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
        <ArchiveSection />
      </WordsProvider>
    </QueryClientProvider>,
  );
  return asked;
}

const DAYS = {
  days: [
    { day: "2026-12-03", count: 2 },
    { day: "2026-12-02", count: 1 },
  ],
};

describe("Past news", () => {
  it("lists the days that hold news, newest first, with how many stories each has", async () => {
    show({ "news-days": DAYS });
    const buttons = await screen.findAllByTestId("archive-day");
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("3 Dec"),
      expect.stringContaining("2 Dec"),
    ]);
    expect(buttons[0]?.textContent).toContain("2 stories");
    expect(buttons[1]?.textContent).toContain("1 story");
  });

  it("reads nothing of a day until it is picked, then draws its stories in your stocks, Indian market and world", async () => {
    const asked = show({
      "news-days": DAYS,
      "news.2026-12-03": day("2026-12-03", [
        story("a", { stocks: [held] }),
        story("b"),
        story("c", { region: "world" }),
      ]),
    });
    const [first] = await screen.findAllByTestId("archive-day");
    expect(asked.some((p) => p.includes("news.2026-12-03"))).toBe(false);
    fireEvent.click(first as HTMLElement);
    await waitFor(() => expect(screen.getAllByTestId("news-tile")).toHaveLength(3));
    const titles = (id: string) =>
      [...screen.getByTestId(`news-${id}`).querySelectorAll("h4")].map((h) => h.textContent);
    expect(titles("yours")).toEqual(["Story a"]);
    expect(titles("india")).toEqual(["Story b"]);
    expect(titles("world")).toEqual(["Story c"]);
    expect(first?.getAttribute("aria-pressed")).toBe("true");
  });

  it("offers every earlier day in a list once there are more than the buttons hold", async () => {
    const many = Array.from({ length: 20 }, (_, n) => ({
      day: `2026-11-${String(30 - n).padStart(2, "0")}`,
      count: 1,
    }));
    show({ "news-days": { days: many }, "news.2026-11-05": day("2026-11-05", [story("z")]) });
    expect(await screen.findAllByTestId("archive-day")).toHaveLength(14);
    const pick = screen.getByTestId("archive-pick") as HTMLSelectElement;
    expect(pick.options.length).toBe(1 + 6);
    fireEvent.change(pick, { target: { value: "2026-11-11" } });
    await waitFor(() => expect(pick.value).toBe("2026-11-11"));
  });

  it("says so when a picked day has no bundle", async () => {
    show({ "news-days": DAYS });
    const [first] = await screen.findAllByTestId("archive-day");
    fireEvent.click(first as HTMLElement);
    expect(await screen.findByTestId("archive-empty")).toBeTruthy();
  });

  it("is absent while no day is kept", async () => {
    show({});
    await waitFor(() => expect(screen.queryByTestId("archive-loading")).toBeNull());
    expect(screen.queryByTestId("news-archive")).toBeNull();
  });

  it("speaks Bengali", async () => {
    show({ "news-days": DAYS }, "bn");
    const [first] = await screen.findAllByTestId("archive-day");
    expect(first?.textContent).toMatch(/[ঀ-৿]/);
  });
});
