# stockpilot

A stock co-pilot that tells the owners each trading day what to buy, sell or hold in one Zerodha account, and why.

## People

**Owners**:
The account holder and his father, treated as one investor with one profile. The father is the main reader.
_Avoid_: user, client, customer

**Profile**:
The owners' facts and preferences that shape advice: goals, risk, budget, target allocation, assets outside Zerodha.
_Avoid_: settings, config

## Market

**Universe**:
Every instrument stockpilot prices on a given day: stocks on any board (NSE main and SME, BSE-only) and ETFs (an **Instrument**; a fund is not priced, it has a NAV).
_Avoid_: index, coverage

**Liquidity floor**:
The minimum average daily traded value a stock needs to enter the full screen.
_Avoid_: volume filter

**Market health**:
The day's verdict on the whole market's trend and breadth, which sets how aggressive buy calls may be.
_Avoid_: regime, sentiment

**Screen**:
The code's ranking of the universe on quality, value, momentum and risk, relative to sector.
_Avoid_: filter, scan

**Candidate**:
A stock the screen ranks high enough to go to judgement.
_Avoid_: pick, idea

**Near miss**:
A candidate that judgement did not turn into a call, shown with the reason and what would change it.

## Judgement

**Brief**:
The self-contained set of facts handed to judgement for one run.
_Avoid_: prompt, context, packet

**Fact sheet**:
One stock's entry in the brief: precomputed numbers, flags and its base rate.

**Base rate**:
How often stocks with this setup, in this market health, beat the Nifty over the horizon in the backtest.
_Avoid_: prior, historical accuracy

**Probability**:
Judgement's estimate that a stock beats the Nifty over the horizon, adjusted from its base rate.
_Avoid_: confidence, score

**Runner**:
Whichever model performs judgement on a brief.
_Avoid_: agent, LLM, bot

**Skeptic**:
A second, independent judgement that tries to knock down a borderline call.
_Avoid_: reviewer, critic

**Call**:
A dated, logged recommendation on one stock or fund: buy, add, hold, trim, sell or switch, with probability, levels and reasons.
_Avoid_: signal, prediction, tip

**Model view**:
The model's own dated read of one stock, written when a trigger picks it (a verdict changed, a level crossed, a large story, new results or a filing, about to enter Ideas) under a daily cap, in `model_views`. Shown beside the mechanical call, scored apart, never moves rank or Ideas (ADR 0028).
_Avoid_: AI call, analyst call

**Two views**:
The mark on a stock whose newest Model view (read within 10 days) says a different word (buy, watch, avoid) from the one today's mechanical verdict reads as. It raises the stock on Today as its own group, or above the other calls of its group when it is already a call, and never changes the headline. The pane and the lists show both views side by side, each dated. The scorecard keeps the two apart (`call_scores`; a model view's id is `model:<symbol>:<day>`).
_Avoid_: disagreement flag, conflict

**Horizon**:
The period a call is judged over; positional, one to six months.

**Unproven**:
The label on calls until enough have been scored to judge the system.

**Track record**:
Every scored call and the system's hit rate and calibration. The owners see it; judgement never does.
_Avoid_: performance, history

**Job**:
One unit of work with a kind, payload, who asked, status (queued, running, done, failed), progress lines and a result summary. Every button and scheduled task is a Job; the page shows its progress. Replaces the v1 Request queue.
_Avoid_: task, request, ticket

**Job registry**:
`config/jobs.json`: one line per Job giving its group (`morning`), privacy class and environment (`models` when it needs the model token). The platform runs a Job or a whole group by name through the one run workflow and refuses a name that is not listed. A Job's name is its **kind**: the contract's `JobKind` is derived from these keys (the Job door refuses any other kind), so a kind needs no second list. Adding a Job is its module plus one line; a check fails when a module and its line do not match, or an AFTER names an unknown Job or forms a cycle (ADR 0026).

**Ask**:
(1) An owner's question about one stock, answered by the analyst. (2) One separate wish split out of a feedback message, with its original words, a plain line in English and Bengali, a tag and a status.
_Avoid_: query, request

**News buy**:
A buy call above the model's normal adjustment limits, allowed only when a filing or two or more sources confirm a high-impact event. Labelled and scored apart.
_Avoid_: news trade, headline buy

**Change feed**:
The per-person list of decision-relevant changes (call changed, chance moved 5 points or more, list entry or exit, level crossed, asked-for forecast ready) that drives yellow dots, the tab badge and the "What changed" strip.
_Avoid_: notifications, alerts

