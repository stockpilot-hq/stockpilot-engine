import { describe, expect, it } from "vitest";
import { INGEST_TABLES, PingRow, routes } from "../index";

describe("core contract", () => {
  it("accepts a good ping row and rejects one that is not IST", () => {
    expect(
      PingRow.safeParse({ id: "a", at: "2026-11-27T10:00:00+05:30", source: "job" }).success,
    ).toBe(true);
    expect(PingRow.safeParse({ id: "a", at: "2026-11-27T10:00:00Z", source: "job" }).success).toBe(
      false,
    );
  });
  it("the ingest door takes only the Documents Job's trades, into a kept table", () => {
    expect(Object.keys(INGEST_TABLES)).toEqual(["document_trades"]);
  });
  it("lists the door routes", () => {
    expect(Object.keys(routes)).toEqual(
      expect.arrayContaining(["ingest_write", "heartbeat_write"]),
    );
    for (const gone of ["job_begin", "job_end", "market_status"])
      expect(Object.keys(routes)).not.toContain(gone);
  });
});
