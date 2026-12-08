// Feedback: one box; a sent note shows Received at once and the page shows each status the review route moves it to, EN and BN.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { FeedbackPane } from "./index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ask = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  text: `note ${id}`,
  understanding: null,
  status,
  job: null,
  archived: false,
  created_at: "2026-12-05T09:15:00+05:30",
  ...over,
});

function open(lang: "en" | "bn", server: { asks: ReturnType<typeof ask>[] }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const sent = ask("new", "received", { text: JSON.parse(String(init.body)).text });
        server.asks.unshift(sent);
        return Response.json(sent);
      }
      return Response.json({ asks: server.asks, person: "father", updated_at: null });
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
        <FeedbackPane />
      </WordsProvider>
    </QueryClientProvider>,
  );
}

const STATUSES = {
  received: "Received",
  reviewed: "Reviewed",
  planned: "Planned",
  being_built: "Being built",
  done: "Done",
  not_planned: "Not planned",
};

describe("Feedback page", () => {
  it("a sent note shows as Received at once", async () => {
    open("en", { asks: [] });
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Bigger numbers" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByTestId("received")).textContent).toBe("Received");
    await waitFor(() => expect(screen.getByText("Bigger numbers")).toBeTruthy());
    expect(screen.getByTestId("status").textContent).toBe("Received");
  });

  it("shows each of the six statuses a note can reach", async () => {
    open("en", { asks: Object.keys(STATUSES).map((s) => ask(s, s)) });
    await waitFor(() => expect(screen.getAllByTestId("status")).toHaveLength(6));
    expect(screen.getAllByTestId("status").map((e) => e.textContent)).toEqual(
      Object.values(STATUSES),
    );
  });

  it("leaves out the asks the owner archived", async () => {
    open("en", { asks: [ask("a", "received"), ask("b", "received", { archived: true })] });
    await screen.findByText("note a");
    expect(screen.queryByText("note b")).toBeNull();
  });

  it("shows the ticket number once the note has one, and our understanding", async () => {
    open("en", { asks: [ask("a", "planned", { job: 512, understanding: "Larger text" })] });
    expect((await screen.findByTestId("job")).textContent).toContain("#512");
    expect(screen.getByText("Larger text")).toBeTruthy();
  });

  it("speaks Bengali with no English or key left over", async () => {
    open("bn", { asks: ["received", "being_built", "not_planned"].map((s) => ask(s, s)) });
    await waitFor(() => expect(screen.getAllByTestId("status")).toHaveLength(3));
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/feedback\.|Received|Being built|Not planned/);
  });
});
