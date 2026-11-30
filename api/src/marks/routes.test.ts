// Change marks read the current and the previous run of a dataset from its Parts (spec 293, ticket 303), and keep their
// seen state in `mark_seen`.
import type { MarksAnswer } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { publishPartsTo, smallParts, stockParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

const DAY = "2026-11-27";
const list = (position: number) => ({
  id: "top10:ARTX",
  list: "top10",
  symbol: "ARTX",
  exchange: "NSE",
  position,
  reasons_json: "[]",
  updated_at: `${DAY}T18:00:00+05:30`,
});
const other = { ...list(2), id: "top10:BHCM", symbol: "BHCM" };

async function twoRuns() {
  const t = await makeApp();
  await t.app.request("/api/ping"); // applies the migrations
  const opts = { asOf: DAY, rows: 1 };
  await publishPartsTo(t.db, "lists", "l1", smallParts([list(1), other]), opts);
  await publishPartsTo(t.db, "lists", "l2", smallParts([list(3), other]), opts);
  return t;
}

const marks = async (t: Awaited<ReturnType<typeof makeApp>>) =>
  (await (await t.app.request("/api/marks")).json()) as MarksAnswer;

describe("change marks from Parts", () => {
  it("marks the row that differs between the previous and the current run, and no other", async () => {
    const t = await twoRuns();
    const m = await marks(t);
    expect(m.items).toEqual([
      expect.objectContaining({
        dataset: "lists",
        key: "ARTX",
        runId: "l2",
        fields: ["position"],
        isNew: false,
        seen: false,
      }),
    ]);
    expect(m.unseen).toBe(1);
  });

  it("marks a row that is new in the current run", async () => {
    const t = await makeApp();
    await t.app.request("/api/ping");
    const opts = { asOf: DAY, rows: 1 };
    await publishPartsTo(t.db, "lists", "l1", smallParts([list(1)]), opts);
    await publishPartsTo(t.db, "lists", "l2", smallParts([list(1), other]), opts);
    const m = await marks(t);
    expect(m.items.map((i) => [i.key, i.isNew])).toEqual([["BHCM", true]]);
  });

  it("compares a per-stock dataset slice by slice", async () => {
    const t = await makeApp();
    await t.app.request("/api/ping");
    const row = (pe: number) => ({ id: "NSE:ARTX", symbol: "ARTX", exchange: "NSE", pe });
    const opts = { asOf: DAY, rows: 1 };
    await publishPartsTo(t.db, "facts", "f1", stockParts([row(10)], DAY), opts);
    await publishPartsTo(t.db, "facts", "f2", stockParts([row(12)], DAY), opts);
    const m = await marks(t);
    expect(m.items).toEqual([expect.objectContaining({ key: "ARTX", fields: ["pe"] })]);
  });

  it("marks nothing for a dataset with a single run", async () => {
    const t = await makeApp();
    await t.app.request("/api/ping");
    await publishPartsTo(t.db, "lists", "l1", smallParts([list(1)]), { asOf: DAY, rows: 1 });
    expect((await marks(t)).items).toEqual([]);
  });

  it("keeps the seen state: opening a row clears its mark for good", async () => {
    const t = await twoRuns();
    const post = (body: unknown) =>
      t.app.request("/api/marks/seen", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: JSON.stringify(body),
      });
    const done = await post({ dataset: "lists", key: "ARTX" });
    expect(await done.json()).toEqual({ marked: 1 });
    const m = await marks(t);
    expect(m.items[0]?.seen).toBe(true);
    expect(m.unseen).toBe(0);
    expect(await (await post({ all: true })).json()).toEqual({ marked: 0 });
  });
});