**Starting chance**:
The forecast's chance that a stock beats the Nifty, from a smoothed base rate of similar past setups and a calibrated model. The analyst moves it only within fixed limits and explains each move.
_Avoid_: prior, score

## Portfolio

**Holding**:
A security the account owns now: a stock, a fund unit or an RSU share.
_Avoid_: position, stock

**Lot**:
One purchase of a holding, with its date, quantity and cost. Tax is worked out per lot.
_Avoid_: tranche, buy

**Snapshot**:
The holdings as Zerodha reported them at one sync.

**Sync**:
A read of the account from Zerodha, started by an owner on the dashboard.
_Avoid_: login, refresh

**Trade feed**:
Trades learned from broker emails between syncs.

**Watchlist**:
The stocks the owners want watched, edited on the dashboard. Always analysed, whatever the screen says.

**Budget**:
The money the owners can invest in a calendar month. It resets monthly.
_Avoid_: cash, balance, funds

**Target allocation**:
The mix across asset classes and market caps the owners approved, against which gaps are measured.

## Operations

**Run**:
One execution of a scheduled job, archived with its brief, calls and dashboard.

**Request**:
(v1) A job an owner asked for from a dashboard button, queued in KV. In v2 this is a **Job**.

**Job start**:
A button press (Analyse, Refresh) or an Admin Try again makes the Worker dispatch the `run.yml` workflow with the Job's name and subject (`api/src/dispatch.ts`). There is no run queue, key or lock in the database (gone, v4.1 #451): a second press starts a second run, and the workflow's own concurrency group runs them one at a time. How a run ended reaches Admin through the Job's health report.
_Avoid_: queue, run key, job_runs, Job runtime

