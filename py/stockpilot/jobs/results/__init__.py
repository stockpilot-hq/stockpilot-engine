"""results: every quarterly result of every stock on the master list -> model table `results`, one row per stock and quarter.

Two indexes name the filings: X1 `corporates-financial-results` (the old results index, every quarter since XBRL began, until
Dec 2024) and the integrated filing `integrated-filing-results` (from 2025). For each quarter the filing to read is the
consolidated one, else the newest (`filing_pick`, the rule the fixture recorder follows). The XBRL file of that filing gives revenue,
profit after tax, profit before tax and basic EPS for the quarter; money is in crore (the files hold plain rupees).
A quarter that both indexes name keeps the consolidated, then the newest, filing. A filing with no readable quarter is skipped.

A Job on the platform (ADR 0018): `x1` and `if` ask once per stock, `if_pages` asks for page 2 onward of an integrated-filing answer
that holds more rows than one page, `xbrl` follows the links the three name. About 100,000 XBRL files for the whole market, split
over releases by year and part (a release holds at most 900 files)."""
import json
import re
import xml.etree.ElementTree as ET
import zlib
from collections import defaultdict
from datetime import date, datetime, timedelta
from urllib.parse import quote

from stockpilot.jobs.announcements import NSE_POLICY
from stockpilot.platform.job import Item, Output, Policy, Source, Window
from stockpilot.sources.filing_pick import pick_xbrl

X1 = "https://www.nseindia.in/api/corporates-financial-results?index=equities&symbol={symbol}&period=Quarterly"
IF = "https://www.nseindia.in/api/integrated-filing-results?index=equities&symbol={symbol}&from_date={start}&to_date={end}&period_ended=all"
FIRST_DAY = "2012-01-01"  # XBRL results begin in 2012 (the report names the earliest quarter that answered)
INDEX_PARTS = 8  # index answers are all day-stamped with the run's end: eight releases a year
XBRL_PARTS = 24  # about 4 quarters x 3,800 stocks a year over 24 releases stays under 900 files each
MAX_PAGES = 10
XBRL_POLICY = Policy(min_interval=0.1, retries=3, backoff=2.0, breaker=5, headers=NSE_POLICY.headers,
                     reject=lambda r: "not an XBRL file" if b"<" not in r.body[:200] else None)  # NSE: at most about 10 requests a second per runner


def _part(symbol: str, parts: int) -> str:
    return str(zlib.crc32(symbol.encode()) % parts)


def _dmy(day: str) -> str:
    return datetime.fromisoformat(day).strftime("%d-%m-%Y")


def x1_urls(symbol: str, window: Window):
    yield Item(X1.format(symbol=quote(symbol, safe="")), window.end, part=_part(symbol, INDEX_PARTS))


def if_urls(symbol: str, window: Window):
    yield Item(IF.format(symbol=quote(symbol, safe=""), start=_dmy(window.start), end=_dmy(window.end)), window.end, part=_part(symbol, INDEX_PARTS))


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
        symbol = re.search(r"symbol=([^&]+)", raw.url)[1]
        page = 1
        while size and total > page * size and page < MAX_PAGES:
            page += 1
            yield Item(f"{raw.url}&page={page}", window.end, part=_part(symbol, INDEX_PARTS))


def _period(text: str) -> str | None:
    try:
        return datetime.strptime(text.strip().title(), "%d-%b-%Y").date().isoformat()
    except (ValueError, AttributeError):
        return None


def _filings(fetched) -> list[tuple[dict, str]]:
    """(row, index) of the one filing to read per stock and quarter, from each index separately."""
    out = []
    for index, sources, period, created, kind in (("x1", ("x1",), "toDate", "broadCastDate", ""),
                                                  ("if", ("if", "if_pages"), "qe_Date", "creation_Date", "Financ")):
        by_symbol: dict[str, list[dict]] = defaultdict(list)
        for source in sources:
            for raw in fetched.get(source, []):
                for r in _rows(raw.body):
                    if r.get("symbol"):
                        by_symbol[r["symbol"]].append(r)
        for symbol in sorted(by_symbol):
            out += [(r, index) for r in pick_xbrl(by_symbol[symbol], kind, None, period, created)]
    return out


def xbrl_urls(fetched, window: Window):
    for r, index in _filings(fetched):
        day = _period(r["toDate"] if index == "x1" else r["qe_Date"])
        if day:
            yield Item(r["xbrl"], day, part=_part(r["symbol"], XBRL_PARTS))


