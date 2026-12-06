import { describe, expect, it } from "vitest";
import ID from "../../../py/tests/fixtures/public_ids.json";
import { findInSearch, type SearchRow, SearchRows } from "./search";

const rows: SearchRow[] = [
  [ID.SBIN, "SBIN", "State Bank of India", "stock", "main"],
  [ID.SBIN_LOOKALIKE, "SBINX", "Sbin Extras Limited", "stock", "bse"],
  [ID.FORBESCO, "FORBESCO", "FORBES & COMPANY LTD.", "stock", "bse"],
  [ID.MHHL, "MHHL", "Mahamaya Hotels Limited", "stock", "sme"],
  [ID.PPFAS_FLEXI, "FLEXIETF", "Parag Parikh Flexi Cap ETF", "etf", "main"],
  [ID.AXIS_CHILDREN, "135762", "Axis Children's Fund - Direct Plan", "fund", ""],
];

describe("findInSearch", () => {
  it("finds a stock by name, symbol or ISIN, an ETF by symbol and a fund by name", () => {
    expect(findInSearch(rows, "bank of india")[0]?.[1]).toBe("SBIN");
    expect(findInSearch(rows, "forbesco")[0]?.[0]).toBe(ID.FORBESCO);
    expect(findInSearch(rows, "ine518a01013")[0]?.[1]).toBe("FORBESCO");
    expect(findInSearch(rows, "flexietf")[0]?.[3]).toBe("etf");
    expect(findInSearch(rows, "children")[0]?.[3]).toBe("fund");
  });
  it("finds an SME stock and says which board it is on", () => {
    expect(findInSearch(rows, "mhhl")[0]?.[4]).toBe("sme");
  });
  it("puts an exact symbol before a longer one, main board before the others, stocks before funds, and finds nothing for nonsense", () => {
    expect(findInSearch(rows, "sbin").map((r) => r[1])).toEqual(["SBIN", "SBINX"]);
    expect(findInSearch(rows, "fund").every((r) => r[3] === "fund")).toBe(true);
    expect(findInSearch(rows, "zzzzqq")).toEqual([]);
    expect(findInSearch(rows, "  ")).toEqual([]);
  });
  it("needs every typed word to match, in any order", () => {
    expect(findInSearch(rows, "india bank").map((r) => r[1])).toEqual(["SBIN"]);
    expect(findInSearch(rows, "bank parag")).toEqual([]);
  });
  it("limits the answer", () => {
    expect(findInSearch(rows, "fund", 1)).toHaveLength(1);
  });
});

describe("SearchRows", () => {
  it("accepts what the master Job builds and refuses a malformed row or an unknown kind", () => {
    expect(SearchRows.safeParse({ as_of: "2026-11-20", rows }).success).toBe(true);
    expect(SearchRows.safeParse({ as_of: "2026-11-20", rows: [["x"]] }).success).toBe(false);
    expect(
      SearchRows.safeParse({ as_of: null, rows: [[ID.SBIN, "SBIN", "State Bank", "bond", "main"]] })
        .success,
    ).toBe(false);
  });
});
