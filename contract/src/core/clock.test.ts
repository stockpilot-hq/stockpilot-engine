import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  closeTime,
  inMarketHours,
  isMarketDay,
  istDay,
  istText,
  lastMarketDay,
  now,
  openTime,
  setNow,
  tradingDaysBack,
} from "./clock";

const at = (iso: string) => new Date(iso);

describe("market clock: IST", () => {
  it("reads the IST day and text around midnight UTC", () => {
    expect(istDay(at("2026-12-04T18:29:59Z"))).toBe("2026-12-04"); // 23:59 IST
    expect(istDay(at("2026-12-04T18:30:00Z"))).toBe("2026-12-05"); // 00:00 IST
    expect(istDay(at("2026-12-05T00:00:00Z"))).toBe("2026-12-05"); // 05:30 IST
    expect(istText(at("2026-12-04T18:30:00Z"))).toBe("2026-12-05T00:00:00+05:30");
  });
  it("names the close and the open of a day", () => {
    expect(closeTime("2026-12-04")).toBe("2026-12-04T15:30:00+05:30");
    expect(openTime("2026-12-04")).toBe("2026-12-04T09:15:00+05:30");
  });
});

describe("market clock: market days", () => {
  it("counts weekdays only", () => {
    expect(isMarketDay("2026-12-04")).toBe(true); // Fri
    expect(isMarketDay("2026-12-05")).toBe(false); // Sat
    expect(isMarketDay("2026-12-06")).toBe(false); // Sun
  });
  it.each([
    ["Friday after the close", "2026-12-04T10:00:01Z", "2026-12-04"], // 15:30:01 IST
    ["Friday at the close", "2026-12-04T10:00:00Z", "2026-12-04"],
    ["Friday during the session", "2026-12-04T08:00:00Z", "2026-12-03"],
    ["Saturday", "2026-12-05T06:00:00Z", "2026-12-04"],
    ["Sunday", "2026-12-06T06:00:00Z", "2026-12-04"],
    ["Monday before the open", "2026-12-07T03:00:00Z", "2026-12-04"], // 08:30 IST
    ["Monday after the close", "2026-12-07T11:00:00Z", "2026-12-07"],
    ["a plain Wednesday morning", "2026-12-09T03:00:00Z", "2026-12-08"],
    ["IST past midnight on a Saturday, still Friday UTC", "2026-12-04T19:00:00Z", "2026-12-04"],
    ["IST Monday 00:30 while UTC is still Sunday", "2026-12-06T19:00:00Z", "2026-12-04"],
  ])("last market day: %s", (_n, now, day) => {
    expect(lastMarketDay(at(now))).toBe(day);
  });
  it("Holdings' last market day on a Monday is Friday", () => {
    expect(lastMarketDay(at("2026-12-07T05:00:00Z"))).toBe("2026-12-04");
  });
  it.each([
    ["2026-12-04", 2, "2026-12-02"], // Fri -> Wed
    ["2026-12-07", 2, "2026-12-03"], // Mon -> Thu
    ["2026-12-05", 1, "2026-12-03"], // a Saturday counts from the last market day before it
    ["2026-12-09", 0, "2026-12-09"],
    ["2026-12-09", 5, "2026-12-02"],
  ])("trading days back: %s minus %i", (day, n, want) => {
    expect(tradingDaysBack(day, n)).toBe(want);
  });
});

describe("market clock: market hours", () => {
  it.each([
    ["2026-12-08T03:59:00Z", false], // 09:29 IST Tue
    ["2026-12-08T04:00:00Z", true], // 09:30
    ["2026-12-08T10:00:00Z", true], // 15:30
    ["2026-12-08T10:01:00Z", false],
    ["2026-12-12T05:00:00Z", false], // Saturday
    ["2026-12-06T05:00:00Z", false], // Sunday
    ["2026-12-06T19:00:00Z", false], // Monday 00:30 IST
    ["2026-12-07T04:30:00Z", true], // Monday 10:00 IST
  ])("%s -> %s", (now, want) => {
    expect(inMarketHours(at(now))).toBe(want);
  });
});

describe("market clock owns the close time and the IST offset", () => {
  const ROOT = join(import.meta.dirname, "../../..");
  const SKIP = new Set(["node_modules", "dist", ".claude", ".git", "py", "docs", "fixtures"]);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (SKIP.has(name)) return [];
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !p.includes("testsupport")
        ? [p]
        : [];
    });
  const OWN = join(ROOT, "contract/src/core/clock.ts");
  // Sample data and the test clock write dated text, not the offset rule.
  const DATA = ["contract/src/screens/builders.ts", "api/src/email/world.ts", "web/test-setup.ts"];
  const code = ["contract", "money", "api", "web", "adapters"].flatMap((d) => walk(join(ROOT, d)));
  const offenders = (re: RegExp) =>
    code
      .filter((f) => f !== OWN && !f.endsWith("contract/src/index.ts"))
      .filter((f) => !DATA.includes(relative(ROOT, f)))
      .filter((f) => re.test(readFileSync(f, "utf8")))
      .map((f) => relative(ROOT, f));
  it("writes no 15:30 outside the module", () => {
    expect(offenders(/15:30/)).toEqual([]);
  });
  it("is the only way the web reads the wall clock", () => {
    const web = walk(join(ROOT, "web/src")).filter((f) =>
      /new Date\(\)/.test(readFileSync(f, "utf8")),
    );
    expect(web.map((f) => relative(ROOT, f))).toEqual([]);
  });
  afterEach(() => setNow(null));
  it("writes no IST offset outside the module", () => {
    expect(offenders(/\+05:30|5\.5 ?\* ?3600|330 ?\* ?60/)).toEqual([]);
  });
});

describe("market clock: now", () => {
  it("reads the real time until a test sets it, then the set moment, until it is cleared", () => {
    expect(Math.abs(now().getTime() - Date.now())).toBeLessThan(1000);
    setNow(at("2026-12-04T10:00:00Z"));
    expect(now().toISOString()).toBe("2026-12-04T10:00:00.000Z");
    let t = 0;
    setNow(() => new Date(++t));
    expect(now().getTime()).toBe(1);
    expect(now().getTime()).toBe(2);
    setNow(null);
    expect(now().getTime()).toBeGreaterThan(1e12);
  });
});
