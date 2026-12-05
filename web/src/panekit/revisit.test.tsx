// A stored screen never changes at its run address (ADR 0020), so a tab opened a second time asks only the run pointer
// (a 304 when nothing is new) and never the screen again. Coming back to the window asks nothing at all.
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { discoverWords } from "../areas";
import { makeClient } from "../cache/persist";
import { WordsProvider } from "../words";
import { Pane } from "./index";

const words = discoverWords(
  { "./words/panes.en.json": { default: (await import("../words/panes.en.json")).default } },
  "en",
);
const market = (key: string) => ({
  key: "market",
  as_of: "2026-12-04",
  built_at: "2026-12-04T20:00:00+05:30",
  hash: key.repeat(64).slice(0, 64),
  body: { version: 1, sections: {} },
});

function store(run: { current: string }) {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    if (url === "/api/pointer/run") return Response.json({ run: run.current });
    const at = url.split("/")[3] ?? "a";
    return Response.json(market(at.slice(0, 1)));
  };
  return { asked, fetcher };
}
const screens = (asked: string[]) => asked.filter((u) => u.startsWith("/api/screen/"));

const tab = (fetcher: (u: string) => Promise<Response>) => (
  <Pane<ReturnType<typeof market>>
    id="market"
    title="Market"
    screen="market"
    windowHours={24}
    fetcher={fetcher}
    updatedAt={(d) => d.built_at}
  >
    {(d) => <p>built {d.as_of}</p>}
  </Pane>
);
function open(client: ReturnType<typeof makeClient>, fetcher: (u: string) => Promise<Response>) {
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  return render(
    <QueryClientProvider client={client}>
      <WordsProvider value={words}>{tab(fetcher)}</WordsProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => cleanup());

it("a second open of a tab asks the pointer again and the screen not at all", async () => {
  const run = { current: "r1" };
  const { asked, fetcher } = store(run);
  const client = makeClient();
  open(client, fetcher).unmount();
  await waitFor(() => expect(screens(asked)).toHaveLength(1));

  open(client, fetcher);
  expect(await screen.findByText("built 2026-12-04")).toBeTruthy();
  await waitFor(() => expect(asked.filter((u) => u === "/api/pointer/run")).toHaveLength(2));
  expect(screens(asked)).toEqual(["/api/screen/r1/market"]);
});

it("a new run on the pointer fetches the new run's screen once", async () => {
  const run = { current: "r1" };
  const { asked, fetcher } = store(run);
  const client = makeClient();
  open(client, fetcher).unmount();
  await waitFor(() => expect(screens(asked)).toHaveLength(1));

  run.current = "r2";
  open(client, fetcher);
  await waitFor(() =>
    expect(screens(asked)).toEqual(["/api/screen/r1/market", "/api/screen/r2/market"]),
  );
});

it("coming back to the window asks nothing", async () => {
  const run = { current: "r1" };
  const { asked, fetcher } = store(run);
  open(makeClient(), fetcher);
  expect(await screen.findByText("built 2026-12-04")).toBeTruthy();
  const before = asked.length;
  window.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  await new Promise((r) => setTimeout(r, 50));
  expect(asked).toHaveLength(before);
});
