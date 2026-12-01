import { IndicesResponse } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { makeApp } from "../testkit";

/** An app whose market dataset holds this run (the night's one part `all`), or none. */
async function withMarket(rows?: unknown[]) {
  const { app, db } = await makeApp({ now: () => new Date("2026-11-26T12:00:00Z") });
  await app.request("/api/ping"); // the first request applies the migrations
  if (rows) {
    await db
      .prepare(
        "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values ('market','r1',null,'2026-11-26','2026-11-26T18:00:00+05:30',?,null,'{}')",
      )
      .bind(rows.length)
      .run();
    await db
      .prepare("insert into parts (dataset, run_id, part, body) values ('market','r1','all',?)")
      .bind(JSON.stringify({ rows }))
      .run();
  }
  return app;
}

const indices = async (app: Awaited<ReturnType<typeof withMarket>>) =>
  IndicesResponse.parse(await (await app.request("/api/market/indices")).json());

describe("GET /api/market/indices", () => {
  it("is empty while no market run is published", async () => {
    expect(await indices(await withMarket())).toEqual({ as_of: null, indices: [] });
  });

  it("answers the Nifty from the newest market row, with no day change while the row has no previous close", async () => {
    const app = await withMarket([
      { day: "2026-11-25", nifty_close: 100 },
      { day: "2026-11-26", nifty_close: 123.45 },
    ]);
    expect(await indices(app)).toEqual({
      as_of: "2026-11-26T15:30:00+05:30",
      indices: [{ id: "nifty50", name: "Nifty 50", close: 123.45, change_pct: null }],
    });
  });

  it.each([
    [100, 123.456, 23.46],
    [200, 199.2, -0.4],
    [24751.2, 24850.35, 0.4],
    [100, 100, 0],
    [undefined, 100, null],
    [null, 100, null],
    [0, 100, null],
    [-50, 100, null],
    ["abc", 100, null],
    ["100", 100, null],
  ])("day change for prev close %j and close %j is %j", async (prev, close, want) => {
    const app = await withMarket([
      { day: "2026-11-26", nifty_close: close, nifty_prev_close: prev },
    ]);
    const got = await indices(app);
    expect(got.indices[0]?.close).toBe(close);
    expect(got.indices[0]?.change_pct).toBe(want);
  });

  it("a published row with no close still names the Nifty, with no figure, so the pane says why", async () => {
    const app = await withMarket([{ day: "2026-11-26", nifty_close: null }]);
    expect(await indices(app)).toEqual({
      as_of: "2026-11-26T15:30:00+05:30",
      indices: [{ id: "nifty50", name: "Nifty 50", close: null, change_pct: null }],
    });
  });

  it("a row with no readable day has no date but is not hidden", async () => {
    const app = await withMarket([{ day: "soon", nifty_close: 100 }]);
    expect(await indices(app)).toEqual({
      as_of: null,
      indices: [{ id: "nifty50", name: "Nifty 50", close: 100, change_pct: null }],
    });
  });
});