**Tick**:
(Gone, v3.2.) The Worker's 5-minute timer and its duties queue. The Worker runs no duty; a Job starts only by `workflow_dispatch`, by hand, from a button or from the Worker's cron (v4 #518, `api/src/cron.ts`), which only *dispatches* GitHub runs and does no work itself.

**Door**:
A signed endpoint on the Worker that something outside it talks to, with no sign-in: the Job health door (a Job's report of how it ended), the model gate, the screen-store door, the ingest door (kept records: the owner's trades) and the bench door. A request carries a signature made with a shared key.
_Avoid_: webhook, API key

**Owner data**:
What a person entered or the owner's documents gave: watchlist, not-now list, marks and their seen state, holdings, trades, broker syncs, documents, corporate actions, outside-India holdings, feedback, budgets, layout, settings. Kept; changed only by a plain one-step migration (ADR 0011).
_Avoid_: per-person data, user data

**Record**:
What was said on a day: calls and call scores (kept in the model store's history, one file per date, ADR 0024), fund calls of each night, model analyses, postmortems, nightly notes, news judgements, archived days, long-term marks, past orders. Kept like owner data; never rebuilt (ADR 0011).
_Avoid_: history (price history is a different kind)

**Published data**:
What a Job computes, published to the screen store and rebuilt by rerunning the Job. Never migrated: a migration that changes its shape just drops the old table. (ADR 0011).
_Avoid_: shared daily data, near-live data, dataset rows, dataset (a Job is its own registry line in `config/jobs.json`; there is no datasets registry)

**Controls**:
Flags and Job health. They live in KV, so a database outage cannot hide them (ADR 0011).

**Rerun**:
Running a Job again: dispatch `run.yml` for it (Admin's Try again, or by hand). The Job rebuilds what it publishes; nothing marks the earlier run as used up.

**Tracked stocks**:
The stocks the owners hold (the newest snapshot of each source) or watch, read through the Worker's signed `/api/ingest/tracked` (`platform/tracked.py`; symbols and ISINs only, no account, quantity or price). A Job that knows them keeps them out of every public record and log: the summary counts, never names. Unknown in a dry run or a local run.
_Avoid_: portfolio stocks, owned stocks

**Daily tier**:
The tier of a Model view read every day: a tracked stock or a top Idea. One word for both, so the public record never says which stocks are held or watched. Read before the tiers a trigger picks (`action`, `ideas`, `changed`) and before the run's cap cuts anything.
_Avoid_: priority tier, portfolio tier

**Recompute**:
The call of a Tracked stock made again in market hours when something moved since its last forecast: its price 2%, a story or filing tagged to it, its sector 2% or the Nifty 1.5% further than at its last recompute (`recompute` Job, `jobs/recompute/triggers.py`; at most 25 stocks a run). It runs the partial `stock_call` at the live price and writes each result as an **Overlay call**. A stock with no view keeps the morning's call.
_Avoid_: live call, intraday call, refresh (that is the News refresh)

**Overlay call**:
The `call.<SYMBOL>` Overlay: one recomputed call, as the stock pane reads `stock.call`, with `at`, the time of the quote. One KV write each; the pane lays it over its shard's call without a reload.
_Avoid_: live call

**Content check**:
What a run asks of the files it is about to publish, before any KV write (`platform/content_check.py`, spec #426, #510): no screen empty, no stock shard too big, enough Ideas and real verdicts, a tagged event today, price history and adjusted closes that hold up. It says in plain words what is wrong; a run that fails it publishes nothing, exits non-zero and leaves the last good data live.
_Avoid_: validation, smoke test (the live-site check is a separate "site is up" request)

**Dry run**:
A run (`run.yml` with `dry=true`, or `--dry`) on a local copy of the real store that runs the Jobs and the Content check but publishes nothing: no release, no KV, no D1 write, no runtime Job. Its summary says what a real run would have written (`KV writes N`), so a pull request that touches a morning Job is proven without spending quota.
_Avoid_: test run, preview run

**Limits**:
The free-tier daily allowances the build stays inside: Workers KV 1,000 writes and 100,000 reads, D1 5,000,000 rows read and 100,000 rows written, all reset at 00:00 UTC. Admin's Limits card shows today's use. The **Quota guard** holds a publish that would take KV writes past 90% of its limit; it reads the usage from Cloudflare's analytics, directly with the analytics token or through the Worker's signed `/api/ingest/kv-usage` (ADR 0020).
_Avoid_: quota (the guard's word for the hold), caps

**Vault**:
The encrypted copy of all private data, kept in the repo and opened with one password.

**Self-heal**:
The chain that turns a failure into a retry, an issue, an automated fix and an Approve button.

## Data and ranking (v3.3)

**Point-in-time**:
Stored with the date each fact became knowable, so any past day can be rebuilt as it was known (ADR 0012).
_Avoid_: as-of data, snapshot

**Source port**:
`Source` and `Policy` in `platform/job.py`: what a Job reads from outside and how politely. A source may need a `Session` (a cookie and a crumb: it signs in once and again after a 401) and a Policy may name a status that means "slow down" (`halt`, a 429): the first one stops the sweep and keeps what arrived. Adapters: the live transport and recorded fixtures (the test adapter).
_Avoid_: connector, scraper

**Fundamentals**:
A stock's market value, earnings per share, price-to-earnings, price-to-book, margins, debt, 52-week range, trailing dividend, promoter share and sector, worked out from the filings, prices, corporate actions and shareholding the engine already holds, one row per stock and figure with its source and the day it stands for (the `fundamentals` table, results group). Derived data, rebuilt whole each run: a figure that cannot be worked out is absent, never kept stale. An ETF has its 52-week range and a `kind` row only.
_Avoid_: financials, key stats

**Raw layer**:
Source files kept exactly as fetched, in bundles (ADR 0022).
_Avoid_: bronze, landing

**Raw store**:
The port that keeps and reads the raw layer: put a file, then flush; read by release and file name. Adapters: GitHub Releases and a local folder (ADR 0022).
_Avoid_: raw bucket

**Bundle**:
One zip of the raw files a leg fetched for one source-year, named by its content and listed in an index uploaded after it. Used only for the raw layer: the screen that holds a stock's sections is a Stock shard, never a bundle (ADR 0022).
_Avoid_: archive, chunk

**Model table**:
A parquet table derived from the raw layer, keyed by ISIN, that scores and forecasts read (ADR 0013).
_Avoid_: silver, feature store

**Screen payload**:
What a screen reads: one envelope per key (`market`), built by the Jobs that feed it from model tables and sent to the app only when its content hash changed; served by `GET /api/payload/:key` with an ETag (ADR 0013, ADR 0019).
_Avoid_: gold, view

**Stock payload**:
(Gone, v4.1 #429.) The old per-stock files of the dataset `payload_stock`. A stock's sections live in its Stock shard.
_Avoid_: stock file, chart file

**Stock shard**:
The screen `stock-NN` (`stock-NNN` from shard 100) that holds every section of the stocks whose symbol hashes to that number (crc32 modulo 192), with their calls of the last month. The stock pane reads its stock's shard once and picks the stock; it draws only the sections that exist (ADR 0020).
_Avoid_: stock bundle, chunk

**Screen store**:
The port that holds built Screen payloads by a key that includes the run, so a stored payload never changes. Adapters: Workers KV (live), D1 (fallback), in-memory (tests) (ADR 0020).
_Avoid_: cache, CDN

**Overlay**:
A small bundle of fast-changing data (latest prices, latest events, Analyse results) with its own pointer, which the client lays over a screen (ADR 0023).
_Avoid_: live layer, patch

**Stock ref**:
A stock named by its ISIN and, where a row was saved without one, by its symbol. One matcher joins them everywhere (ISIN first, then symbol): `stockIndex` in `contract/src/stocks/stockref.ts`, `StockIndex` in `py/stockpilot/stockref.py`.
_Avoid_: ticker match, symbol join

**Store key**:
The text a screen, pointer, overlay or stock shard is stored under. Every format is defined once in `contract/src/keys/keys.ts`; Python gets generated constants and a shared test vector proves both sides agree.

**Known-from**:
The date a fact became known to us. Every revisable row carries it, so a past day sees only what was known then (ADR 0024).
_Avoid_: as-of, valid-from

**Quarterly results**:
What a company filed with the exchange for one quarter (NSE's integrated financial filing): revenue, profit and basic earnings per share, consolidated before standalone and the latest revision over the original. The `results` Job keeps one row per stock and quarter and feeds the `results` section of the Stock payload.
_Avoid_: financials, earnings report

**Price-to-earnings**:
The close divided by the last four quarters' earnings per share added up; it needs four quarters in a row on one basis and a profit, and says "no figure" otherwise. The owners read it as how many years of this profit the price pays for.
_Avoid_: P/E ratio, multiple, valuation

**Promoter holding**:
The percent of a company held by its promoters and promoter group at a quarter end, from the exchange's quarterly shareholding filing (the `shareholding` Job, one row per stock and quarter, a revised filing replacing the original). The stock pane shows the last 8 quarters and the change on the quarter before. Pledge is not held.
_Avoid_: insider holding (that is Yahoo's `insiders_pct` in Facts), ownership

**Corporate action**:
A dividend, bonus, split, buy-back, rights issue or demerger NSE lists for a stock. The `corporate_actions` Job keeps one row per action (stock, ex-date and the exchange's subject), append-only with `known_from`: a changed record date appends a row, nothing is rewritten (ADR 0024). `amount` is a dividend's cash per share; `share_factor` is how many shares one becomes (bonus 1:1 gives 2, a split of face value 10 to 2 gives 5). Prices stay unadjusted; this table adjusts them on read (#454).
_Avoid_: split table, dividend history, corporate events

**With-dividend series**:
The chart's `tr` close: the split- and bonus-adjusted close with each dividend added back on its ex-date, ending on the real close, so it shows what holding the stock earned. Only a stock that paid a dividend has one. The content check also holds the adjusted series to a 40% daily-jump limit (a demerger or rights issue on the day explains one) and, when a run holds Yahoo's adjusted closes (`prices_yahoo`), to Yahoo's within 3%.
_Avoid_: total-return column, adj close

**Unmapped prices**:
The table `prices_unmapped`: price rows the prices Job could not give an ISIN (a delisted name nobody can place), kept in a side file with an empty ISIN instead of dropped (ADR 0012: delisted names are kept). A run fails when they are over 2% of its stock rows.
_Avoid_: orphan prices, dropped rows

**Master list**:
The table, built by one Job, that maps every alias of an instrument to its ISIN (ADR 0014). Each row has a **Kind** and a **Board**.
_Avoid_: symbol map, universe file

**Instrument**:
One row of the master list: a stock, an ETF, a fund or (in the vocabulary only; the list holds none yet) an index.
_Avoid_: security, scrip, asset

**Kind**:
What an instrument is: `stock`, `etf`, `fund` or `index`. Charts, calls and ranks cover stocks and ETFs; a fund has a NAV and its own screen. An ETF is a fund-issuer ISIN (INF...) the exchange prices as an ordinary series: it is on no list file, so its prices say it exists.
_Avoid_: type, class, category

**Board**:
Where a stock trades: `main` (NSE main board; also an NSE-listed ETF), `sme` (NSE Emerge, or BSE's SME groups M, MT, MS) or `bse` (a main-board stock only BSE lists). A fund has none. Search shows the board of an SME or BSE-only stock.
_Avoid_: segment, platform, exchange (the exchange a price came from is its own column)

**BSE fill**:
The merge rule of the prices Job (ADR 0024): NSE's row wins for a stock and day both exchanges priced, and BSE's row stays only when NSE has none for that day (the same ISIN, or the stock's NSE symbol, which survives a face-value split's new ISIN). Every price row carries its `exchange`. A BSE-only stock is priced from BSE alone.
_Avoid_: fallback price, second source

**Family**:
One of nine groups of related methods (for example momentum or quality). Families vote equally in the rank (ADR 0016).
_Avoid_: factor group, bucket

**Shadow rank**:
A rank from methods that lack evidence grade. Run and scored, never counted in the real rank (ADR 0016).
_Avoid_: experimental rank

**Red flag**:
A rare, code-computed warning (at most 10% of the universe) that only caps a stock's rank (ADR 0016).
_Avoid_: alert, warning

**Event**:
One public happening that can move a stock: a news story or an exchange filing, one row in the append-only `events` table, listing every source that told it (ADR 0025), kept forever (ADR 0027), with a source kind (filing, wire, blog) and a region (india, world). Shown as news of the day and never counted as a flag (ADR 0016).
_Avoid_: spike, alert

**News score**:
How high a story ranks: source weight (filing 3, wire 2, blog 1) x closeness (holding 4, watchlist 3, sector 2, else 1) x fade x the number of sources that told it. The Job publishes weight, agreement and fade; the browser adds closeness, because Jobs never see owner data. Fade halves in 12 hours; a large story close to a holding or watched stock fades in a straight line over 7 days. A story that touches only a sector carries a grey mark and no direction.
_Avoid_: importance, relevance

**News archive**:
Every kept news story, browsable by day and by stock. By day: one Overlay per day that holds news (`news.<day>`, every story of the day, faded as at the day's end so a finished day never changes) and one listing the days (`news-days`); a day is written again only when its stories change. By stock: the stock pane's `news` section keeps up to 40 stories of 180 days, the newest ten shown and the rest behind "Older stories". Shown as Market's Past news.
_Avoid_: news log

**News refresh**:
The 15-minute run of the `events` and `news_tag` Jobs in market hours (`news.yml`, 09:30 to 15:15 IST, weekdays). It fetches the feeds again, tags only stories not yet tagged (at most 40 a run), and writes the `news-latest` Overlay (Market's news section as it stands, with `ranked_at`, the time Market & News shows as "Updated") through the signed door when a story arrived. It writes no screen and no run pointer, and keeps no raw file.
_Avoid_: news tick, news poll

**Live prices**:
The 15-minute run of the `quotes` Job in market hours (`quotes.yml`, 09:35 to 15:20 IST, weekdays). It asks Yahoo for a delayed quote of every listed NSE stock (20 a call, one call a second) and writes the `prices` Overlay, with `at` (the time of the newest quote), through the signed door when a quote changed. A row or pane shows a quote only while it is fresh (`QUOTE_FRESH_MINUTES`, 40) and labels it "about 15 minutes delayed" with its time; a stale quote is dropped and the screen shows the last close with its date. A list page says delayed only when a row shows a live quote. If Yahoo throttles the sweep the run keeps the quotes it got and its summary says how many were skipped; if no quote comes back the run fails and writes nothing, so the last good quotes stay and age out the same way. BSE-only stocks are not quoted.
_Avoid_: tick, price poll, real-time prices

**Crossing mark**:
The yellow dot, with "Now above/below ₹X: our view moves up/down", on a stock whose live quote has reached the call's `up_at` or `down_at` (the price at which the verdict moves one step). The browser decides it (`crossing` in `web/src/panekit/crossing.ts`) from the prices Overlay and the levels the row or the stock's call carries; a close never marks, only a live quote. Ideas rows have no call, so no levels. Not a Change feed entry: nothing is stored.
_Avoid_: alert, breakout flag

**Neighbour**:
A stock linked to another by the same industry, by prices that move together, or by being held by the same funds or index. Each link has a strength. An Event on one stock flags its Neighbours as possibly affected.
_Avoid_: peer, comp

**Scorecard**:
The dated results of every call and prediction against what happened; the only basis for changing weights or letting the LLM move rank (ADR 0015, 0016).
_Avoid_: backtest, leaderboard

## Funds

**Fund call**:
The weekly verdict on one held mutual fund: Keep, Add, Stop adding, Switch or Review. Never a sell order; nothing is placed.
_Avoid_: fund verdict, fund rating

**Switch (fund)**:
Selling a held fund and buying another fund in the same category. Only called when the line shows the tax, the exit load and the yearly cost saved.
_Avoid_: rebalance, churn

**Fund base rate**:
How often a fund in a given quartile of its group over 3 years stayed above its category's middle fund over the next 12 months, measured on the AMFI NAVs held, with its sample size and the average yearly cost of those funds. Absent when history is too short.
_Avoid_: persistence, hit rate

**Category middle**:
The median 12-month (or window) return of the Direct plan, Growth option funds in one AMFI category.
_Avoid_: benchmark, peer average

**SIP schedule**:
The monthly amount and day of a fund's systematic investment, read from past buys in the trades table. Absent when no pattern is found; then no amount is suggested.
_Avoid_: mandate

