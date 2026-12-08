# Company figures without Yahoo: worked out from the filings, prices and actions already collected

Status: ticket #549 (items 2 and 3), tickets #535 and #536, 8 Dec 2026. Written in a cloud session whose proxy refuses every outside host (see "What was tried"), so nothing here was fetched live: the sources were checked against the repository's own recordings (`py/tests/fixtures/real`, recorded 5 Dec 2026 from the live sources) and against the earlier source-map and spike notes.

## Decision

Do not call Yahoo for company figures. Work them out from data the engine already holds:

| Figure | From | How |
|---|---|---|
| Market value | `results` (paid-up capital, face value) and `prices_raw` (last close) | close x (paid-up capital / face value) |
| Earnings per share, P/E | `results` (basic EPS) and the last close | four quarters in a row on one basis added; close over that |
| Book value, P/B | `results` (owners' equity, paid-up capital, face value) | close over (equity / shares) |
| Profit margin | `results` (profit, revenue) | four quarters' profit over their revenue |
| Operating margin | `results` (revenue, total expenses, finance costs) | (revenue - expenses + finance costs) over revenue, four quarters |
| Debt to equity | `results` (borrowings, equity) | borrowings over equity, in percent |
| 52-week range | `prices_raw` highs and lows, split-adjusted by `corporate_actions` | last 365 days |
| Dividend | `corporate_actions` | cash per share of the last year |
| Promoter share | `shareholding` | newest quarter |
| Sector | `master` (the Nifty list's industry) | as filed |
| Quarterly results | `results` | unchanged |

Verified on the recordings: for a large company the Sep 2026 consolidated filing gives paid-up capital 13,533 crore of Rs 10 shares (1,353.3 crore shares), owners' equity 9,44,404 crore, borrowings 3,84,952 crore, total expenses 3,00,041 crore and finance costs 8,481 crore; the four quarters to Sep 2026 add to Rs 60.68 a share. A bank's quarterly file has the share capital but no balance sheet and no total expenses, so a bank has market value, P/E, EPS and profit margin and no P/B or operating margin. A company whose share count changed in the year (a split, a bonus) gets no per-share figure (the same rule as the valuation's own history): withheld, not guessed.

Not available without a paid or keyed service, and so left empty: beta, a one-sentence company profile, and an industry finer than the Nifty list's. The stock page already leaves a figure it lacks out of the grid and names it on the "not in our data yet" line.

## What was tried

- **From this session's container:** `curl` to `www.nseindia.in`, `nsearchives.nseindia.in`, `query2.finance.yahoo.com` and a control host answered `CONNECT tunnel failed, response 403` from the session proxy. Every outside host is blocked here, so no source could be probed live, and the recorded runs below stand in.
- **Yahoo (`v7/quote`, `v10/quoteSummary`):** the 6 Dec spike (`yahoo-from-github-runners.md`) found it reachable and unthrottled over 175 calls; on 7 Dec runs 48005038731 and 48007265621 the crumb request answered HTTP 429 from runners. It is unofficial and keyless but not dependable from a runner, and the 429 is on the crumb, before any quote. A retry window or another crumb host would be a guess against an unpublished limit.
- **Exchange quote data first** (the ticket's order): NSE's per-symbol quote JSON (`/api/quote-equity`) needs the same cookie priming as every other NSE JSON call and is one call a stock a day; its fields (market cap, P/E, face value) are themselves derived from the same filings. The daily bhavcopy (`prices_nse`, already collected) has price, volume, delivery and trades but no share count. The PR bhavcopy file's `mcap` member (source map N3: market cap, issue size, face value for about 3,260 symbols in one 671 KB zip a day, no cookie) is the one whole-market exchange source of share counts; it is not collected today and nothing under `py/tests/fixtures/real` holds a recording of it, so it could not be verified, and it carries no earnings. The filings route needs nothing new fetched.
- **Filings (XBRL), the choice:** every quarterly Integrated Filing already read by the `results` Job carries `PaidUpValueOfEquityShareCapital` and `FaceValueOfEquityShareCapital` (every quarter) and, in the half-yearly filings, `EquityAttributableToOwnersOfParent`, `BorrowingsCurrent` and `BorrowingsNoncurrent`, plus `Expenses` and `FinanceCosts`. The exchange's own terms and rate limits are the ones the `results` Job already works under (`source-map.md` section 3); the change adds no request.

## The results first pass (#536)

The earlier estimate was 4 to 5 hours: per stock, one old-index call (1.1 s), one or two integrated-filing calls (1.1 s), and every XBRL file since 2012 at 0.1 s (about 135,000). The changes, none of which can be timed here:

- The old index (`corporates-financial-results`) takes `from_date` and `to_date` for the whole market (source map X1: windows of Feb 2016 and Feb 2020 answered 1,726 and 1,943 filings). It is now asked one month a call, 51 calls, instead of one call a stock (about 2,600 calls, 48 minutes), and its answers are held for the whole pass, not asked again by each batch of 50 stocks. **Not verified live:** the answer's shape for a range is taken from the source map and from the same index's per-stock answer; the recordings hold only per-stock answers, so the tests rebuild range answers from them (`tests/helpers.py: real_transport`). The first dispatch must be checked in the run summary (`earliest` for `x1`, coverage, stocks done).
- Quarters are read back six years and a bit (`HISTORY_DAYS = 2250`), not to 2012: the oldest quarter anything reads is the 24th (the valuation's own history needs 20 quarter ends of four quarters each). That is about 60,000 XBRL files, not 135,000.
- The integrated filing is still one or two calls a stock (24 rows over eight quarters at 20 a page). Asking it for the whole market by date range would be about 3,250 pages for two years, no cheaper; a page-size parameter would help and is not known. It stays per stock, about 95 minutes at 1.1 s.
- Estimate for a first pass: about 1 minute (old index) + 95 minutes (integrated filing) + 100 minutes (60,000 files at 0.1 s) = about 3.3 hours, against 4 to 5 and, before this change, a full history of more files. The workflow's boxes are now 190 and 200 minutes so a first pass is one run or two; progress is saved per batch of 50 stocks either way.
- KV writes: the stock sections are published once at the end of a run, so one or two runs for the first pass, not many.
