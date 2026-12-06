import { expect, it } from "vitest";
import { type CallLine, pickCall } from "./screens";

const line = (o: Partial<CallLine>): CallLine => ({
  made_on: "2026-11-27",
  exchange: "NSE",
  horizon_days: 63,
  verdict: "Hold",
  chance: 0.6,
  could_rise_to: null,
  sell_at_once_at: null,
  ...o,
});

it("picks the newest day's call, NSE before BSE, then the shortest horizon", () => {
  const old = line({ made_on: "2026-11-26" });
  const long = line({ horizon_days: 126 });
  const short = line({ horizon_days: 63 });
  const bse = line({ exchange: "BSE", horizon_days: 21 });
  expect(pickCall([old, long, short, bse])).toBe(short);
  expect(pickCall([line({ exchange: "BSE" })])?.exchange).toBe("BSE");
});

it("has no call to pick from none", () => {
  expect(pickCall([])).toBeNull();
});
