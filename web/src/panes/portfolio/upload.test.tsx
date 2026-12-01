// The "Add a statement" section: a file is sent in pieces, polled until the Job has read it, and every state has words in EN and BN.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { discoverWords } from "../../areas";
import { WordsProvider } from "../../words";
import { Upload } from "./Upload";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mods = import.meta.glob("../../words/*.json", { eager: true }) as never;
const view = (lang: "en" | "bn" = "en") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WordsProvider value={discoverWords(mods, lang)}>
        <Upload pollMs={1} />
      </WordsProvider>
    </QueryClientProvider>,
  );
const pick = (...files: File[]) =>
  fireEvent.change(screen.getByTestId("upload-input"), { target: { files } });
const csv = (name = "tradebook.csv", size = 30) =>
  new File(["a".repeat(size)], name, { type: "text/csv" });
type Call = { method: string; url: string; body: unknown };
function server(answers: unknown[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        method: init?.method ?? "GET",
        url,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return Response.json(answers.length > 1 ? answers.shift() : answers[0]);
    }),
  );
  return calls;
}
const status = (state: string, over: Record<string, unknown> = {}) => ({
  id: "up-0123456789",
  state,
  message: null,
  counts: null,
  ...over,
});

it("sends the file, shows reading, then what was read and how many were already there", async () => {
  const calls = server([
    status("reading"),
    status("reading"),
    status("done", { counts: { kind: "tradebook", found: 42, already: 3, stored: true } }),
  ]);
  view();
  pick(csv());
  await waitFor(() => expect(calls.length).toBeGreaterThan(0));
  expect(calls[0]).toMatchObject({ method: "POST", url: "/api/documents" });
  expect(calls[0]?.body).toMatchObject({ name: "tradebook.csv", seq: 0, total: 1 });
  await waitFor(() => screen.getByText("Read 42 trades, 3 already there"));
  expect(screen.getByText(/· Zerodha tradebook/)).toBeTruthy();
  expect(calls.some((c) => c.method === "GET" && c.url.startsWith("/api/documents/"))).toBe(true);
});

it("cuts a big file into pieces of at most 500 KB and sends them in order", async () => {
  const calls = server([
    status("waiting"),
    status("waiting"),
    status("reading"),
    status("failed", { message: "unknown" }),
  ]);
  view();
  pick(csv("big.csv", 1_100_000));
  await waitFor(() => screen.getByText(/could not tell what this file is/));
  const posts = calls
    .filter((c) => c.method === "POST")
    .map((c) => c.body as { seq: number; total: number; data: string });
  expect(posts.map((p) => [p.seq, p.total])).toEqual([
    [0, 3],
    [1, 3],
    [2, 3],
  ]);
  expect(Math.max(...posts.map((p) => atob(p.data).length))).toBeLessThanOrEqual(500 * 1024);
});

it("says a file type or size it will not take without sending anything", () => {
  const calls = server([status("reading")]);
  view();
  pick(new File(["x"], "notes.txt"));
  expect(screen.getByText("Only PDF, Excel and CSV files can be added.")).toBeTruthy();
  pick(csv("huge.csv", 10 * 1024 * 1024 + 1));
  expect(screen.getByText("This file is over 10 MB.")).toBeTruthy();
  expect(calls).toHaveLength(0);
});

it("says a recognised kind with no table keeps nothing", async () => {
  server([
    status("reading"),
    status("done", { counts: { kind: "cas", found: 0, already: 0, stored: false } }),
  ]);
  view();
  pick(csv());
  await waitFor(() =>
    screen.getByText("Recognised. Nothing from this kind of statement is kept yet."),
  );
});

it("shows the reason in Bengali too", async () => {
  server([status("reading"), status("failed", { message: "password" })]);
  view("bn");
  pick(csv());
  await waitFor(() => screen.getByText(/PDF-এর পাসওয়ার্ড মেলেনি/));
});

it("says so when the file could not be sent", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("no", { status: 502 })),
  );
  view();
  pick(csv());
  await waitFor(() => screen.getByText(/could not be sent/));
});
