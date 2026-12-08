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

type Server = { asks: ReturnType<typeof ask>[]; person?: "owner" | "father"; calls?: string[] };

function open(lang: "en" | "bn", server: Server) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const one = /^\/api\/feedback\/([^/]+)(\/(archive|restore))?$/.exec(path);
      if (one) {
        server.calls?.push(`${init?.method} ${path}`);
        const i = server.asks.findIndex((a) => a.id === one[1]);
        if (init?.method === "DELETE") {
          server.asks.splice(i, 1);
          return Response.json({ ok: true });
        }
        const a = server.asks[i] as ReturnType<typeof ask>;
        a.archived = one[3] === "archive";
        return Response.json(a);
      }
      if (init?.method === "POST") {
        const sent = ask("new", "received", { text: JSON.parse(String(init.body)).text });
        server.asks.unshift(sent);
        return Response.json(sent);
      }
      return Response.json({
        asks: server.asks,
        person: server.person ?? "father",
        updated_at: null,
      });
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

  it("the Archived tab shows the archived asks only", async () => {
    open("en", { asks: [ask("a", "received"), ask("b", "done", { archived: true })] });
    await screen.findByText("note a");
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    expect(await screen.findByText("note b")).toBeTruthy();
    expect(screen.queryByText("note a")).toBeNull();
  });

  it("the owner archives an ask, restores it, and deletes it only after saying yes", async () => {
    const server: Server = { asks: [ask("a", "done")], person: "owner", calls: [] };
    open("en", server);
    await screen.findByText("note a");
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.queryByText("note a")).toBeNull());
    expect(server.calls).toEqual(["POST /api/feedback/a/archive"]);

    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    await waitFor(() => expect(server.calls).toContain("POST /api/feedback/a/restore"));

    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(server.calls).not.toContain("DELETE /api/feedback/a");
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    await waitFor(() => expect(screen.queryByText("note a")).toBeNull());
    expect(server.calls).toContain("DELETE /api/feedback/a");
  });

  it("Cancel keeps the ask", async () => {
    const server: Server = { asks: [ask("a", "done")], person: "owner", calls: [] };
    open("en", server);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("note a")).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it("the father sees no Archive or Delete (they are the owner's)", async () => {
    open("en", { asks: [ask("a", "done")] });
    await screen.findByText("note a");
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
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
