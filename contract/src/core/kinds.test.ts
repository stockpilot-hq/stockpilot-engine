import { describe, expect, it } from "vitest";
import { OWNER_TABLES, RECORD_TABLES } from "./kinds";

describe("kept tables (ADR 0011)", () => {
  it("no table is both owner data and a record", () => {
    expect(OWNER_TABLES.filter((t) => (RECORD_TABLES as readonly string[]).includes(t))).toEqual(
      [],
    );
  });
  it("lists the record tables by name, archived days, long-term marks and smallcase orders among them", () => {
    for (const t of ["archived_days", "long_term_marks", "smallcase_orders"])
      expect(RECORD_TABLES).toContain(t);
  });
  it("leaves calls and their scores to the model store's history (ADR 0024)", () => {
    for (const t of ["calls", "call_scores"]) expect(RECORD_TABLES).not.toContain(t);
  });
});
