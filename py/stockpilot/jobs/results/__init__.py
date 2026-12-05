"""results: each followed stock's quarterly results from NSE's integrated financial filings -> model table `results` (one row per stock
and quarter) and the `results` section of every stock's payload: the quarters, their rise on a year earlier, and the price-to-earnings
figure. A Job on the platform (ADR 0018). A stock with no filing gets no section.

Two hops. `lists` reads, for each stock in `SYMBOLS`, NSE's list of its integrated filings of the last two years (two pages of 20);
`files` follows it and fetches the XBRL file of the stock's newest `QUARTERS` quarters: per quarter the consolidated filing before the
standalone one, and the latest filed of those (a revision over the original). The lists are a rolling index read afresh each run, not
kept in the raw layer (`private`: sixty files a run would fill a release in days); a file never changes once filed, so it is kept
under the day its quarter ended and read from the raw layer on every later run. A file that is gone is a gap in the report, not a
failed run, and its quarter is left out, never filled from another basis.

`SYMBOLS` is the stocks the build records and follows; a stock outside it has no results until it is added here (and recorded).
Read for rules only: v2's valuation module (price over the sum of four quarters' EPS), never imported."""
import json
import re
from datetime import date, datetime, timedelta

from stockpilot.jobs.stock_chart import one_per_day, stocks_by_symbol
from stockpilot.platform.job import Item, Output, Policy, Source, StockSection, Window

from . import section, xbrl

AFTER = ("prices_nse", "master")
SYMBOLS = ("RELIANCE", "HDFCBANK", "TCS", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "ITC", "LT", "HINDUNILVR", "AXISBANK", "KOTAKBANK", "MARUTI",
           "SUNPHARMA", "BAJFINANCE", "ASIANPAINT", "NTPC", "ULTRACEMCO", "TITAN", "JSWSTEEL", "HAL", "TRENT", "POLYCAB", "PERSISTENT", "DIXON",
           "COFORGE", "VOLTAS", "TATAPOWER", "INDHOTEL", "APOLLOHOSP")
QUARTERS = 8
LOOKBACK_DAYS = 730
PAGES = (1, 2)  # NSE answers 20 filings a page; a stock files about 25 in two years
LIST = ("https://www.nseindia.in/api/integrated-filing-results?index=equities&symbol={s}&from_date={start:%d-%m-%Y}&to_date={end:%d-%m-%Y}"
        "&period_ended=all")
BROWSER = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
           "Accept": "application/json, text/plain, */*", "Referer": "https://www.nseindia.in/"}
LIST_POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER,
                     reject=lambda r: "not JSON (a cookie or error page)" if r.body[:1] not in (b"[", b"{") else None)
FILE_POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER,
                     reject=lambda r: "not an XBRL file" if b"<xbrli:xbrl" not in r.body[:2000] and b"<xbrl" not in r.body[:2000] else None)

COLUMNS = {"symbol": "string", "period_end": "date", "basis": "string", "filed_on": "date", "version": "string", "audited": "string",
           "revenue_cr": "float64", "profit_cr": "float64", "eps": "float64", "xbrl": "string"}


def list_urls(window: Window):
    end = date.fromisoformat(window.end)
    start = end - timedelta(days=LOOKBACK_DAYS)
    for s in SYMBOLS:
        for page in PAGES:
            url = LIST.format(s=s, start=start, end=end) + (f"&page={page}" if page > 1 else "")
            yield Item(url, window.end)


def _when(row: dict, key: str) -> datetime:
    for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
        try:
            return datetime.strptime((row.get(key) or "").strip().title(), fmt)  # noqa: DTZ007 - NSE times are IST wall clock; only their order matters
        except ValueError:
            continue
    return datetime(1970, 1, 1)  # noqa: DTZ001


def _listed(lists) -> dict[str, list[dict]]:
    """{symbol: its integrated filing rows}, the pages in order."""
    out: dict[str, list[dict]] = {}
    for f in lists:
        for r in json.loads(f.body).get("data") or []:
            out.setdefault(r.get("symbol"), []).append(r)
    return out


def chosen(rows: list[dict], quarters: int = QUARTERS) -> list[dict]:
    """Per quarter end the one financial filing to read (consolidated first, then the newest filed), for the newest `quarters`."""
    best: dict[str, tuple[tuple, dict]] = {}
    for r in rows:
        if "financ" not in str(r.get("type", "")).lower() or not str(r.get("xbrl") or "").startswith("http") or not r.get("qe_Date"):
            continue
        rank = (str(r.get("consolidated") or "").lower().startswith("consolidated"), _when(r, "creation_Date"))
        if r["qe_Date"] not in best or rank > best[r["qe_Date"]][0]:
            best[r["qe_Date"]] = (rank, r)
    newest = sorted(best, key=lambda q: _when({"q": q}, "q"), reverse=True)[:quarters]
    return [best[q][1] for q in newest]


def file_urls(window: Window, lists):
    for rows in _listed(lists).values():
        for r in chosen(rows):
            yield Item(r["xbrl"], _when(r, "qe_Date").date().isoformat())


SOURCES = [Source("lists", list_urls, LIST_POLICY, private=True), Source("files", file_urls, FILE_POLICY, follows="lists")]


def _row(symbol: str, filing: dict, figures: dict) -> dict:
    return {"symbol": symbol, "period_end": figures["period_end"], "basis": "consolidated" if str(filing.get("consolidated") or "").lower().startswith("consolidated") else "standalone",
            "filed_on": _when(filing, "creation_Date").date(), "version": filing.get("type_Sub") or "", "audited": filing.get("audited") or "",
            "revenue_cr": figures["revenue_cr"], "profit_cr": figures["profit_cr"], "eps": figures["eps"], "xbrl": filing["xbrl"]}


def transform(raw):
    by_url = {r["xbrl"]: (s, r) for s, rows in _listed(raw["lists"]).items() for r in chosen(rows)}
    out = []
    for f in raw["files"]:
        symbol, filing = by_url[f.url]
        figures = xbrl.parse(f.body)
        quarter_listed = _when(filing, "qe_Date").date()
        if figures is not None and figures["period_end"] == quarter_listed and (figures["profit_cr"] is not None or figures["eps"] is not None):
            out.append(_row(symbol, filing, figures))
    return out


def _valid(rows, raw):
    for r in rows:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(r["period_end"])) is None or r["period_end"] > r["filed_on"]:
            return f"{r['symbol']} {r['period_end']}: the quarter is not over before it was filed"
    return None


OUTPUT = Output(table="results", key=("symbol", "period_end"), columns=COLUMNS, invariants=(_valid,))


def _results(model) -> dict[str, dict]:
    filed: dict[str, list[dict]] = {}
    for r in model.rows("results"):
        filed.setdefault(r["symbol"], []).append(r)
    last = {}  # symbol -> (close, day) of the newest price, for the stocks that filed
    for symbol, prices in stocks_by_symbol(model):
        if symbol in filed:
            day = one_per_day(prices)[-1]
            last[symbol] = (day["close"], str(day["date"]))
    as_of = max((d for _, d in last.values()), default=None)  # the price day: every Part of the run joins it
    return {s: section.build(filed[s], close=close, price_on=on, as_of=as_of, symbol=s) for s, (close, on) in last.items()}


STOCK_SECTIONS = (StockSection("results", _results),)
