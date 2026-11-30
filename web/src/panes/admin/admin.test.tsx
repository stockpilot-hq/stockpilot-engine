// C-099-1 (unit side): Admin sections render; Try again requeues a failed Job. C-106-2: Problems lists stored errors.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import pane from "./index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const overview = {
  at: "2026-11-28T09:00:00+05:30",
  needs_you: [{ id: "n1", text: "Kite login", kind: "dependency" }],
  freshness: [
    {
      dataset: "history",
      job: "history",
      schedule: "daily",
      updated_at: null,
      window_hours: 30,
      state: "never",
    },
  ],
  runs: [
    {
      key: "history:all:2026-11-28",
      kind: "history",
      day: "2026-11-28",
      status: "failed",
      attempts: 1,
      started_at: null,
      finished_at: null,
      error: "boom",
      expected_seconds: null,
      trail: [{ at: null, text: "step one" }],
    },
  ],
  problems: [
    { id: "e1", at: "2026-11-28T08:00:00+05:30", message: "it broke", pane: "sync", url: null },
  ],
  usage: [{ screen: "sync", button: "press", n: 3 }],
  keys: [{ name: "SOME_KEY", expires_on: "2027-01-10", days_left: 42 }],
  next_runs: [{ kind: "history", at: "2026-11-29T18:30:00+05:30", due: false }],
  backup: { backup: { at: "2026-11-29T02:10:00+05:30", ok: true }, drill: null },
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
    if (url === "/api/admin/state")
      return Response.json({ release_paused: false, paused_kinds: [], flags: {}, layout: null });
    return Response.json({ ok: true });
  });
  await mount(fetchMock);
  await screen.findByText("Kite login");
  fireEvent.click(screen.getByRole("tab", { name: "Details" }));
  fireEvent.click(await screen.findByRole("button", { name: /Page errors/ }));
  expect((await screen.findByTestId("admin-problems")).textContent).toContain("it broke");
});

it("renders the sections and Try again posts the failed Job's key", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/admin/state")
      return Response.json({ release_paused: false, paused_kinds: [], flags: {}, layout: null });
    return Response.json({ ok: true });
  });
  await mount(fetchMock);
  await screen.findByText("Kite login");
  expect(screen.getByTestId("admin-needs").textContent).toContain("Kite login");
  expect(screen.getByTestId("admin-keys").textContent).toContain("42 days left");
  expect(screen.getByTestId("admin-backup").textContent).toContain("Last backup 29/11 02:10");
  expect(screen.getByTestId("admin-next").textContent).toContain("29/11 18:30");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/retry",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ key: "history:all:2026-11-28" }),
      }),
    ),
  );
});

it.skip("shows the last pause changes with who, when and why beside the switch", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/admin") return Response.json(overview);
    if (url === "/api/admin/state")
      return Response.json({
        release_paused: true,
        paused_kinds: [],
        flags: {},
        layout: null,
        pause_log: [
          {
            paused: true,
            actor: "agent",
            at: "2026-11-30T11:30:00+05:30",
            reason: "smoke went red on the last deploy",
          },
        ],
      });
    return Response.json({ ok: true });
  });
  await mount(fetchMock);
  const log = await screen.findByTestId("pause-log");
  expect(log.textContent).toContain("agent");
  expect(log.textContent).toContain("2026-11-30 11:30");
  expect(log.textContent).toContain("smoke went red on the last deploy");
});
