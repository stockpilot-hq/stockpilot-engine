import { describe, expect, it } from "vitest";
import { OWNER_TABLES, RECORD_TABLES } from "./kinds";

describe("kept tables (ADR 0011)", () => {
  it("no table is both owner data and a record", () => {
    expect(OWNER_TABLES.filter((t) => (RECORD_TABLES as readonly string[]).includes(t))).toEqual(
      [],
    );
  });
  it("lists the record tables that hold something by name, fund call days and long-term marks among them", () => {
    for (const t of ["fund_call_days", "long_term_marks"]) expect(RECORD_TABLES).toContain(t);
  });
  it("does not list the dropped tables", () => {
    for (const t of ["trade_tags", "nightly_notes", "smallcase_orders", "archived_days"]) {
      expect(OWNER_TABLES).not.toContain(t);
      expect(RECORD_TABLES).not.toContain(t);
    }
  });
  it("leaves calls and their scores to the model store's history (ADR 0024)", () => {
    for (const t of ["calls", "call_scores"]) expect(RECORD_TABLES).not.toContain(t);
  });
});
