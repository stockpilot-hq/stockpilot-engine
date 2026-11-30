// The calendar routes read the `calendar` Parts through the read module (spec 293, ticket 303).
import { describe, expect, it } from "vitest";
import { publishPartsTo, smallParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");
const blank = { reason: null, symbol: null, old_shares: null, new_shares: null, new_symbol: null };

describe("market status from the calendar Parts", () => {
  it("reads an empty calendar before any run: an ordinary weekday trades", async () => {
    const t = await makeApp({ now: NOW });
    const r = await t.signed("GET", "/api/market/status?date=2026-12-25");
    expect(await r.json()).toMatchObject({ is_trading_day: true });
  });

  it("knows a holiday that was published as Parts", async () => {
    const t = await makeApp({ now: NOW });
    await t.app.request("/api/ping"); // applies the migrations
    const rows = [{ ...blank, id: "h1", kind: "holiday", date: "2026-12-25", reason: "Christmas" }];
    await publishPartsTo(t.db, "calendar", "c1", smallParts(rows), {
      asOf: "2026-11-28",
      rows: rows.length,
    });
    const r = await t.signed("GET", "/api/market/status?date=2026-12-25");
    expect(await r.json()).toMatchObject({
      date: "2026-12-25",
      is_trading_day: false,
      reason: "Christmas",
    });
  });
});
