import { afterEach, expect, it } from "vitest";
import { setLang } from "../theme/theme";
import { asOfWhen, freshness } from "./freshness";

afterEach(() => setLang("en"));

const NOW = new Date("2026-11-28T12:00:00+05:30");

it("English: day name and clock, plus the date once it is over six days old", () => {
  expect(asOfWhen("2026-11-27T15:30:00+05:30", NOW)).toBe("Fri 3:30 pm");
  expect(asOfWhen("2026-11-17T15:30:00+05:30", NOW)).toBe("Tue 17 Nov 3:30 pm");
});

it("Bengali: no English day or month names", () => {
  setLang("bn");
  expect(asOfWhen("2026-11-27T15:30:00+05:30", NOW)).not.toMatch(/[A-Za-z]/);
  expect(asOfWhen("2026-11-17T15:30:00+05:30", NOW)).not.toMatch(/[A-Za-z]/);
});

it("an unusable time gives nothing", () => {
  expect(asOfWhen("nonsense")).toBeUndefined();
  expect(asOfWhen(null)).toBeUndefined();
});

it("a plain day is as fresh as that day's close", () => {
  expect(asOfWhen("2026-11-27", NOW)).toBe("Fri 3:30 pm");
  expect(freshness("2026-11-27", 72, NOW).label).toEqual({
    key: "panes.fresh.on",
    vars: { day: "27 Nov", time: "3:30 pm" },
  });
});
