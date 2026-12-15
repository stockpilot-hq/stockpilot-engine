// Admin sections render; Try again requeues a failed Job. Problems lists stored errors.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import registry from "../../../../config/jobs.json";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import pane from "./index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const job = (name: string, over: Record<string, unknown> = {}) => ({
  job: name,
  group: "morning",
  status: "none",
  rows: null,
  at: null,
  detail: null,
  requested_at: null,
  ...over,
});
const overview = {
  at: "2026-11-28T09:00:00+05:30",
  needs_you: [{ id: "n1", text: "Kite login", kind: "dependency" }],
  jobs: [
    job("forecast", {
      status: "red",
      rows: 0,
      at: "2026-11-28T08:20:00+05:30",
      detail: "no prices",
    }),
    job("prices_nse", { status: "ok", rows: 1200, at: "2026-11-28T08:10:00+05:30" }),
    job("master"),
  ],
  problems: [
    { id: "e1", at: "2026-11-28T08:00:00+05:30", message: "it broke", pane: "sync", url: null },
  ],
  usage: [{ screen: "sync", button: "press", n: 3 }],
  keys: [{ name: "SOME_KEY", expires_on: "2027-01-10", days_left: 42 }],
};

async function mount(fetchMock: ReturnType<typeof vi.fn>, lang: "en" | "bn" = "en") {
  vi.stubGlobal("fetch", fetchMock);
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

it("details list problems and usage", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/admin/state") return Response.json({ flags: {}, layout: null });
    return Response.json({ ok: true });
  });
  await mount(fetchMock);
  await screen.findByText("Kite login");
  fireEvent.click(screen.getByRole("tab", { name: "Details" }));
  fireEvent.click(await screen.findByRole("button", { name: /Page errors/ }));
  expect((await screen.findByTestId("admin-problems")).textContent).toContain("it broke");
});

it("links the morning email's owner and reader copies in both languages for preview", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    url === "/api/admin" ? Response.json(overview) : Response.json({ ok: true }),
  );
  await mount(fetchMock);
  const box = await screen.findByTestId("admin-email");
  const hrefs = [...box.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(hrefs).toEqual([
    "/api/email/preview/owner?lang=en",
    "/api/email/preview/owner?lang=bn",
    "/api/email/preview/reader?lang=en",
    "/api/email/preview/reader?lang=bn",
  ]);
});

it("shows exactly the registry's Jobs with their last summary", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    url === "/api/admin" ? Response.json(overview) : Response.json({ ok: true }),
  );
  await mount(fetchMock);
  await screen.findByText("Kite login");
  const cards = await screen.findAllByTestId("admin-job");
  expect(cards).toHaveLength(3);
  const rank = cards[0] as HTMLElement;
  expect(rank.className).toContain("s-red");
  expect(cards[2]?.className).toContain("s-ok");
  expect(rank.textContent).toContain("no prices");
  expect(rank.textContent).not.toContain("0 rows");
  // What needs a look comes first: red, then a Job with no result yet, then the ones that are fine.
  expect((cards[1] as HTMLElement).textContent).toContain("Not run yet");
  expect((cards[2] as HTMLElement).textContent).toContain("1,200 rows");
  expect(screen.getByTestId("admin-keys").textContent).toContain("42 days left");
});

it("Try again dispatches the Job and the card shows it as requested", async () => {
  let asked = false;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/admin/jobs/forecast/retry") {
      asked = true;
      return Response.json({ ok: true });
    }
    if (url === "/api/admin")
      return Response.json({
        ...overview,
        jobs: overview.jobs.map((j) =>
          j.job === "forecast" && asked ? { ...j, requested_at: "2026-11-28T09:01:00+05:30" } : j,
        ),
      });
    return Response.json({ ok: true, init });
  });
  await mount(fetchMock);
  const [rank] = await screen.findAllByTestId("admin-job");
  fireEvent.click(within(rank as HTMLElement).getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/jobs/forecast/retry",
      expect.objectContaining({ method: "POST" }),
    ),
  );
  await waitFor(() =>
    expect((screen.getAllByTestId("admin-job")[0] as HTMLElement).textContent).toContain(
      "Requested",
    ),
  );
});

it("the Limits card shows KV and D1 use, the time to reset and today's model calls", async () => {
  const meter = (used: number, limit: number) => ({ used, limit });
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/admin/limits")
      return Response.json({
        available: true,
        kv_reads: meter(800, 100_000),
        kv_writes: meter(120, 1_000),
        kv_writes_by_kind: [
          { kind: "shard", used: 90 },
          { kind: "calls", used: 25 },
          { kind: "pointer", used: 5 },
        ],
        d1_rows_read: meter(1_500, 5_000_000),
        d1_rows_written: meter(30, 100_000),
        resets_in_minutes: 135,
        model_calls: 65,
      });
    return Response.json({ ok: true });
  });
  await mount(fetchMock);
  const card = await screen.findByTestId("admin-limits");
  await waitFor(() => expect(card.textContent).toContain("120 of 1,000"));
  expect(card.textContent).toContain("KV reads800 of 1,00,000");
  expect(card.textContent).toContain("D1 rows read1,500 of 50,00,000");
  const kinds = screen.getAllByTestId("admin-kv-kind").map((e) => e.textContent);
  expect(kinds).toEqual(["Stock shards90 (9%)", "Recomputed calls25 (3%)", "Run pointer5 (1%)"]);
  expect(card.textContent).toContain("2 h 15 min");
  expect(card.textContent).toContain("Model calls today65");
});