SOURCES = [Source("x1", symbol_urls=x1_urls, policy=NSE_POLICY, first_day=FIRST_DAY),
           Source("if", symbol_urls=if_urls, policy=NSE_POLICY, first_day=FIRST_DAY),
           Source("if_pages", follow=if_page_urls, policy=NSE_POLICY),
           Source("xbrl", follow=xbrl_urls, policy=XBRL_POLICY)]

COLUMNS = {"symbol": "string", "period_end": "date", "basis": "string", "filed_on": "date", "source": "string",
           "revenue_cr": "float64", "profit_cr": "float64", "pbt_cr": "float64", "eps": "float64"}
OUTPUT = Output(table="results", key=("symbol", "period_end"), columns=COLUMNS)

REVENUE = ("RevenueFromOperations", "Income")  # a bank has no revenue from operations: its total income
PROFIT = ("ProfitLossForPeriod", "ProfitLossForThePeriod")
PBT = ("ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax")
EPS = ("BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsPerShareAfterExtraordinaryItems")
CRORE = 1e7


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _num(text):
    try:
        return float(str(text).replace(",", ""))
    except (TypeError, ValueError):
        return None


def read_quarter(blob: bytes, period_end: str) -> dict | None:
    """revenue, profit, profit before tax (crore) and basic EPS of the quarter ending `period_end`, or None when the file has no
    quarter. Only contexts with no segment or other dimension count; the file also holds year figures, and some mislabel the
    year's context with the quarter's dates, so the first matching context in the file (the quarter's) wins. Some older files
    never define the standard `OneD` (quarter) context they use: it is read as the quarter when the file defines no context of that name."""
    try:
        root = ET.fromstring(blob)
    except ET.ParseError:
        return None
    end = date.fromisoformat(period_end)
    quarter: list[str] = []
    defined: set[str] = set()
    for c in root.iter():
        if _local(c.tag) != "context":
            continue
        defined.add(c.get("id"))
        if any("Member" in _local(x.tag) for x in c.iter()):
            continue
        p = {_local(e.tag): (e.text or "").strip() for e in c.iter()}
        try:
            start, stop = date.fromisoformat(p["startDate"]), date.fromisoformat(p["endDate"])
        except (KeyError, ValueError):
            continue
        if stop == end and timedelta(days=80) <= stop - start <= timedelta(days=100):
            quarter.append(c.get("id"))
    if not quarter and "OneD" not in defined:
        quarter = ["OneD"]  # older bank filings use NSE's standard current-quarter context without defining it
    if not quarter:
        return None
    values: dict[str, dict[str, float]] = defaultdict(dict)  # element -> context -> value
    for e in root.iter():
        if e.get("contextRef") in quarter and (v := _num(e.text)) is not None:
            values[_local(e.tag)].setdefault(e.get("contextRef"), v)

    def first(names, scale=1.0):
        for n in names:
            if n in values:
                v = values[n][next(c for c in quarter if c in values[n])]
                return round(v / scale, 2)
        return None

    out = {"revenue_cr": first(REVENUE, CRORE), "profit_cr": first(PROFIT, CRORE), "pbt_cr": first(PBT, CRORE), "eps": first(EPS)}
    return out if out["revenue_cr"] is not None or out["profit_cr"] is not None else None


def _day(text) -> str | None:
    for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
        try:
            return datetime.strptime((text or "").strip().title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


def transform(raw):
    meta = {}
    for r, index in _filings({s: raw.get(s, []) for s in ("x1", "if", "if_pages")}):
        period = _period(r["toDate"] if index == "x1" else r["qe_Date"])
        filed = _day(r.get("broadCastDate") or r.get("creation_Date") or r.get("broadcast_Date"))
        if period:
            meta[r["xbrl"]] = {"symbol": r["symbol"], "period_end": period, "filed_on": filed, "source": index,
                               "basis": "consolidated" if str(r.get("consolidated", "")).lower().startswith("consolidated") else "standalone"}
    best: dict[tuple, tuple] = {}
    for f in raw.get("xbrl", []):
        m = meta.get(f.url)
        got = read_quarter(f.body, m["period_end"]) if m else None
        if not got:
            continue
        rank = (m["basis"] == "consolidated", m["filed_on"] or "")
        key = (m["symbol"], m["period_end"])
        if key not in best or rank > best[key][0]:
            best[key] = (rank, {**m, **got})
    return [row for _, row in best.values()]
