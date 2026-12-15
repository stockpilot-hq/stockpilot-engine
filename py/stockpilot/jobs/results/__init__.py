"""results: every quarterly result of every stock on the master list -> model table `results`, one row per stock and quarter, and the
`results` section of every stock's payload (`section`): the newest quarters, their rise on a year earlier and the price-to-earnings
figure. A stock with no filing gets no section.

Two indexes name the filings: X1 `corporates-financial-results` (the old results index, until Dec 2024) and the integrated filing
`integrated-filing-results` (from 2025). The Job reaches back `HISTORY_DAYS` (six years and a bit: the oldest quarter anything reads is the
twenty-fourth, for the valuation's own history), not to 2012. X1 is asked by date range for the whole market, a month a call (51 calls, a minute
or two), not once a stock (2,600 calls at 1.1 s is 48 minutes); the integrated filing is still asked a stock at a time. For each quarter the filing to read is the
consolidated one, else the newest (`filing_pick`, the rule the fixture recorder follows). The XBRL file of that filing (`xbrl`) gives
revenue, profit after tax, profit before tax and basic EPS for the quarter; money is in crore (the files hold plain rupees).
A quarter that both indexes name keeps the consolidated, then the newest, filing. A filing with no readable quarter is skipped, and a
file that is gone is a gap in the report, never a made-up figure (a quarter is never filled from another basis).

A Job on the platform (ADR 0018): `x1` and `if` ask once per stock (the run's own `symbols`, else the master list), `if_pages` asks
for page 2 onward of an integrated-filing answer that holds more rows than one page, `xbrl` follows the links the three name.
The indexes are rolling answers read afresh each run, so they are `private` (not kept in the raw layer: thousands of answers a day
would fill a release in a day). An XBRL file never changes once filed, so it is kept under the day its quarter ended and read from
the raw layer on every later run. About 100,000 XBRL files for the whole market, split over releases by year and part (a release
holds at most 900 files). `x1` ends at the quarter of December 2024, so a run that starts later never asks it.
A run that cannot finish all stocks in its time box stops between batches of `SYMBOL_BATCH` stocks, keeps the raw files and rows of the batches done, and
the next run continues after the last of them; the watermarks move only when the pass over every stock is complete.
Read for rules only: v2's valuation module (price over the sum of four quarters' EPS), never imported."""
import json
from collections import defaultdict
from datetime import date, datetime, timedelta
from urllib.parse import quote

from stockpilot.sources import nse_api
from stockpilot.platform.stock_panel import stocks_by_isin
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.aliases import alias_table, isin_on
from stockpilot.platform.job import Item, Output, Policy, Section, Source, Window
from stockpilot.sources.filing_pick import pick_xbrl

from . import section, xbrl

AFTER = ("prices_nse", "master")
READS = ("master",)  # a filing is listed by symbol; the master list gives its stock's ISIN
X1 = "https://www.nseindia.in/api/corporates-financial-results?index=equities&period=Quarterly&from_date={start}&to_date={end}"  # the whole market, filed in the range
IF = "https://www.nseindia.in/api/integrated-filing-results?index=equities&symbol={symbol}&from_date={start}&to_date={end}&period_ended=all"
FIRST_DAY = "2012-01-01"  # XBRL results begin in 2012 (the report names the earliest quarter that answered)
HISTORY_DAYS = 2250  # how far back from the run's end quarters are read: 20 quarter ends of valuation history, each over four quarters of EPS, and the year-ago quarter of the oldest
X1_LAST_DAY = "2024-12-31"  # the old index stops at the December 2024 quarter; the integrated filing carries on from 2025
LOOKBACK_DAYS = 730  # the integrated-filing index is asked for at least this far back from the run's end
MAX_PAGES = 10
SYMBOL_BATCH = 50  # stocks per batch (platform `symbol_batch`): the first full run is hours of paced requests (two index calls a stock, about 100,000 XBRL files), so each batch is published and the next run continues from the cursor
XBRL_POLICY = Policy(min_interval=0.1, retries=3, backoff=2.0, breaker=5, headers=nse_api.POLICY.headers,
                     reject=lambda r: "not an XBRL file" if b"<" not in r.body[:200] else None)  # NSE: at most about 10 requests a second per runner


def _dmy(day: str) -> str:
    return datetime.fromisoformat(day).strftime("%d-%m-%Y")


