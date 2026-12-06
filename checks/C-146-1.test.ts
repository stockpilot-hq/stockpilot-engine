// C-146-1: the fake-data generator's output passes the contract.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { INGEST_TABLES } from "../contract/src/index";
import { fakeRows } from "../tools/fake/generate";

const Wide = z.object({
  id: z.string().min(1),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+05:30$/),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  qty: z.number().int().min(1).max(500),
  price: z.number().min(10).max(5000),
  active: z.boolean(),
  side: z.enum(["buy", "sell"]),
  note: z.string().nullable(),
  tag: z.string().optional(),
});

describe("C-146-1 fake-data generator", () => {
  it("makes rows that pass the schema for every kind of field", () => {
    const rows = fakeRows(Wide, 40, 7);
    expect(rows).toHaveLength(40);
    for (const r of rows) expect(Wide.safeParse(r).success).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(40);
  });
  it("is the same for the same seed and different for another", () => {
    expect(fakeRows(Wide, 5, 1)).toEqual(fakeRows(Wide, 5, 1));
    expect(fakeRows(Wide, 5, 1)).not.toEqual(fakeRows(Wide, 5, 2));
  });
  it("makes passing rows for every table the ingest door takes", () => {
    for (const row of Object.values(INGEST_TABLES)) {
      for (const r of fakeRows(row as z.ZodObject, 10, 3)) expect(row.safeParse(r).success).toBe(true);
    }
  });
});