it("the Limits card says so when analytics cannot be read", async () => {
  const meter = (used: number, limit: number) => ({ used, limit });
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/admin/limits")
      return Response.json({
        available: false,
        kv_reads: null,
        kv_writes: meter(7, 1_000),
        kv_writes_by_kind: [],
        d1_rows_read: null,
        d1_rows_written: null,
        resets_in_minutes: 30,
        model_calls: 0,
      });
    return Response.json({ ok: true });
  });
  await mount(fetchMock);
  const card = await screen.findByTestId("admin-limits");
  await waitFor(() => expect(card.textContent).toContain("Cloudflare usage is not available"));
});

const adminServer = (jobs: unknown[]) =>
  vi.fn(async (url: string) =>
    url === "/api/admin" ? Response.json({ ...overview, jobs }) : Response.json({ ok: true }),
  );

it("Admin shows Jobs and Limits, with no feedback chips or board and no feedback read", async () => {
  const fetchMock = adminServer([job("forecast")]);
  await mount(fetchMock);
  await screen.findByTestId("admin-job");
  expect(screen.queryByText("Asks being worked on")).toBeNull();
  expect(screen.queryByTestId("admin-board")).toBeNull();
  expect(screen.queryByRole("tab", { name: /Archived/ })).toBeNull();
  const urls = fetchMock.mock.calls.map((c) => String(c[0]));
  expect(urls.filter((u) => u.startsWith("/api/feedback") || u === "/api/admin/tickets")).toEqual(
    [],
  );
});

it("lists a newer failure above an older one", async () => {
  const red = (name: string, at: string) =>
    job(name, { status: "red", rows: null, at, detail: "x" });
  await mount(
    adminServer([
      red("forecast", "2026-11-26T08:20:00+05:30"),
      red("master", "2026-11-28T08:20:00+05:30"),
      job("prices_nse", { status: "ok", rows: 1, at: "2026-11-29T08:10:00+05:30" }),
    ]),
  );
  const cards = await screen.findAllByTestId("admin-job");
  expect(cards[0]?.textContent).toContain("28 Nov");
  expect(cards[1]?.textContent).toContain("26 Nov");
});

const source = (name: string, over: Record<string, unknown> = {}) => ({
  source: name,
  label: name,
  colour: "green",
  text: "Answering as expected.",
  last_good: "2026-11-28T08:10:00+05:30",
  today: { asked: 100, answered: 97, share: 0.97 },
  refusals: [],
  changed: null,
  issue: null,
  ...over,
});
const sourcesServer = (sources: unknown[]) =>
  vi.fn(async (url: string) =>
    url === "/api/admin" ? Response.json({ ...overview, sources }) : Response.json({ ok: true }),
  );

it.each(["en", "bn"] as const)(
  "the Sources section shows a green, an amber and a red source; the red one links to its issue (%s)",
  async (lang) => {
    await mount(
      sourcesServer([
        source("nse_archives"),
        source("bse", { colour: "amber", today: { asked: 10, answered: 4, share: 0.4 } }),
        source("yahoo", {
          colour: "red",
          last_good: null,
          changed: { at: "2026-11-28T08:00:00+05:30", what: "column Symbol is gone" },
          issue: 777,
        }),
        source("amfi", {
          colour: "unknown",
          last_good: null,
          today: { asked: 0, answered: 0, share: null },
        }),
      ]),
      lang,
    );
    const rows = await screen.findAllByTestId("admin-source");
    // Trouble first: red, amber, not heard yet, then green.
    expect(rows.map((r) => r.getAttribute("data-colour"))).toEqual([
      "red",
      "amber",
      "unknown",
      "green",
    ]);
    const [red, amber, , green] = rows as HTMLElement[];
    if (lang === "en") {
      expect(green?.textContent).toContain("NSE daily files");
      expect(green?.textContent).toContain("97 of 100 (97%)");
      expect(green?.textContent).toContain("28 Nov");
      expect(red?.textContent).toContain("column Symbol is gone");
    }
    expect(within(green as HTMLElement).queryByRole("link")).toBeNull();
    expect(within(amber as HTMLElement).queryByRole("link")).toBeNull();
    const link = within(red as HTMLElement).getByRole("link");
    expect(link.getAttribute("href")).toBe(
      "https://github.com/stockpilot-hq/stockpilot-engine/issues/777",
    );
    expect(screen.getByTestId("admin-sources").textContent).not.toMatch(KEY);
  },
);

