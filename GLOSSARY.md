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

**Market clock**:
The one module that knows India's offset, the exchange's open and close, and which days trade: the close time of a day, the last market day, N market days back, and market hours, all from an injected now. A plain day given as a dataset's time means that day's close. Weekdays trade; exchange holidays go here when they are known.
_Avoid_: IST helper, trading calendar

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
_Avoid_: pick

**Near miss**:
A candidate that judgement did not turn into a call, shown with the reason and what would change it.

## Judgement

**Brief**:
The self-contained set of facts handed to judgement for one run.
_Avoid_: prompt, context, packet

**Shown call**:
The one call a stock shows on every screen, made by the contract from the stock's call and the portfolio rule: the word (the rule's Sell, Trim or Buy where one acts on the stock, else the call's own), its chip, the held variant of a Hold, and whether there is a view at all. It has one list of words, and "No view yet" (or "Too thinly traded to forecast") for a stock with none; no screen keeps its own mapping.
_Avoid_: verdict mapping, call chip

**List row**:
The row every list draws for a stock (name, call word and chip, chance, price, day move, delivery, rank), made by one adapter from any contract stock shape (the shared list's row, a Today call, an idea, a news quote). Its call word is the Shown call's; no list builds a row by hand.
_Avoid_: stock row builder, row view

**Words**:
Every fixed sentence the app shows, one file per area in English and Bengali (`web/src/words/`), read through `t(key, values)`. `t` takes typed values (money, percent, signed percent, count, number, day, time, day and time) and writes them in the current language: the minus sign, digits, month names, lakh and crore. A word's placeholders (`{n:count}`) become a generated key type, so a missing or misspelt key or value fails the type check. No pane formats a number or fills a template itself.
_Avoid_: translations, strings, i18n

**Base rate**:
How often stocks with this setup, in this market health, beat the Nifty over the horizon in the backtest.
_Avoid_: prior, historical accuracy

**Probability**:
Judgement's estimate that a stock beats the Nifty over the horizon, adjusted from its base rate.
_Avoid_: confidence, score

**Runner**:
Whichever model performs judgement on a brief.
_Avoid_: agent, LLM, bot

**Call**:
A dated, logged recommendation on one stock or fund: buy, add, hold, trim, sell or switch, with probability, levels and reasons.
_Avoid_: signal, prediction, tip

**Reasons**:
The short English and Bengali sentences the model writes for the **Forecast** of one stock, from its score and facts, in `model_reasons`. Every number in them must be a number in the facts; an answer citing another is rejected. The model has no call or chance of its own (ADR 0032). What the model said before that stays in `model_views` as a record.
_Avoid_: AI call, analyst call, model view

**Horizon**:
The period a call is judged over; positional, one to six months.

**Track record**:
Every scored call with its hit share, its average excess over the Nifty 50 TRI and its reliability table (the chance told against how often it happened), shown on the record screen from the **Live scorer**'s real scores. A result is called "too early" under 30 scored calls and "a lean" under 100. The owners see it; judgement never does.
_Avoid_: performance, history

**Live scorer**:
The Job that, once a call's window ends (3 months, and 1 month), writes its score once: hit (the stock's total return beat the Nifty 50 TRI's), excess return over the TRI, and Brier against the base rate for the window the chance was told for. Exactly one score per call and window, none twice on a rerun. Scores are records kept in the calls history (`call_scores`, ADR 0024), never wiped when derived data is rebuilt. The TRI is `data/nifty50_tri.csv`, carried past its last day from `index_levels`.
_Avoid_: backtest, scoring run

**Job**:
One unit of work with a kind, a subject when it has one, and a result summary, run by the one platform runner whether it fetches sources (a table Job), builds screens (a derived view) or acts on demand (Analyse, Documents, Feeds). Every button and scheduled task is a Job; its health report tells Admin how it ended. A Job stopped by its time box is reported failed and can then write nothing: no watermark, no table, no screen. Replaces the v1 Request queue.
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

**Watchlist**:
The stocks the owners want watched, edited on the dashboard. Always analysed, whatever the screen says.

**Owner marks**:
What the owner has marked on a stock: a star, a snooze ("Hide for 30 days"), a hold, or "Never show". They are fields of the owner data, kept in the database, and one web module reads and writes them; a write shows at once and is taken back with a notice if it fails.
_Avoid_: flags, watch store

**Budget**:
The money the owners can invest in a calendar month. It resets monthly.
_Avoid_: cash, balance, funds

**Target allocation**:
The mix across asset classes and market caps the owners approved, against which gaps are measured.

## Operations

**Run**:
One execution of a scheduled job, archived with its brief, calls and dashboard.

**Job start**:
A button press (Refresh) or an Admin Try again makes the Worker dispatch the `run.yml` workflow with the Job's name and subject (`api/src/dispatch.ts`). There is no run queue, key or lock in the database (gone, v4.1 #451): a second press starts a second run, and the workflow's own concurrency group runs them one at a time. How a run ended reaches Admin through the Job's health report.
_Avoid_: queue, run key, job_runs, Job runtime, runtime Job

**Door**:
A signed endpoint on the Worker that something outside it talks to, with no sign-in: the Job health door (a Job's report of how it ended), the model gate, the screen-store door, the ingest door (kept records: the owner's trades) and the bench door. A request carries a signature made with a shared key.
_Avoid_: webhook, API key

**Owner data**:
What a person entered or the owner's documents gave: watchlist, not-now list, marks and their seen state, holdings, trades, broker syncs, documents, corporate actions, outside-India holdings, feedback, budgets, layout, settings. Kept; changed only by a plain one-step migration (ADR 0011).
_Avoid_: per-person data, user data

**Record**:
What was said on a day: calls and call scores (kept in the model store's history, one file per date, ADR 0024), fund calls of each night, model analyses, postmortems, news judgements, long-term marks. Kept like owner data; never rebuilt (ADR 0011).
_Avoid_: history (price history is a different kind)

**Published data**:
What a Job computes, published to the screen store and rebuilt by rerunning the Job. Never migrated: a migration that changes its shape just drops the old table. (ADR 0011).
_Avoid_: shared daily data, near-live data, dataset rows, dataset (a Job is its own registry line in `config/jobs.json`; there is no datasets registry)

**Controls**:
Flags only. They live in KV, so a database outage cannot hide them (ADR 0011). Job health is not a control: it is one row per run in the health table (`run_health`, keyed by kind, name and run; kind `job` or `source`), pruned past 30 days by the morning run. Both read through one KV helper type, the screen store's.

**Rerun**:
Running a Job again: dispatch `run.yml` for it (Admin's Try again, or by hand). The Job rebuilds what it publishes; nothing marks the earlier run as used up.

**Tracked stocks**:
The stocks the owners hold (the newest snapshot of each source) or watch, read through the Worker's signed `/api/ingest/tracked` (`platform/tracked.py`; symbols and ISINs only, no account, quantity or price). A Job that knows them keeps them out of every public record and log: the summary counts, never names. Unknown in a dry run or a local run.
_Avoid_: portfolio stocks, owned stocks

**Overlay call**:
The `calls` Overlay: every call recomputed on the day, keyed by stock symbol (no Job writes it since the Forecast replaced `recompute`; the readers stay until the next cleanup), each as the stock pane reads `stock.call`, with `at`, the time of the quote. One KV write a run, whatever the number of stocks; the pane lays its stock's entry over its shard's call without a reload.
_Avoid_: live call

**Content check**:
What a run asks of the files it is about to publish, before any KV write (`platform/content_check.py`, spec #426, #510): no screen empty, no stock shard too big, enough Ideas and real verdicts, a tagged event today, price history and adjusted closes that hold up. It says in plain words what is wrong; a run that fails it publishes nothing, exits non-zero and leaves the last good data live.
_Avoid_: validation, smoke test (the live-site check is a separate "site is up" request)

**Dry run**:
A run (`run.yml` with `dry=true`, or `--dry`) on a local copy of the real store that runs the Jobs and the Content check but publishes nothing: no release, no KV, no D1 write, no on-demand Job. Its summary says what a real run would have written (`KV writes N`), so a pull request that touches a morning Job is proven without spending quota.
_Avoid_: test run, preview run

**Write door**:
The Worker's screen-store put route, the only code that writes Workers KV (screens, pointers, overlays, flags, run requests). It counts the writes that land per quota day and key kind in D1 (`kv_writes`) and holds low-priority kinds as the day fills: news archive past 50%, recomputed calls past 70%, stock shards and other screens past 85%; the run pointer, Today, the every-stock bundle, flags and run requests are always written. A held put is an answer (`{"refused", "kind"}`), not an error: the Job counts it and reports amber with "N writes held" (ADR 0029).
_Avoid_: quota guard, ledger, publish gate (the Content check is the other gate)

**Limits**:
The free-tier daily allowances the build stays inside: Workers KV 1,000 writes and 100,000 reads, D1 5,000,000 rows read and 100,000 rows written, all reset at 00:00 UTC. Admin's Limits card shows today's use; its KV writes are the **Write door**'s own count, with the share by key kind, and the other meters come from Cloudflare's analytics.
_Avoid_: quota, caps

## Data and ranking (v3.3)

**Point-in-time**:
Stored with the date each fact became knowable, so any past day can be rebuilt as it was known (ADR 0012).
_Avoid_: as-of data, snapshot

**Source port**:
`Source` and `Policy` in `platform/job.py`: what a Job reads from outside and how politely. A Job names its sources through a port and sees only what a **Source adapter** gives it: it names no host, address or cutover date. A source may need a `Session` (a cookie and a crumb: it signs in once and again after a 401) and a Policy may name a status that means "slow down" (`halt`, a 429): the first one stops the sweep and keeps what arrived. Adapters: the source adapters over the live transport, and the recorded fixtures (the test adapter).
_Avoid_: connector, scraper

**Outbound call**:
`Client` in `platform/client.py`: the one way an outside request leaves the program. A request (method, address, headers, body, source name) in; an answer or a typed failure (`Missing`, `Refused`) out. It owns per-source pacing, jittered backoff, Retry-After and rate-limit reset headers, the breaker, retries of 5xx, resets and cut-off bodies, one re-sign-in after a 401, a sweep that a slow-down status stops while keeping what arrived, and the one browser identity (`BROWSER_AGENT`). Transports (plain, browser TLS, replay, record, fake) plug in underneath.
_Avoid_: HTTP helper, fetcher

**Source adapter**:
One per outside source, in `py/stockpilot/sources/` (ADR 0030). It sits on the **Outbound call** and owns the source's addresses, cutovers, holiday, weekend and "not published yet" rules, the check that an HTML page is not a file, and the parsing of every field. A read answers typed rows or **Absent**, **Refused** or **Changed**; a Job never sees HTTP. The NSE archives adapter (`py/stockpilot/sources/nse_archives.py`) is the first: `NseArchives` reads through a `Client`, and its `*_items` and `*_rows` serve the Jobs on the platform runner.
_Avoid_: connector, scraper, fetcher

**Absent / Refused / Changed**:
The three answers a **Source adapter** gives besides rows (`py/stockpilot/sources/outcome.py`). **Absent**: the source has nothing for the ask and that is normal (a holiday, a weekend, a day before the file existed, today before the evening). **Refused(reason)**: it would not answer after every retry (an HTTP error, an HTML page where a file belongs, a slow-down); another run may get it. **Changed(what)**: it answered in a shape the adapter does not know (a column renamed, a file no longer a zip); `what` names the difference, and the Job's run fails.
_Avoid_: missing, failed, error

**Source health**:
One row per outside source per run (`py/stockpilot/platform/source_health.py`), kept in the health table with kind `source` (ADR 0030) and sent once a run with the Job summaries: no KV write. A row counts the run's asks as answered, **Absent**, **Refused** and **Changed** (with what changed), and carries the open issue number when there is one. Admin reads the last days of rows (`adminSources`): last good answer, today's coverage, refusals by day over 7 days, the last **Changed**. Red: **Changed** in the latest run, or no good answer for twice the source's interval (a trading day; 15 minutes in market hours for quotes and news; a run for the raw store). Amber: a Job that reads it ran below its **coverage threshold**, or refusals fell on 2 of the last 7 days.

**Coverage threshold**:
Declared per Job in the registry (`coverage` in `config/jobs.json`): the share of its asks a run must get answered, **Absent** counting as answered. A Job below it is partial (amber), never ok. Prices and quotes are also judged on the share of the market's stocks they cover (`STOCK_COVERAGE`). The content check separately fails a run whose screens say "No view yet" for every stock.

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
One zip of the raw files a leg fetched for one source-year, named by its content and listed in an index uploaded after it. Used only for the raw layer, apart from the screen the **Every-stock bundle** names (ADR 0022).
_Avoid_: archive, chunk

**Model table**:
A parquet table derived from the raw layer, keyed by ISIN, that scores and forecasts read (ADR 0013).
_Avoid_: silver, feature store

**Screen payload**:
What a screen reads: one envelope per key (`market`, `today`, `stock-NN`, `bundle`), built by the Jobs that feed it from model tables and sent to the app only when its content hash changed; read through the run pointer at the run that holds it (ADR 0013, ADR 0019, ADR 0020).
_Avoid_: gold, view

**Screen reading**:
The web kit's one way to read a Screen payload or a route: a hook by screen name, a hook by route and one to refresh either, each giving the data with its state (loading, updating, stale or failed). It owns every cache key, so readers of one screen share one request and one refresh updates them all; a failed refresh keeps the last answer and shows stale.
_Avoid_: pane query, fetch hook

**Price reader**:
The one in-process module (`py/stockpilot/platform/price_reader.py`) that works out a stock's price on a day from the `prices_raw` **Model table**, with two answers: daily bars over a window, and the latest close with the previous close. Its rules: the best series wins, one row per stock per day; an empty exchange previous close is the previous trading day's close; it sizes its own read window. SME and BSE-only stocks are priced like any other.
_Avoid_: price helper, quote service

**Forecast**:
The one code-driven score for every stock that clears the liquidity floor (`py/stockpilot/forecast/__init__.py`): the universe on a date and the model tables in (through the **Stock panel**), one row per stock out with its score, verdict, chance, each **Factor family**'s contribution and the facts behind them. Its chance is the score's percentile through a ten-bin calibration fitted only on out-of-sample predictions, and that reliability table is published; the verdict word keeps today's lines on the chance. A stock below the floor has no score, chance or view ("Too thinly traded to forecast"). It replaced the rank and `stock_call` when its **Replay** was not lower than the rank's on the main measure (ADR 0032); the `forecast` Job publishes it (`py/stockpilot/jobs/forecast/__init__.py`) from the families that count and the calibration in `data/forecast_fit.json`, which `python -m stockpilot.forecast --write-fit` writes from **Real local history**. Its verdict and chance go in the every-stock bundle, its score, contributions and facts in the stock shard.
_Avoid_: prediction, model call

**Ideas**:
The **Forecast**'s top 25 stocks the owner does not hold, best first, each with one plain sentence. SME-board and surveillance-listed stocks are never Ideas; a watchlist stock may be, marked. The Forecast Job publishes the top candidates for everyone (`tradeable` in `py/stockpilot/jobs/forecast/__init__.py`), because public Jobs never see holdings; the browser takes the held ones out and shows the first 25 left (`ideasFor`).
_Avoid_: picks, worth following

**Replay**:
The one past-data test (`py/stockpilot/replay/__init__.py`): a forecast configuration and a date range in, the measure out, over **Real local history**. Each day's universe is built from that day's prices, so a stock that later delists stays in it and is booked to its last price; returns are total return on both sides (dividends added back, the index side the Nifty 50 TRI); a stock locked at its circuit limit (high = low = close, a move of 1.9% or more) takes no fill that day; a read of a revisable table sees only what was filed by the day. Windows are expanding walk-forward by year with a 63-day purge and a 5-day embargo before each test year. The measure, by year: the top 25's mean excess return over the TRI at 63 trading days (main) and 21 (shown), hit share, rank IC, ten reliability bins, turnover, and the share of stocks with no known sector (Unclassified, taken against the whole market).
_Avoid_: backtest, simulation

**Real local history**:
The `model` and `history-prices` releases copied into one folder outside git (`python -m stockpilot.platform.real_history`), read as a local release folder by the model store port. Prices before 2013 come from `history-prices` joined to ISINs and written beside `prices_raw`; with `data/nifty50_tri.csv` it is all the real data the Replay and the factor families read, through the stock panel and the **Price reader**. It reports what it holds and every gap (years, exchanges, the index span, dated master coverage) and never fills one; a missing folder stops past-data work. The made-up local database is never read by it.
_Avoid_: local seed, history cache

**Stock panel**:
The one in-process module (`py/stockpilot/platform/stock_panel/__init__.py`) over the **Model tables** that every Job and the content check ask about stocks, built on the **Price reader**. It owns split and bonus adjustment from the corporate actions table (ADR 0024), one row per stock per day, the liquidity floor, the stock lookups by ISIN and by symbol, and every stock's adjusted close as one days-by-stocks matrix beside the Nifty 50. Matching a **Stock ref** stays with `StockIndex`. No Job imports another Job for any of these, so a rule such as the rank runs on a small panel built in memory.
_Avoid_: stock library, price helper

**Stock shard**:
The screen `stock-NN` (`stock-NNN` from shard 100) that holds the slow content of the stocks whose symbol hashes to that number (crc32 modulo 192): facts, results, risks, history and the rest of every section, but not the head's price or the call's word and chance, which are the **Every-stock bundle**'s. A price-only day rewrites no shard. The stock pane reads its stock's shard once, joins its line of the bundle by stock id, and draws only the sections that exist (ADR 0020, ADR 0029).
_Avoid_: chunk

**Every-stock bundle**:
The screen `bundle`, written once a run: one line per stock with its last close, the close before, the delivery share, the price day, and the call's word, chance and day. The stock pane and every list row read it and join by stock id, so a stock shows one price, one call and one chance. Written always, up to the hard limit, by the **Write door** (ADR 0029).
_Avoid_: stock bundle, prices screen

**Screen store**:
The port that holds built Screen payloads by a key that includes the run, so a stored payload never changes. Adapters: Workers KV (live), D1 (fallback), in-memory (tests) (ADR 0020).
_Avoid_: cache, CDN

**Overlay**:
A small bundle of fast-changing data (latest prices, latest events) with its own pointer, which the client lays over a screen (ADR 0023).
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
What a company filed with the exchange for one quarter (NSE's integrated financial filing): revenue, profit and basic earnings per share, consolidated before standalone and the latest revision over the original. The `results` Job keeps one row per stock and quarter and feeds the `results` section of the Stock shard.
_Avoid_: financials, earnings report

**Price-to-earnings**:
The close divided by the last four quarters' earnings per share added up; it needs four quarters in a row on one basis and a profit, and says "no figure" otherwise. The owners read it as how many years of this profit the price pays for.
_Avoid_: P/E ratio, multiple, valuation

**Promoter holding**:
The percent of a company held by its promoters and promoter group at a quarter end, from the exchange's quarterly shareholding filing (the `shareholding` Job, one row per stock and quarter, a revised filing replacing the original). The stock pane shows the last 8 quarters and the change on the quarter before. Pledge is not held (the `pledge` table the Forecast's red flag reads has no Job yet).
_Avoid_: insider holding (that is Yahoo's `insiders_pct` in Facts), ownership

**Corporate action**:
A dividend, bonus, split, buy-back, rights issue or demerger NSE lists for a stock. The `corporate_actions` Job keeps one row per action (stock, ex-date and the exchange's subject), append-only with `known_from`: a changed record date appends a row, nothing is rewritten (ADR 0024). `amount` is a dividend's cash per share; `share_factor` is how many shares one becomes (bonus 1:1 gives 2, a split of face value 10 to 2 gives 5). Prices stay unadjusted; this table adjusts them on read (#454).
_Avoid_: split table, dividend history, corporate events

**With-dividend series**:
The chart's `tr` close: the split- and bonus-adjusted close with each dividend added back on its ex-date, ending on the real close, so it shows what holding the stock earned. Only a stock that paid a dividend has one. The content check also holds the adjusted series to a 40% daily-jump limit (a demerger or rights issue on the day explains one) and, when a run holds Yahoo's adjusted closes (`prices_yahoo`), to Yahoo's within 3%.
_Avoid_: total-return column, adj close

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

**Factor family**:
A group of related methods that turns stocks and a date into a score per stock, plus the facts behind it, reading only what was known on that date. Each score is a percentile inside the stock's own sector; the **Forecast** is their equal-weighted mean over the families that count. A family counts only after it passed the pass rule (`py/stockpilot/forecast/pass_rule.py`, run over the **Replay**): adding it raises the top 25's mean 3-month excess return over the TRI and that excess is positive in at least half the test years; otherwise it goes to the **Shadow rank** with its scores kept. Today's ten (momentum, which is each of the 12-1 and 6-1 returns divided by volatility, low volatility, near high, sector leader, sector tide, market mood, earnings drift, which is the 3-day abnormal return from each results filing's filed-on day, `py/stockpilot/forecast/drift.py`, earnings surprise, which is a quarter's EPS change on the same quarter a year before over the deviation of the past such changes, read from the day after its filed-on day, `py/stockpilot/forecast/surprise.py`, quality, which is return on equity, debt to equity (financials skip it) and EPS stability, `py/stockpilot/forecast/quality.py`, and value, which is the earnings, book, sales and dividend yields and counts only alongside quality, `py/stockpilot/forecast/value.py`) are in `py/stockpilot/forecast/families.py`, each with its decision in `Family.counts`. A family that needs filings is judged by `pass_rule.judge` against the families already counting, on the years the filings cover.
_Avoid_: family, factor group, bucket

**Challenger**:
The LightGBM model (`py/stockpilot/forecast/challenger.py`) fitted on the same **Factor family** scores as the **Forecast**'s average, walk-forward on the **Replay**'s windows, and measured beside it over the same tape (`python -m stockpilot.forecast`). It is a shadow until `decide` finds a win on whole years nothing was chosen on (a higher mean 63-day excess, higher in most of those years, above zero in at least half); then the registry's `forecast` entry in `config/jobs.json` takes `"score": "lightgbm"`, the one switch, and the `forecast` Job reads `data/forecast_challenger.json` (the model and its out-of-sample calibration) in place of the average.
_Avoid_: ML model, second model

**Shadow rank**:
A rank from the **Factor families** that do not count: ones that failed the pass rule, or are shadow-only (`Family.shadow_only`: promoter holding change, `py/stockpilot/forecast/holdings.py`, and delivery %, the mean of the last 20 days' delivery share, `py/stockpilot/forecast/delivery.py`; never judged, never counted, even if flagged to). Run and scored, their scores kept, never counted in the **Forecast** (ADR 0016); a family can be re-tested and move back.
_Avoid_: experimental rank

**Red flag**:
A rare, code-computed warning (at most 10% of the universe) that only caps a stock's rank (ADR 0016). Five: thin, surveillance, pledge (a quarter or more of the promoters' holding pledged, read from the `pledge` table, which no Job fills yet: the exchange's pledge feed names a company only and keeps no history, so the cap has never fired on real data and its Replay effect is unmeasured), volume and delivery. A pledged stock holds place 100 or lower, so it never reaches Ideas.
_Avoid_: alert, warning

**Event**:
One public happening that can move a stock: a news story or an exchange filing, one row in the append-only `events` table, listing every source that told it (ADR 0025), kept forever (ADR 0027), with a source kind (filing, wire, blog) and a region (india, world). Shown as news of the day and never counted as a flag (ADR 0016).
_Avoid_: spike, alert

**News archive**:
Every kept news story, browsable by day and by stock. By day: one Overlay per month that holds news (`news.<YYYY-MM>`, its days newest first, each with every story of the day, faded as at the day's end so a finished day never changes) and one listing the days (`news-days`); a month is written again only when its stories change, so a catch-up over a long archive costs one write a month (ADR 0029). By stock: the stock pane's `news` section keeps up to 40 stories of 180 days, the newest ten shown and the rest behind "Older stories". Shown as Market's Past news.
_Avoid_: news log

**News refresh**:
The 15-minute run of the `events` and `news_tag` Jobs in market hours (`news.yml`, 09:30 to 15:15 IST, weekdays). It fetches the feeds again, tags only stories not yet tagged (at most 40 a run), and writes the `news-latest` Overlay (Market's news section as it stands, with `ranked_at`, the time News shows as "Updated") through the signed door when a story arrived. It writes no screen and no run pointer, and keeps no raw file.
_Avoid_: news tick, news poll

**Live prices**:
The 15-minute run of the `quotes` Job in market hours (`quotes.yml`, 09:35 to 15:20 IST, weekdays). It asks Yahoo for a delayed quote of every listed NSE stock (20 a call, one call a second) and writes the `prices` Overlay, with `at` (the time of the newest quote), through the signed door when a quote changed. A screen shows a quote only through **Live price**, which drops it once it is stale (`QUOTE_FRESH_MINUTES`, 40) and shows the last close with its date. A list page says delayed only when a row shows a live quote. If Yahoo throttles the sweep the run keeps the quotes it got and its summary says how many were skipped; if no quote comes back the run fails and writes nothing, so the last good quotes stay and age out the same way. BSE-only stocks are not quoted.
_Avoid_: tick, price poll, real-time prices

**Live price**:
The price a stock shows, and whether it is live: one decision for every screen (`useLivePrice` for a stock, `useLiveRows` for a list, in `web/src/panekit/livePrice.ts`). It starts from the every-stock bundle's close, call and chance, lays the `prices` Overlay over the close while the quote is fresh and a call recomputed today (the `calls` Overlay) over the call, and returns the price, the day move, the day or live time it is of (labelled "about 15 minutes delayed" with its time when live) and the Crossing mark. The stock head, numbers and chart, every list row and every News card read it, so one stock shows one price at one moment; it is the only reader of the `prices` Overlay.
_Avoid_: quote field, price now

**Crossing mark**:
The yellow dot, with "Now above/below ₹X: our view moves up/down", on a stock whose live quote has reached the call's `up_at` or `down_at` (the price at which the verdict moves one step). **Live price** decides it, from the live quote and the levels the row or the stock's call carries (the recomputed call's where the calls Overlay holds one); a close never marks, only a live quote. Ideas rows have no call, so no levels. Not a Change feed entry: nothing is stored.
_Avoid_: alert, breakout flag

**Neighbour**:
A stock linked to another by the same industry, by prices that move together, or by being held by the same funds or index. Each link has a strength. An Event on one stock flags its Neighbours as possibly affected.
_Avoid_: peer, comp

**Scorecard**:
The reader of the calls history that gives every past call, newest first, with the scores the **Live scorer** has written for it (one per window that has ended). The dated results of every call and prediction against what happened; the only basis for changing weights or letting the LLM move rank (ADR 0015, 0016).
_Avoid_: backtest, leaderboard

## Funds

**Fund call**:
The weekly verdict on one held mutual fund: Keep, Add, Stop adding, Switch or Review. Never a sell order; nothing is placed.
_Avoid_: fund verdict, fund rating

**Switch (fund)**:
Selling a held fund and buying another fund in the same category. Only called when the line shows the tax, the exit load and the yearly cost saved.
_Avoid_: rebalance, churn
