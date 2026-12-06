// C-117-2: the calendar is read from the run its pointer names; health is amber with under 30 days ahead.
import { expect, it } from "vitest";
import { calendarStatus, loadCalendar } from "../api/src/calendar/routes";
import { publishPartsTo, smallParts } from "../api/src/previewseed/parts";
import { makeApp } from "../api/src/testkit";

const NOW = () => new Date("2026-11-27T03:30:00Z"); // 09:00 IST
const blank = { reason: null, symbol: null, old_shares: null, new_shares: null, new_symbol: null };
const holiday = (date: string, n: number) => ({
  ...blank,
  id: `h-${n}`,
  kind: "holiday",
  date,
  reason: "Holiday",
});

// A calendar run published as Parts (what the Job's publish leaves for the read module).
async function post(t: Awaited<ReturnType<typeof makeApp>>, run_id: string, rows: unknown[]) {
  await t.app.request("/api/ping"); // applies the migrations
  await publishPartsTo(t.db, "calendar", run_id, smallParts(rows), {
    asOf: "2026-11-27",
    rows: rows.length,
  });
  return { published: true };
}
const status = async (t: Awaited<ReturnType<typeof makeApp>>) =>
  calendarStatus(await loadCalendar({ d1: t.db, now: NOW }), "2026-11-27");

it("C-117-2 an empty calendar is amber", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // applies the migrations
  expect((await status(t)).status).toBe("amber");
});

it("C-117-2 holidays and corporate actions post, and under 30 days ahead is amber", async () => {
  const t = await makeApp({ now: NOW });
  const rows = [
    holiday("2026-12-25", 1),
    {
      ...blank,
      id: "sp-1",
      kind: "split",
      date: "2026-12-10",
      symbol: "ABC",
      old_shares: 1,
      new_shares: 5,
    },
    {
      ...blank,
      id: "sc-1",
      kind: "symbol_change",
      date: "2026-12-05",
      symbol: "OLD",
      new_symbol: "NEW",
    },
  ];
  expect((await post(t, "cal-1", rows)).published).toBe(true);
  const s = await status(t);
  expect(s).toMatchObject({ status: "amber", covered_until: "2026-12-25", days_ahead: 28 });
});

it("C-117-2 30 or more days ahead is green, and the market status follows the posted holidays", async () => {
  const t = await makeApp({ now: NOW });
  await post(t, "cal-2", [holiday("2026-12-25", 1), holiday("2027-01-26", 2)]);
  expect(await status(t)).toMatchObject({ status: "green", covered_until: "2027-01-26" });
  const ask = async (date: string) => {
    const res = await t.app.request(`/api/market/status?date=${date}`, {
      headers: { "x-signature": await (await import("../api/src/app")).sign("k".repeat(40), "") },
    });
    return res.json();
  };
  expect(await ask("2026-12-25")).toEqual({
    date: "2026-12-25",
    is_trading_day: false,
    reason: "Holiday",
  });
  expect(await ask("2026-12-24")).toEqual({
    date: "2026-12-24",
    is_trading_day: true,
    reason: null,
  });
});
