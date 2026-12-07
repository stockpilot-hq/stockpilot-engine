// C-099-1 (unit side): Admin sections render; Try again requeues a failed Job. C-106-2: Problems lists stored errors.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
    job("rank", { status: "red", rows: 0, at: "2026-11-28T08:20:00+05:30", detail: "no prices" }),
    job("prices_nse", { status: "ok", rows: 1200, at: "2026-11-28T08:10:00+05:30" }),
    job("master"),
  ],
  problems: [
    { id: "e1", at: "2026-11-28T08:00:00+05:30", message: "it broke", pane: "sync", url: null },
  ],
  usage: [{ screen: "sync", button: "press", n: 3 }],
  keys: [{ name: "SOME_KEY", expires_on: "2027-01-10", days_left: 42 }],
};

async function mount(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  const words = discoverWords(
    import.meta.glob("../../words/*.en.json", { eager: true }) as never,
    "en",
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
    "/api/email/preview/father?lang=en",
    "/api/email/preview/father?lang=bn",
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
  expect(rank.textContent).toContain("0 rows");
  // What needs a look comes first: red, then a Job with no result yet, then the ones that are fine.
  expect((cards[1] as HTMLElement).textContent).toContain("Not run yet");
  expect((cards[2] as HTMLElement).textContent).toContain("1,200 rows");
  expect(screen.getByTestId("admin-keys").textContent).toContain("42 days left");
});

it("Try again dispatches the Job and the card shows it as requested", async () => {
  let asked = false;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/admin/jobs/rank/retry") {
      asked = true;
      return Response.json({ ok: true });
    }
    if (url === "/api/admin")
      return Response.json({
        ...overview,
        jobs: overview.jobs.map((j) =>
          j.job === "rank" && asked ? { ...j, requested_at: "2026-11-28T09:01:00+05:30" } : j,
        ),
      });
    return Response.json({ ok: true, init });
  });
  await mount(fetchMock);
  const [rank] = await screen.findAllByTestId("admin-job");
  fireEvent.click(within(rank as HTMLElement).getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/jobs/rank/retry",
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
  expect(card.textContent).toContain("2 h 15 min");
  expect(card.textContent).toContain("Model calls today65");
});

it("the Limits card says so when analytics cannot be read", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/admin/limits")
      return Response.json({
        available: false,
        kv_reads: null,
        kv_writes: null,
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

// Feedback tidy-up: All and Archived tabs, Archive and Restore, and an owner's Delete behind a confirm.
const fbAsk = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  text: `note ${id}`,
  understanding: null,
  status: "received",
  job: null,
  archived: false,
  created_at: "2026-12-05T09:15:00+05:30",
  ...over,
});

function feedbackServer(person: "owner" | "father") {
  const server = { asks: [fbAsk("a"), fbAsk("b", { archived: true })], calls: [] as string[] };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      server.calls.push(`${method} ${url}`);
      const id = url.split("/")[3];
      if (method === "DELETE") server.asks = server.asks.filter((a) => a.id !== id);
      else
        server.asks = server.asks.map((a) =>
          a.id === id ? { ...a, archived: url.endsWith("/archive") } : a,
        );
      return Response.json({ ok: true });
    }
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/feedback")
      return Response.json({ asks: server.asks, person, updated_at: null });
    return Response.json({ ok: true });
  });
  return { server, fetchMock };
}
const shown = () => screen.getAllByText(/^note /).map((n) => n.textContent);

it("Archive moves an ask to the Archived tab and Restore brings it back", async () => {
  const { fetchMock } = feedbackServer("owner");
  await mount(fetchMock);
  await screen.findByText("note a");
  expect(shown()).toEqual(["note a"]);
  fireEvent.click(screen.getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(screen.queryByText("note a")).toBeNull());
  fireEvent.click(screen.getByRole("tab", { name: /Archived/ }));
  await waitFor(() => expect(shown().sort()).toEqual(["note a", "note b"]));
  fireEvent.click(
    within(screen.getByText("note b").closest("li") as HTMLElement).getByRole("button", {
      name: "Restore",
    }),
  );
  await waitFor(() => expect(shown()).toEqual(["note a"]));
  fireEvent.click(screen.getByRole("tab", { name: /^All/ }));
  await waitFor(() => expect(shown()).toEqual(["note b"]));
});

it("Delete asks first: Cancel keeps the ask, confirming removes it", async () => {
  const { server, fetchMock } = feedbackServer("owner");
  await mount(fetchMock);
  await screen.findByText("note a");
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(server.calls).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
  await waitFor(() => expect(server.calls).toEqual(["DELETE /api/feedback/a"]));
  await waitFor(() => expect(screen.queryByText("note a")).toBeNull());
});

it("the father sees no Archive, Restore or Delete", async () => {
  const { fetchMock } = feedbackServer("father");
  await mount(fetchMock);
  await screen.findByText("note a");
  expect(screen.queryByRole("button", { name: /Archive|Delete/ })).toBeNull();
});
