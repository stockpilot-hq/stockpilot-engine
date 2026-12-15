import { expect, it } from "vitest";
import { makeT } from "../words/t";
import { asOfAt, freshness } from "./freshness";

const NOW = new Date("2026-11-28T12:00:00+05:30");
const en = makeT(
  {
    "panes.fresh.never": "No update yet",
    "panes.fresh.now": "Updated just now",
    "panes.fresh.today": "Updated {time:time} today",
    "panes.fresh.on": "Updated {day:day}, {time:time}",
  },
  "en",
);

it("as-of time: an IST text from an IST text, a UTC time or a plain day's close", () => {
  expect(asOfAt("2026-11-27T15:30:00+05:30")).toBe("2026-11-27T15:30:00+05:30");
  expect(asOfAt("2026-11-27T10:00:00Z")).toBe("2026-11-27T15:30:00+05:30");
  expect(asOfAt("2026-11-27")).toBe("2026-11-27T15:30:00+05:30");
});

it("an unusable time gives nothing", () => {
  expect(asOfAt("nonsense")).toBeUndefined();
  expect(asOfAt(null)).toBeUndefined();
});

it("a plain day is as fresh as that day's close", () => {
  expect(freshness("2026-11-27", 72, NOW).say(en)).toBe("Updated 27 Nov, 3:30 pm");
});

it("words never, just now, today and an older day", () => {
  expect(freshness(null, 24, NOW).say(en)).toBe("No update yet");
  expect(freshness("2026-11-28T11:59:30+05:30", 1, NOW).say(en)).toBe("Updated just now");
  expect(freshness("2026-11-28T10:00:00+05:30", 24, NOW).say(en)).toBe("Updated 10:00 am today");
});
