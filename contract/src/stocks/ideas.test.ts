// Ideas for this owner: the night's candidates less what is held, shown 25 at a time. Pure: no screen, no fetch.
import { describe, expect, it } from "vitest";
import type { IdeaCandidate } from "../screens/ideas";
import type { OwnerData } from "../screens/screens";
import { IDEAS_MAX, ideasFor } from "./ideas";

const candidate = (n: number): IdeaCandidate => ({
  symbol: `S${n}`,
  isin: `INE${String(n).padStart(6, "0")}01`,
  name: `Stock ${n}`,
  sector: "Power",
  close: 100,
  prev_close: 99,
  m6: 5,
  m12: 10,
  gap: 3,
  shadow: n,
  why: { key: "up", en: "Up.", bn: "ক" },
});
const forty = Array.from({ length: 40 }, (_, i) => candidate(i + 1));
const owner = (held: OwnerData["held"]): OwnerData =>
  ({
    watch: [],
    held,
    held_as_of: null,
    not_now: [],
    never_show: [],
    back_from_snooze: [],
    money_left: null,
    marks_seen: {},
  }) as OwnerData;

describe("ideasFor", () => {
  it("shows the first 25 of 40 candidates when nothing is held, best first", () => {
    const got = ideasFor(forty, owner([]));
    expect(IDEAS_MAX).toBe(25);
    expect(got.map((c) => c.symbol)).toEqual(forty.slice(0, 25).map((c) => c.symbol));
  });

  it("keeps a watchlist stock in the list and marks it, joined by ISIN though the symbol was renamed", () => {
    const watching = {
      ...owner([]),
      watch: [{ kind: "stock", id: "OLDNAME", isin: forty[2]?.isin }],
    } as OwnerData;
    const got = ideasFor(forty, watching);
    expect(got.filter((c) => c.watched).map((c) => c.symbol)).toEqual(["S3"]);
    expect(got.map((c) => c.symbol)).toEqual(forty.slice(0, 25).map((c) => c.symbol));
  });

  it("removes a held stock, by ISIN even when the symbol was renamed, and fills the list from further down", () => {
    const held = [
      { symbol: "OLDNAME", isin: forty[1]?.isin ?? "", quantity: 3 },
      { symbol: "S5", isin: null, quantity: 1 }, // saved without an ISIN: joins by symbol
    ];
    const got = ideasFor(forty, owner(held));
    expect(got.some((c) => c.symbol === "S2" || c.symbol === "S5")).toBe(false);
    expect(got).toHaveLength(25);
    expect(got.map((c) => c.symbol).slice(0, 5)).toEqual(["S1", "S3", "S4", "S6", "S7"]);
  });

  it("shows 20 when 20 of the 40 are held, and never a held stock", () => {
    const held = forty.slice(0, 20).map((c) => ({ symbol: c.symbol, isin: c.isin, quantity: 1 }));
    const got = ideasFor(forty, owner(held));
    expect(got).toHaveLength(20);
    expect(got.every((c) => !held.some((h) => h.symbol === c.symbol))).toBe(true);
  });

  it("shows whatever is left when more than 20 are held", () => {
    const held = forty.slice(0, 35).map((c) => ({ symbol: c.symbol, isin: c.isin, quantity: 1 }));
    expect(ideasFor(forty, owner(held))).toHaveLength(5);
  });
});
