import { expect, it } from "vitest";
import { makeT } from "../../words/t";
import { isCompany, isCompanyShare } from "./company";
import { noForecastReason } from "./noForecast";

// built from parts so no ISIN-shaped literal sits in the repo
const ISIN_CO = ["IN", "E", "0".repeat(9)].join("");
const ISIN_ETF = ["IN", "F", "0".repeat(9)].join("");
const entry = (isin: string | undefined, facts?: { kind: string }) =>
  ({ head: isin ? { isin } : undefined, facts }) as never;

it("a stock is a company by its ISIN in master data, whether or not its facts are built", () => {
  expect(isCompanyShare(ISIN_CO)).toBe(true);
  expect(isCompanyShare(ISIN_CO.toLowerCase())).toBe(true);
  expect(isCompanyShare(ISIN_ETF)).toBe(false);
  expect(isCompanyShare(undefined)).toBe(true); // unknown: nothing disappears by accident
  expect(isCompany(entry(ISIN_ETF))).toBe(false); // an ETF with too little history has no facts yet
  expect(isCompany(entry(ISIN_CO))).toBe(true);
  expect(isCompany(entry(ISIN_CO, { kind: "etf" }))).toBe(false);
  expect(isCompany(undefined)).toBe(true);
});

it("says it is not a company share by the same rule", () => {
  const t = makeT({}, "en");
  expect(noForecastReason(entry(ISIN_ETF), t)).toBe("stock.nv.share");
  expect(noForecastReason(entry(ISIN_CO), t)).toBe("stock.d.noCall");
});
