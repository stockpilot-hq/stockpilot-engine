// The upload door: a person sends a file in pieces, the last piece starts the reading Job, the Job reads the pieces
// through the signed door and ends the upload, and the page polls the status. Made-up bytes only.
import { describe, expect, it } from "vitest";
import { fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp } from "../app";
import { makeApp } from "../testkit";
import { documentsRoutes } from "./routes";

const ID = "up-0123456789";
const piece = (seq: number, total: number, over = {}) => ({
  id: ID,
  name: "tradebook.csv",
  seq,
  total,
  data: btoa(`piece ${seq}`),
  ...over,
});

async function setup(failDispatch = false) {
  const t = await makeApp();
  const github = fakeGithub({ failDispatch: () => failDispatch });
  const reg = await loadRegistry();
  const app = createApp({
    d1: t.db,
    env: t.env,
    registry: {
      ...reg,
      areas: reg.areas
        .filter((a) => a.name !== "documents")
        .concat([{ name: "documents-test", routes: (ctx) => documentsRoutes(ctx, { github }) }]),
    },
    now: () => new Date("2026-12-01T05:00:00Z"),
  });
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  const raw = (path: string, body: unknown) => t.signed("POST", path, body);
  const rows = async (table: string) =>
    ((await t.db.prepare(`select count(*) as n from ${table}`).first()) as { n: number }).n;
  await app.request("/api/ping"); // creates the tables
  return { ...t, app, github, post, raw, rows };
}

describe("POST /api/documents", () => {
  it("keeps each piece, and the last one to arrive starts the reading Job once", async () => {
    const t = await setup();
    const first = await t.post("/api/documents", piece(0, 2));
    expect(await first.json()).toEqual({ id: ID, state: "waiting", message: null, counts: null });
    expect(t.github.dispatched).toHaveLength(0);
    const last = await t.post("/api/documents", piece(1, 2));
    expect(await last.json()).toEqual({ id: ID, state: "reading", message: null, counts: null });
    expect(t.github.dispatched).toEqual([
      expect.objectContaining({
        repo: "stockpilot-hq/stockpilot-engine",
        workflow: "run.yml",
        inputs: { jobs: "documents", subject: ID },
      }),
    ]);
    expect(await t.rows("uploads")).toBe(2);
  });

  it("sending a piece again changes nothing and does not start a second Job", async () => {
    const t = await setup();
    await t.post("/api/documents", piece(0, 1));
    await t.post("/api/documents", piece(0, 1));
    expect(await t.rows("uploads")).toBe(1);
    expect(t.github.dispatched).toHaveLength(1);
  });

  it("refuses a file that is not a pdf, xlsx or csv, and a piece that is too big or out of range", async () => {
    const t = await setup();
    expect((await t.post("/api/documents", piece(0, 1, { name: "notes.txt" }))).status).toBe(400);
    expect(
      (await t.post("/api/documents", piece(0, 1, { data: "A".repeat(700_000) }))).status,
    ).toBe(400);
    expect((await t.post("/api/documents", piece(2, 2))).status).toBe(400);
    expect((await t.post("/api/documents", piece(0, 26))).status).toBe(400);
    expect(await t.rows("uploads")).toBe(0);
  });

  it("answers 502 when the dispatch is refused, and the page may send the file again", async () => {
    const t = await setup(true);
    expect((await t.post("/api/documents", piece(0, 1))).status).toBe(502);
    expect((await t.app.request(`/api/documents/${ID}`)).status).toBe(404);
  });
});

describe("GET /api/documents/:id", () => {
  it("tells the state, the reason and the counts, and 404 for an upload nobody sent", async () => {
    const t = await setup();
    expect((await t.app.request(`/api/documents/${ID}`)).status).toBe(404);
    await t.post("/api/documents", piece(0, 1));
    expect(await (await t.app.request(`/api/documents/${ID}`)).json()).toEqual({
      id: ID,
      state: "reading",
      message: null,
      counts: null,
    });
  });
});

describe("the signed door the Job uses", () => {
  it("hands out the pieces by number and says how many there are", async () => {
    const t = await setup();
    await t.post("/api/documents", piece(0, 2));
    await t.post("/api/documents", piece(1, 2));
    expect(await (await t.raw("/api/ingest/upload-chunk", { id: ID, seq: 1 })).json()).toEqual({
      total: 2,
      data: btoa("piece 1"),
    });
    expect(await (await t.raw("/api/ingest/upload-chunk", { id: ID, seq: 5 })).json()).toEqual({
      total: 2,
      data: null,
    });
  });

  it("ending an upload sets its status and deletes every piece, for a failure too", async () => {
    const t = await setup();
    await t.post("/api/documents", piece(0, 1));
    const counts = { kind: "tradebook", found: 42, already: 3, stored: true };
    const res = await t.raw("/api/ingest/upload-finish", {
      id: ID,
      state: "done",
      message: null,
      counts,
    });
    expect(await res.json()).toEqual({ ok: true });
    expect(await t.rows("uploads")).toBe(0);
    expect(await (await t.app.request(`/api/documents/${ID}`)).json()).toEqual({
      id: ID,
      state: "done",
      message: null,
      counts,
    });
    await t.post("/api/documents", piece(0, 1, { id: "up-failed-001" }));
    await t.raw("/api/ingest/upload-finish", {
      id: "up-failed-001",
      state: "failed",
      message: "password",
      counts: null,
    });
    expect(await t.rows("uploads")).toBe(0);
    expect(await (await t.app.request("/api/documents/up-failed-001")).json()).toMatchObject({
      state: "failed",
      message: "password",
    });
  });

  it("is signed: an unsigned call is refused", async () => {
    const t = await setup();
    expect((await t.post("/api/ingest/upload-chunk", { id: ID, seq: 0 })).status).toBe(401);
  });
});
