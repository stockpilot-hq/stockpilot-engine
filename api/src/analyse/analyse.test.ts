import type { AnalyseCall } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp } from "../app";
import { keyedParts, publishPartsTo } from "../previewseed/parts";
import { KEY, makeApp } from "../testkit";
import { analyseRoutes } from "./routes";

const call = (over: Partial<AnalyseCall> = {}): AnalyseCall => ({
  symbol: "ABC",
  day: "2026-11-28",
  call: "buy",
  chance_pct: 62,
  source: "model",
  summary_en: "Cheap.",
  summary_bn: "সস্তা।",
  reasons: [{ text_en: "P/E 12.", text_bn: "P/E ১২।", evidence: ["fact:pe"] }],
  risks: [],
  model: "haiku",
  note: null,
  ...over,
});

describe("analyse routes", () => {
  it("stores one call per stock and day and reads the newest back", async () => {
    const t = await makeApp();
    expect((await t.signed("POST", "/api/analyse/call", call())).status).toBe(200);
    expect((await t.signed("POST", "/api/analyse/call", call({ chance_pct: 65 }))).status).toBe(
      200,
    );
    const r = (await (await t.app.request("/api/analyse/abc")).json()) as {
      call: { chance_pct: number; reasons: unknown[] };
    };
    expect(r.call.chance_pct).toBe(65);
    expect(r.call.reasons).toHaveLength(1);
  });

  it("refuses a model call without Bengali (C-039-1 at the door)", async () => {
    const t = await makeApp();
    const res = await t.signed("POST", "/api/analyse/call", call({ summary_bn: "Cheap." }));
    expect(res.status).toBe(422);
  });

  it("serves public inputs to a signed Job only", async () => {
    const t = await makeApp();
    expect((await t.app.request("/api/analyse/inputs/ABC")).status).toBe(401);
    const res = await t.signed("GET", "/api/analyse/inputs/ABC");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { call: unknown; history: unknown[]; news: unknown[] };
    expect(body.call).toBeNull();
    expect(body.history).toEqual([]);
  });

  it("the inputs are the stock's published parts: name, closes, the code's call and the stories tagged to it", async () => {
    const t = await makeApp();
    await t.app.request("/api/ping"); // the first request makes the tables
    const part = (section: string, body: unknown) => ({
      part: `abc.${section}`,
      body: { section, body },
    });
    await publishPartsTo(
      t.db,
      "payload_stock",
      "r1",
      [
        part("head", { name: "Abc Ltd" }),
        part("chart", { d: ["2026-12-01", "2026-12-02"], c: [10, 11] }),
        part("call", { verdict: "Buy", chance: 0.6 }),
        part("news", {
          stories: [
            {
              id: "s1",
              title: "Abc wins an order",
              stocks: [
                { symbol: "ABC", direction: "good", why_en: "Orders rise." },
                { symbol: "XYZ", direction: "bad", why_en: "Other." },
              ],
            },
          ],
        }),
      ],
      { asOf: "2026-12-02", rows: 4 },
    );
    const body = (await (await t.signed("GET", "/api/analyse/inputs/abc")).json()) as unknown;
    expect(body).toEqual({
      name: "Abc Ltd",
      call: { verdict: "Buy", chance: 0.6 },
      history: [
        { date: "2026-12-01", close: 10 },
        { date: "2026-12-02", close: 11 },
      ],
      news: [{ id: "s1", title: "Abc wins an order", direction: "good", why_en: "Orders rise." }],
    });
  });

  it("has no holding, tax or account column", async () => {
    const t = await makeApp();
    const cols = (await t.db
      .prepare("select name from pragma_table_info('analyse_calls')")
      .all()) as { results: { name: string }[] };
    expect(cols.results.map((c) => c.name).join(" ")).not.toMatch(/hold|tax|account|lot|qty/);
  });

  it("the button dispatches the Job at once, and a second press shows the same Job", async () => {
    const github = fakeGithub();
    const registry = await loadRegistry();
    registry.areas = registry.areas.map((a) =>
      a.name === "analyse" ? { ...a, routes: (ctx) => analyseRoutes(ctx, { github }) } : a,
    );
    const app = createApp({
      d1: new SqliteD1(),
      env: { INGEST_HMAC_KEY: KEY, HEALTH_SECRET: "h".repeat(24), SP_ENV: "dev" } as never,
      registry,
    });
    const first = await app.request("/api/analyse/abc/run", { method: "POST" });
    expect(first.status).toBe(202);
    expect(github.dispatched).toHaveLength(1);
    expect(github.dispatched[0]?.workflow).toBe("analyse.yml");
    expect(github.dispatched[0]?.inputs.subject).toBe("ABC");
    const second = await app.request("/api/analyse/abc/run", { method: "POST" });
    expect(second.status).toBe(200);
    expect(github.dispatched).toHaveLength(1);
    expect((await app.request("/api/analyse/ABC%21/run", { method: "POST" })).status).toBe(400);
  });

  it("a press that cannot be dispatched says it failed, and the next press starts again", async () => {
    let refuse = true;
    const github = fakeGithub({ failDispatch: () => refuse });
    const registry = await loadRegistry();
    registry.areas = registry.areas.map((a) =>
      a.name === "analyse" ? { ...a, routes: (ctx) => analyseRoutes(ctx, { github }) } : a,
    );
    const app = createApp({
      d1: new SqliteD1(),
      env: { INGEST_HMAC_KEY: KEY, HEALTH_SECRET: "h".repeat(24), SP_ENV: "dev" } as never,
      registry,
    });
    const first = await app.request("/api/analyse/abc/run", { method: "POST" });
    expect(first.status).toBe(502);
    expect(((await first.json()) as { state: string }).state).toBe("failed");
    refuse = false;
    expect((await app.request("/api/analyse/abc/run", { method: "POST" })).status).toBe(202);
    expect(github.dispatched).toHaveLength(1);
  });

  it("stores a fund call, refuses one without Bengali, and has no holding column", async () => {
    const t = await makeApp();
    const fund = {
      fund: "f1",
      day: "2026-11-28",
      call: "watch",
      chance_pct: 50,
      source: "model",
      summary_en: "Fine.",
      summary_bn: "ঠিক আছে।",
      reasons: [],
      risks: [],
      model: "haiku",
      note: null,
    };
    expect((await t.signed("POST", "/api/fundcall/call", fund)).status).toBe(200);
    expect(
      (await t.signed("POST", "/api/fundcall/call", { ...fund, summary_bn: "Fine." })).status,
    ).toBe(422);
    expect((await t.signed("POST", "/api/fundcall/call", { ...fund, call: "avoid" })).status).toBe(
      400,
    );
    const got = (await (await t.app.request("/api/fundcall/f1")).json()) as {
      call: { call: string };
    };
    expect(got.call.call).toBe("watch");
    await publishPartsTo(
      t.db,
      "funds",
      "funds-1",
      keyedParts([{ id: "f1", name: "Alpha", navs_json: "[]" }], "2026-11-28", "navs_json"),
      { asOf: "2026-11-28", rows: 1 },
    );
    const inputs = async (id: string) =>
      (await (await t.signed("GET", `/api/fundcall/inputs/${id}`)).json()) as {
        fund: Record<string, unknown> | null;
      };
    expect((await inputs("f1")).fund).toEqual({ id: "f1", name: "Alpha" }); // no NAV history
    expect((await inputs("f2")).fund).toBeNull();
    const cols = (await t.db
      .prepare("select name from pragma_table_info('fund_analyse_calls')")
      .all()) as { results: { name: string }[] };
    expect(cols.results.map((c) => c.name).join(" ")).not.toMatch(/hold|tax|sip|lot|qty/);
  });
});
