import { expect, it } from "vitest";
import { isCompany, isCompanyShare } from "./company";
import { noForecastReason } from "./noForecast";

const entry = (isin: string | undefined, facts?: { kind: string }) =>
  ({ head: isin ? { isin } : undefined, facts }) as never;

it("a stock is a company by its ISIN in master data, whether or not its facts are built", () => {
  expect(isCompanyShare("INE002A01018")).toBe(true);
  expect(isCompanyShare("ine002a01018")).toBe(true);
  expect(isCompanyShare("INF204KB14I2")).toBe(false);
  expect(isCompanyShare(undefined)).toBe(true); // unknown: nothing disappears by accident
  expect(isCompany(entry("INF204KB14I2"))).toBe(false); // an ETF with too little history has no facts yet
  expect(isCompany(entry("INE002A01018"))).toBe(true);
  expect(isCompany(entry("INE002A01018", { kind: "etf" }))).toBe(false);
  expect(isCompany(undefined)).toBe(true);
});

it("says it is not a company share by the same rule", () => {
  const t = (k: string) => k;
  expect(noForecastReason(entry("INF204KB14I2"), t)).toBe("stock.nv.share");
  expect(noForecastReason(entry("INE002A01018"), t)).toBe("stock.d.noCall");
});