it("a red source without an issue shows no link", async () => {
  await mount(sourcesServer([source("bse", { colour: "red" })]));
  const row = await screen.findByTestId("admin-source");
  expect(within(row).queryByRole("link")).toBeNull();
});

// A key the word table lacks shows as itself (`console.job.quotes`); no Job of the registry may reach the screen that way.
const KEY = /\b[a-z][a-z0-9_]*\.[a-z0-9_]+(\.[a-z0-9_]+)*\b/;
const everyState = (name: string) => [
  job(name),
  job(name, { status: "ok", rows: 12, at: "2026-11-28T08:10:00+05:30" }),
  job(name, { status: "ok", rows: 0, at: "2026-11-28T08:10:00+05:30" }),
  job(name, { status: "red", rows: 0, at: "2026-11-28T08:20:00+05:30", detail: "boom" }),
  job(name, { status: "skipped", at: "2026-11-28T08:20:00+05:30" }),
  job(name, { requested_at: "2026-11-28T09:01:00+05:30" }),
];

it.each(["en", "bn"] as const)(
  "no untranslated key reaches the screen for any Job in config/jobs.json (%s)",
  async (lang) => {
    const names = Object.keys(registry);
    const group = (n: string) => (registry as Record<string, { group: string }>)[n]?.group;
    // One screen per state, so every Job shows as never run, ok, unchanged, failed, skipped and requested.
    const jobs = names.map((n) => ({ ...job(n), group: group(n) }));
    for (let s = 0; s < everyState("x").length; s++) {
      cleanup();
      const staged = jobs.map((j) => ({ ...everyState(j.job)[s], group: j.group }));
      await mount(adminServer(staged), lang);
      const cards = await screen.findAllByTestId("admin-job");
      expect(cards).toHaveLength(names.length);
      for (const c of cards) {
        const text = (c.textContent ?? "").replace(/boom/g, "");
        expect(text, text).not.toMatch(KEY);
      }
    }
  },
);

it("a Job card names the Job in plain words, not its key", async () => {
  await mount(adminServer([job("quotes", { group: "quotes" })]));
  const card = await screen.findByTestId("admin-job");
  expect(within(card).getByRole("heading", { level: 3 }).textContent).not.toMatch(/quotes/);
});

it("an unchanged run says no change, a run with rows says how many", async () => {
  await mount(
    adminServer([
      job("indices", { status: "ok", rows: 0, at: "2026-11-28T08:10:00+05:30" }),
      job("forecast", { status: "ok", rows: 1, at: "2026-11-28T08:10:00+05:30" }),
    ]),
  );
  const [a, b] = await screen.findAllByTestId("admin-job");
  const text = [a, b].map((c) => c?.textContent ?? "").join("|");
  expect(text).toContain("No change");
  expect(text).not.toContain("0 rows");
  expect(text).toContain("1 row");
  expect(text).not.toContain("1 rows");
});

it("a failure is one plain sentence and the raw error sits behind a details fold", async () => {
  await mount(
    adminServer([
      job("forecast", {
        status: "red",
        at: "2026-11-28T08:20:00+05:30",
        detail: "KeyError: 'close'",
      }),
    ]),
  );
  const card = await screen.findByTestId("admin-job");
  const fold = card.querySelector("details") as HTMLDetailsElement;
  expect(fold).not.toBeNull();
  expect(fold.open).toBe(false);
  expect(fold.querySelector("summary")?.textContent).toBe("Details");
  expect(fold.textContent).toContain("KeyError: 'close'");
  const plain = card.querySelector("[data-testid=job-failure]");
  expect(plain?.textContent).toBe("The last run did not finish.");
});

it("a Job that never ran says what starts it and when", async () => {
  await mount(
    adminServer([
      job("fundamentals", { group: "weekly" }),
      job("forecast", { group: "morning" }),
      job("documents", { group: "on_demand" }),
      job("quotes", { group: "quotes" }),
      job("results", { group: "results" }),
    ]),
  );
  const cards = await screen.findAllByTestId("admin-job");
  const starts = cards.map((c) => c.querySelector("[data-testid=job-starts]")?.textContent);
  expect(starts).toEqual([
    "Starts by itself on Saturday at 06:00.",
    "Starts by itself every day at 07:40.",
    "Starts when someone presses its button.",
    "Starts by itself every 15 minutes on weekdays from 09:35 to 15:20.",
    "Starts by itself every day at 17:00 in a results season, and on Saturday otherwise.",
  ]);
});

it.each(["en", "bn"] as const)("the Screens card shows no untranslated key (%s)", async (lang) => {
  const fetchMock = vi.fn(async (url: string) =>
    url === "/api/admin" ? Response.json(overview) : Response.json({ flags: {}, layout: null }),
  );
  await mount(fetchMock, lang);
  await screen.findAllByTestId("admin-job");
  const card = (await screen.findByText(lang === "en" ? "Screens" : "স্ক্রিন")).closest("section");
  await waitFor(() => expect(card?.querySelectorAll("li").length).toBeGreaterThan(5));
  expect(card?.textContent).not.toMatch(KEY);
});
