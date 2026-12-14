// Screen reading, through the screen stub: readers of one screen share one request and one refresh; a failed refresh keeps the last answer.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { isPersistedKey, routeKey, screenKey } from "./keys";
import { useRefresh, useRoute, useScreen } from "./screenReading";
import { screenAnswers } from "./screenstub";

afterEach(cleanup);

const watchlist = (asOf: string) => ({
  key: "watchlist",
  as_of: asOf,
  built_at: `${asOf}T20:00:00+05:30`,
  hash: "d".repeat(64),
  body: { version: 1, sections: { stocks: { as_of: asOf, stocks: [] } } },
});

function setup() {
  const screens: Record<string, unknown> = { watchlist: watchlist("2026-12-04") };
  const stub = screenAnswers(screens);
  const asked: string[] = [];
  let down = false;
  const fetcher = async (url: string) => {
    asked.push(url);
    return down ? Response.json({ error: "down" }, { status: 500 }) : stub(url);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Reader = ({ id }: { id: string }) => {
    const { data, state } = useScreen("watchlist", { fetcher });
    return (
      <p data-testid={id}>
        {state}:{data?.as_of ?? "-"}
      </p>
    );
  };
  let refresh: ReturnType<typeof useRefresh> = async () => {};
  const Refresher = () => {
    refresh = useRefresh();
    return null;
  };
  render(
    <QueryClientProvider client={client}>
      <Reader id="head" />
      <Reader id="chart" />
      <Refresher />
    </QueryClientProvider>,
  );
  return {
    screens,
    asked,
    client,
    down: (v: boolean) => {
      down = v;
    },
    refresh: () => act(() => refresh({ screen: "watchlist" })),
  };
}

describe("screen reading", () => {
  it("two readers of one screen make one request", async () => {
    const { asked } = setup();
    await waitFor(() => expect(screen.getByTestId("head").textContent).toBe("ready:2026-12-04"));
    expect(screen.getByTestId("chart").textContent).toBe("ready:2026-12-04");
    expect(asked).toEqual(["/api/my/screen/watchlist"]);
  });

  it("one refresh updates both readers", async () => {
    const t = setup();
    await waitFor(() => expect(screen.getByTestId("head").textContent).toBe("ready:2026-12-04"));
    t.screens.watchlist = watchlist("2026-12-05");
    await t.refresh();
    await waitFor(() => expect(screen.getByTestId("head").textContent).toBe("ready:2026-12-05"));
    expect(screen.getByTestId("chart").textContent).toBe("ready:2026-12-05");
    expect(t.asked).toHaveLength(2);
  });

  it("a failed refresh keeps the last answer and shows stale", async () => {
    const t = setup();
    await waitFor(() => expect(screen.getByTestId("head").textContent).toBe("ready:2026-12-04"));
    t.down(true);
    await t.refresh();
    await waitFor(() => expect(screen.getByTestId("head").textContent).toBe("stale:2026-12-04"));
    expect(screen.getByTestId("chart").textContent).toBe("stale:2026-12-04");
  });

  it("a read that never succeeded is failed, and a route reads under its own key", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetcher = async () => Response.json({ error: "none" }, { status: 404 });
    const R = () => {
      const { data, state } = useRoute<unknown>("/api/x", undefined, { fetcher });
      return <p data-testid="r">{`${state}:${String(data)}`}</p>;
    };
    render(
      <QueryClientProvider client={client}>
        <R />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("r").textContent).toBe("failed:undefined"));
    expect(client.getQueryState(routeKey("/api/x"))?.status).toBe("error");
  });
});

describe("cache keys", () => {
  it("saves screen and route reads for the next open and nothing else", () => {
    expect(isPersistedKey(screenKey("today"))).toBe(true);
    expect(isPersistedKey(routeKey("/api/x"))).toBe(true);
    expect(isPersistedKey(["owner-data"])).toBe(false);
    expect(isPersistedKey(["overlay", "prices"])).toBe(false);
  });

  it("no screen, route, owner-data, overlay or flags key is written outside the module", () => {
    const files = import.meta.glob(["../**/*.ts", "../**/*.tsx", "!../**/*.test.*"], {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const writers = Object.entries(files)
      .filter(([, src]) => /queryKey: \[\s*"(pane|screen|overlay|owner-data|flags)"/.test(src))
      .map(([f]) => f);
    expect(writers).toEqual([]);
    expect(Object.keys(files).length).toBeGreaterThan(50);
  });
});
