// C-112-2: a big dataset publishes one file per run with only its run record in D1, and the door takes no rows.
import { expect, it } from "vitest";
import { publishApp } from "../api/src/publish/testkit";

const sha = "ab".repeat(32);
const name = `big.${sha.slice(0, 12)}.json`;

it("C-112-2 a big dataset keeps only its run record and summary in D1", async () => {
  const t = await publishApp();
  const noFile = await t.finish("big", "a", { rows: 2 });
  expect(noFile.status).toBe(422);

  const done = await t.finish("big", "a", {
    file: { name, sha256: sha, rows: 5200 },
    summary: { stocks: 5200 },
  });
  expect(done.status).toBe(200);
  const seen = (await (await t.read("big")).json()) as {
    file: string;
    rows: unknown[];
    summary: Record<string, unknown>;
  };
  expect(seen.file).toBe(`/data/${name}`);
  expect(seen.rows).toEqual([]);
  expect(seen.summary).toMatchObject({ rows: 5200, stocks: 5200 });

  // A file whose name does not carry its hash is refused.
  const wrong = await t.finish("big", "b", {
    file: { name: "big.000000000000.json", sha256: sha, rows: 9 },
  });
  expect(wrong.status).toBe(422);
});
