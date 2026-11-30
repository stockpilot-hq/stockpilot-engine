// C-112-3: the rows of a run that fail their checks count as held back; a few do not stop the run, past the threshold the
// run fails and the last good run stays.
import { expect, it } from "vitest";
import { items, publishApp } from "../api/src/publish/testkit";

type Verdict = { published: boolean; reason: string | null };

it("C-112-3 a few bad rows are counted as held back and the run publishes", async () => {
  const t = await publishApp();
  const rows = [...items(8), { id: "bad", n: -1 }, { id: "", n: 1 }];
  // roomy has no row check: only the empty id fails its schema, and it has no check to run at all.
  const res = await t.publish("roomy", "a", rows);
  expect(((await res.json()) as Verdict).published).toBe(true);
  // small has a row check and a run check: one bad row in ten is under the limit.
  const ok = await t.publish("small", "a", [...items(9), { id: "bad", n: -5 }]);
  expect(((await ok.json()) as Verdict).published).toBe(true);
  const seen = (await (await t.read("small")).json()) as { summary: Record<string, unknown> };
  expect(seen.summary).toMatchObject({ rows: 10, held_back: 1 });
});

it("C-112-3 past the threshold the run fails and the last good run stays", async () => {
  const t = await publishApp();
  await t.publish("small", "a", items(4));
  const fin = await t.publish("small", "b", [...items(2), { id: "x", n: -1 }, { id: "y", n: -2 }]); // half bad
  expect(fin.status).toBe(422);
  expect(((await fin.json()) as { reason: string }).reason).toMatch(/held back/);
  expect(((await (await t.read("small")).json()) as { run_id: string }).run_id).toBe("a");
});

it("C-112-3 a run with too few rows fails its run check", async () => {
  const t = await publishApp();
  const fin = await t.publish("small", "a", items(1));
  expect(fin.status).toBe(422);
  expect(((await fin.json()) as { reason: string }).reason).toBe("fewer than two rows");
});