def x1_urls(window: Window):
    """One call a month of the old index, from `HISTORY_DAYS` before the run's end to the day the index stops, whatever the window's start: the
    index is final, so once the pass completes the watermark passes `last_day` and no later run asks it again."""
    end = date.fromisoformat(window.end)
    last = min(end, date.fromisoformat(X1_LAST_DAY))
    day = max(date.fromisoformat(FIRST_DAY), end - timedelta(days=HISTORY_DAYS))
    while day <= last:
        month_end = min(last, (day.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1))
        yield Item(X1.format(start=_dmy(day.isoformat()), end=_dmy(month_end.isoformat())), month_end.isoformat())
        day = month_end + timedelta(days=1)


def if_urls(symbol: str, window: Window):
    start = min(window.start, (date.fromisoformat(window.end) - timedelta(days=LOOKBACK_DAYS)).isoformat())
    yield Item(IF.format(symbol=quote(symbol, safe=""), start=_dmy(start), end=_dmy(window.end)), window.end)


def _doc(body: bytes):
    try:
        return json.loads(body)
    except ValueError:
        return None


def _rows(body: bytes) -> list[dict]:
    doc = _doc(body)
    rows = doc if isinstance(doc, list) else (doc or {}).get("data") if isinstance(doc, dict) else None
    return [r for r in rows or [] if isinstance(r, dict)]


def if_page_urls(fetched, window: Window):
    """Page 2 onward of an integrated-filing answer that says it holds more rows than the page shows."""
    for raw in fetched.get("if", []):
        doc = _doc(raw.body)
        if not isinstance(doc, dict) or not isinstance(doc.get("data"), list):
            continue
        total, size = int(doc.get("totalCount") or 0), len(doc["data"])
        page = 1
        while size and total > page * size and page < MAX_PAGES:
            page += 1
            yield Item(f"{raw.url}&page={page}", window.end)


def _period(text: str) -> str | None:
    try:
        return datetime.strptime(text.strip().title(), "%d-%b-%Y").date().isoformat()
    except (ValueError, AttributeError):
        return None


def _day(text) -> str | None:
    for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
        try:
            return datetime.strptime((text or "").strip().title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


# per index: the sources holding its answers, the field of a quarter's end, the field of the filing's time, the filing type that holds results
INDEXES = {"x1": (("x1",), "toDate", "broadCastDate", ""), "if": (("if", "if_pages"), "qe_Date", "creation_Date", "Financ")}


def _filings(fetched) -> list[dict]:
    """The one filing to read per stock and quarter from each index separately: {symbol, period_end, filed_on, source, basis, ...}."""
    out = []
    for index, (sources, period, created, kind) in INDEXES.items():
        by_symbol: dict[str, list[dict]] = defaultdict(list)
        for source in sources:
            for raw in fetched.get(source, []):
                for r in _rows(raw.body):
                    if r.get("symbol"):
                        by_symbol[r["symbol"]].append(r)
        for symbol in sorted(by_symbol):
            for r in pick_xbrl(by_symbol[symbol], kind, None, period, created):
                if end := _period(r[period]):
                    out.append({"symbol": symbol, "period_end": end, "filed_on": _day(r.get(created)), "source": index, "xbrl": r["xbrl"],
                                "basis": "consolidated" if str(r.get("consolidated") or "").lower().startswith("consolidated") else "standalone",
                                "version": r.get("type_Sub") or "", "audited": r.get("audited") or ""})
    return out


def xbrl_urls(fetched, window: Window, symbols):
    """The XBRL file of each filing of the stocks asked for: X1's answers hold every stock, so the batch's own are picked out."""
    wanted = set(symbols)
    for f in _filings(fetched):
        if f["symbol"] in wanted:
            yield Item(f["xbrl"], f["period_end"])


SOURCES = [Source("x1", urls=x1_urls, policy=nse_api.POLICY, private=True, first_day=FIRST_DAY, last_day=X1_LAST_DAY, held=True),
           Source("if", symbol_urls=if_urls, policy=nse_api.POLICY, private=True, first_day=FIRST_DAY),
           Source("if_pages", follow=if_page_urls, policy=nse_api.POLICY, private=True),
           Source("xbrl", follow=xbrl_urls, policy=XBRL_POLICY, scoped=True)]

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
