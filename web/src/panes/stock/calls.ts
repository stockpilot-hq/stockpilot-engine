// Which of a stock's calls the pane shows.
import type { CallLine } from "@stockpilot/contract";

/** The call to show: the newest day's, shortest horizon first. null when there is none. */
export function pickCall<T extends CallLine>(calls: T[]): T | null {
  const day = calls.reduce((m, c) => (c.made_on > m ? c.made_on : m), "");
  return (
    calls
      .filter((c) => c.made_on === day)
      // The same rule as the API's `currentCall`: NSE before BSE, then the shortest horizon.
      .sort(
        (a, b) =>
          (a.exchange === "NSE" ? 0 : 1) - (b.exchange === "NSE" ? 0 : 1) ||
          a.horizon_days - b.horizon_days,
      )[0] ?? null
  );
}
