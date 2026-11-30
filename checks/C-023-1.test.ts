// C-023-1 / C-023-3: a row that changed between a dataset's previous and current run carries a
// mark, opening it clears it for both people; news without a change is the newspaper, not a mark.
import { describe, expect, it } from "vitest";
import { marksRoutes } from "../api/src/marks/routes";
import { publishPartsTo, smallParts } from "../api/src/previewseed/parts";
import { items, publishApp, testDatasets } from "../api/src/publish/testkit";

async function setup() {
  const clock = { at: new Date("2026-11-27T10:00:00Z") }; // a pointer is kept 30 s in memory: tests move the clock
  const t = await publishApp();
  await t.app.request("/api/ping"); // applies the migrations
  const marks = marksRoutes(
    {
      d1: t.db,
      now: () => clock.at,
      guard: { person: async (_c: unknown, n: () => Promise<void>) => n() },
    } as never,
    { datasets: testDatasets },
  );
  const get = async () => (await marks.request("/api/marks")).json() as Promise<any>;
  const seen = (body: unknown) =>
    marks.request("/api/marks/seen", { method: "POST", body: JSON.stringify(body) });
  return { t, get, seen, clock };
}

describe("C-023 change marks", () => {
  it("marks a changed or new row and clears it once seen", async () => {
    const { t, get, seen, clock } = await setup();
    const at = { asOf: "2026-11-27", rows: 3 };
    await publishPartsTo(t.db, "roomy", "a", smallParts(items(3)), at);
    expect((await get()).items).toEqual([]); // nothing to compare yet
    const next = [
      ...items(3).map((r) => (r.id === "r1" ? { ...r, n: 99 } : r)),
      { id: "r9", n: 1 },
    ];
    await publishPartsTo(t.db, "roomy", "b", smallParts(next), at);
    clock.at = new Date("2026-11-27T10:05:00Z");
    const a = await get();
    expect(a.items.map((i: any) => [i.key, i.isNew, i.fields])).toEqual([
      ["r1", false, ["n"]],
      ["r9", true, []],
    ]);
    expect(a.unseen).toBe(2);
    await seen({ dataset: "roomy", key: "r1" });
    expect((await get()).unseen).toBe(1);
    await seen({ all: true });
    expect((await get()).unseen).toBe(0);
  });
});
