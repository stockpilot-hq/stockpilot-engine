import { readFileSync } from "node:fs";
import { migrationDatasets } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { countSql, estimate, indexCounts } from "../../../tools/switch-estimate/lib";
import { migrationFiles } from "../../migrate/discover";

const indexes = indexCounts(migrationFiles().map((m) => m.sql));

it("counts one row plus one per index for each table of the copy", () => {
  expect(indexes.holdings).toBeGreaterThanOrEqual(1);
  const e = estimate({ holdings: 100, trades: 10 }, { holdings: 1, trades: 2 }, 5000);
  expect(e.tables.find((t) => t.table === "holdings")?.writes).toBe(200);
  expect(e.tables.find((t) => t.table === "trades")?.writes).toBe(30);
  expect(e.copy).toBe(230);
  expect(e.total).toBe(5230);
  expect(e.verdict).toBe("fits");
});

it("says when the copy and a normal day pass the guard line or the daily limit, and how to split it", () => {
  const over = estimate({ trades: 60_000 }, { trades: 0 }, 30_000);
  expect(over.verdict).toBe("over the guard line");
  expect(over.advice).toMatch(/Split the copy over 2 days/);
  expect(estimate({ trades: 90_000 }, {}, 30_000).verdict).toBe("over the daily limit");
});

it("reads every table of the copy with one select each", () => {
  const sql = countSql();
  for (const d of Object.values(migrationDatasets)) expect(sql).toContain(`from ${d.table}`);
  expect(sql).not.toMatch(/insert|update|delete/i);
  expect(readFileSync(new URL("../../../docs/cutover-v3.md", import.meta.url), "utf8")).toContain(
    "Switch-day write estimate",
  );
});
