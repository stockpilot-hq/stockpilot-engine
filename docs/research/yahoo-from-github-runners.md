# Yahoo from GitHub runners: reachable, no throttle in a 500-symbol sweep

Status: spike #453, 6 Dec 2026. One `ubuntu-latest` run (Azure, westus), run id 47627614448 on branch `v41/453`. The probe workflow is deleted in the same PR. All figures were measured in that run.

## Result

| Call | Requests | Status | p50 / p95 | 429 |
|---|---|---|---|---|
| Cookie (`finance.yahoo.com` page; `fc.yahoo.com` returns 404 but sets a cookie), then `v1/test/getcrumb` | 3 | 200 (crumb) | 150 ms to 720 ms | none |
| `v7/finance/quote`, 20 symbols a batch, 500 symbols (25 batches), no pause | 25 | all 200 | 298 / 334 ms | none |
| Same, 1 s between batches | 25 | all 200 | 306 / 332 ms | none |
| `v10/finance/quoteSummary` x50 (assetProfile, summaryDetail, defaultKeyStatistics, price, financialData), no pause | 50 | all 200 | 152 / 223 ms | none |
| Same, 1 s apart | 50 | all 200 | 150 / 207 ms | none |
| `v8/finance/chart` 15m, range 1d, x20, no pause | 20 | all 200 | 151 / 154 ms | none |
| `v7/finance/quote` without a crumb | 5 | all 401 | 146 ms | none |

- **Time to first throttle: not reached.** About 175 calls in about 3 minutes, half with no pause, produced no 429.
- A crumb is required for `v7/quote`; without it Yahoo answers 401. The cookie came from a `finance.yahoo.com` page load (`A3` set, no `A1`) and the crumb still worked.
- `v7/quote` returns market data, `bookValue`, `epsTrailingTwelveMonths`, `dividendRate`, `corporateActions` and analyst fields. All five quoteSummary modules came back. The 15-minute chart returned 25 points for the day.
- Not tested: repeat runs over days, other runner regions, sweeps above 500 symbols. One run is one sample; Yahoo publishes no limit.

## Decision (which uses are viable)

| Use | Verdict | Batch and pace |
|---|---|---|
| 15-minute quotes (#449) | Viable. | 20 symbols a batch, 1 s between batches, one crumb per run, retry once on 401 with a fresh crumb. |
| Daily fundamentals | Viable. | `v7/quote` for the whole universe, 20 a batch, 1 s pace: 2,600 stocks is 130 batches, about 2.5 minutes (extrapolated from a 500-symbol test, untested above 500; watch for throttling on the first full sweep). |
| Weekly fundamentals (quoteSummary) | Viable. | One symbol a call, 1 s pace. 2,600 stocks is about 45 minutes (extrapolated from a 500-symbol test, untested above 500; watch for throttling on the first full sweep); shard it if the run must be shorter. |

Guard rails for #436: stop the sweep on the first 429 and keep what arrived; fail loudly only when the share of missing stocks passes the Job's own limit. Yahoo is unofficial and can change without notice, so the source sits behind the port with a second adapter (ADR 0022 pattern).
