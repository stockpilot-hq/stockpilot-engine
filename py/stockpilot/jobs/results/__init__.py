"""results: every quarterly result of every stock on the master list -> model table `results`, one row per stock and quarter, and the
`results` section of every stock's payload (`section`): the newest quarters, their rise on a year earlier and the price-to-earnings
figure. A stock with no filing gets no section.

Two indexes name the filings, both read through the NSE JSON API adapter (`stockpilot.sources.nse_api`): the old results index (until Dec 2024) and
the integrated filing (from 2025). The Job reaches back six years and a bit (the oldest quarter anything reads is the twenty-fourth, for the
valuation's own history), not to 2012. Both indexes are asked by date range for the whole market, not once a stock (2,600 calls at 1.1 s is 48
minutes, twice over with the second page): the old index a month a call (51 calls), the integrated filing a week a call with the pages each answer
says follow. A steady-state day asks the integrated filing for the day or two since the last complete pass: a handful of calls. For each quarter the filing to read is the
consolidated one, else the newest (the adapter's `result_filings`). The XBRL file of that filing (`xbrl`) gives
revenue, profit after tax, profit before tax and basic EPS for the quarter; money is in crore (the files hold plain rupees).
A quarter that both indexes name keeps the consolidated, then the newest, filing. A filing with no readable quarter is skipped, and a
file that is gone is a gap in the report, never a made-up figure (a quarter is never filled from another basis).

A Job on the platform (ADR 0018): `x1` and `if` ask the whole market by date range, `if_pages` asks for page 2 onward of an integrated-filing
answer that holds more rows than one page, `xbrl` follows the links of the stocks asked for (the run's own `symbols`, else the master list). Today's
integrated filings keep arriving all day, so the next run asks that day again (`fills_today`).
The indexes are rolling answers read afresh each run, so they are `private` (not kept in the raw layer: thousands of answers a day
would fill a release in a day). An XBRL file never changes once filed, so it is kept under the day its quarter ended and read from
the raw layer on every later run. About 100,000 XBRL files for the whole market, split over releases by year and part (a release
holds at most 900 files). `x1` ends at the quarter of December 2024, so a run that starts later never asks it.
A run that cannot finish all stocks in its time box stops between batches of `SYMBOL_BATCH` stocks, keeps the raw files and rows of the batches done, and
the next run continues after the last of them (asking the indexes again on its first batch: they are rolling answers, not kept); the watermarks move only when the pass over every stock is complete.
Read for rules only: v2's valuation module (price over the sum of four quarters' EPS), never imported."""
from stockpilot.platform.aliases import alias_table, isin_on
from stockpilot.platform.job import Item, Output, Section, Source, Window
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.stock_panel import stocks_by_isin
from stockpilot.sources import nse_api
from stockpilot.sources.outcome import rows_or_fail

from . import section, xbrl

AFTER = ("prices_nse", "master")
READS = ("master",)  # a filing is listed by symbol; the master list gives its stock's ISIN
SYMBOL_BATCH = 50  # stocks per batch (platform `symbol_batch`): the first full run is hours of paced requests (two index calls a stock, about 100,000 XBRL files), so each batch is published and the next run continues from the cursor


# per index: the adapter's name for it, and the sources holding its answers
INDEXES = {"x1": ("old", ("x1",)), "if": ("integrated", ("if", "if_pages"))}


def _filings(fetched) -> list[dict]:
    """The one filing to read per stock and quarter from each index separately: {symbol, period_end, filed_on, source, basis, ...}."""
    out = []
    for source, (index, sources) in INDEXES.items():
        bodies = [raw.body for name in sources for raw in fetched.get(name, [])]
        out += [{**f, "source": source} for f in rows_or_fail(f"NSE {index} results index", nse_api.result_filings(index, bodies))]
    return out


def xbrl_urls(fetched, window: Window, symbols):
    """The XBRL file of each filing of the stocks asked for: X1's answers hold every stock, so the batch's own are picked out."""
    wanted = set(symbols)
    for f in _filings(fetched):
        if f["symbol"] in wanted:
            yield Item(f["xbrl"], f["period_end"])


SOURCES = [Source("x1", urls=nse_api.result_items, policy=nse_api.POLICY, private=True, first_day=nse_api.RESULTS_FIRST_DAY, last_day=nse_api.OLD_INDEX_LAST_DAY, held=True),
           Source("if", urls=nse_api.filing_items, policy=nse_api.POLICY, private=True, first_day=nse_api.INTEGRATED_FIRST_DAY, fills_today=True, held=True),
           Source("if_pages", follow=nse_api.filing_page_items, policy=nse_api.POLICY, private=True, held=True),
           Source("xbrl", follow=xbrl_urls, policy=nse_api.FILE_POLICY, scoped=True)]

COLUMNS = {"isin": "string", "symbol": "string", "period_end": "date", "basis": "string", "filed_on": "date", "source": "string", "version": "string",
           "audited": "string", "revenue_cr": "float64", "profit_cr": "float64", "pbt_cr": "float64", "eps": "float64", "xbrl": "string", "known_from": "date",
           # what the `fundamentals` Job works a company's value out from (#535); a quarter filed before they were read holds none until its file is read again
           "paid_up_cr": "float64", "face_value": "float64", "equity_cr": "float64", "borrowings_cr": "float64", "expenses_cr": "float64", "finance_costs_cr": "float64"}


def transform(raw, tables):
    aliases = alias_table(tables["master"])
    meta = {f["xbrl"]: f for f in _filings({s: raw.get(s, []) for s in ("x1", "if", "if_pages")})}
    best: dict[tuple, tuple] = {}
    for f in raw.get("xbrl", []):
        m = meta.get(f.url)
        got = xbrl.read_quarter(f.body, m["period_end"]) if m else None
        if not got:
            continue
        rank = (m["basis"] == "consolidated", m["filed_on"] or "")
        isin = isin_on(aliases, m["symbol"], m["period_end"])
        if not isin:  # a symbol the master list cannot place is dropped, never keyed by symbol
            continue
        key = (isin, m["period_end"])
        if key not in best or rank > best[key][0]:
            best[key] = (rank, {**m, **got, "isin": isin})
    return [row for _, row in best.values()]


def _valid(rows, raw):
    for r in rows:
        if r["filed_on"] and r["period_end"] > r["filed_on"]:
            return f"{r['symbol']} {r['period_end']}: the quarter is not over before it was filed"
    return None


OUTPUT = Output(table="results", key=("isin", "period_end"), columns=COLUMNS, invariants=(_valid,), revisable=True)  # a restated quarter appends a row (ADR 0012)


def _results(model) -> dict[str, dict]:
    filed: dict[str, list[dict]] = {}
    for r in model.rows("results"):
        filed.setdefault(r["isin"], []).append(r)
    last = {}  # isin -> (symbol, close, day) of the newest price, for the stocks that filed
    for isin, symbol, prices in stocks_by_isin(model):
        if isin in filed:
            day = one_per_day(prices)[-1]
            last[isin] = (symbol, day["close"], str(day["date"]))
    as_of = max((d for _, _, d in last.values()), default=None)  # the price day: every Part of the run joins it
    return {symbol: section.build(filed[isin], close=close, price_on=on, as_of=as_of, symbol=symbol) for isin, (symbol, close, on) in last.items()}


SECTIONS = (Section("stock", "results", _results, stock=True),)
