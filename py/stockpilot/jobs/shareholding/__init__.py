"""shareholding: the exchange's quarterly shareholding filings (source X2, `/api/corporate-share-holdings-master`, whole market, no symbol) -> model
table `shareholding`, one row per stock and quarter (promoter and promoter-group percent, public percent, the day filed), and the `promoters`
section of every stock that has a filing: the last 8 quarters and the change since the one before (#456).

The feed is a rolling answer: asked by the day the filing was submitted, so a run asks the last three years in three one-year windows (about
7,000 filings a window) and keeps the newest revision of each quarter. It is `private` (not kept in the raw layer). A revised filing for a
quarter appends a row to the table (ADR 0012). A stock is named by symbol: it is placed through the master list (`READS`), and a symbol no
stock answers to is counted in the report's `unplaced`, never keyed by symbol. A row with no readable quarter or a promoter share outside 0 to 100
is skipped. A run in which no row can be read fails: the feed is never empty, so an empty answer means the shape changed.
Promoter pledge is left out: the exchange's pledge feed (X3) names a company by name only and keeps no history.
A Job on the platform (ADR 0018), in the weekly group (filings arrive in the quarter-end rush; once a week is enough)."""
import json
from datetime import date, datetime, timedelta

from stockpilot.jobs.events.exchange import NSE_POLICY
from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Item, Output, Section, Source, Window

HOST = "https://www.nseindia.in/api/corporate-share-holdings-master"
YEARS = 3  # windows of a year each; 8 quarters plus the lateness of filings and revisions
KEEP = 8  # quarters in the section
MAX_GAP_DAYS = 125  # between two quarter ends that follow each other
READS = ("master",)
AFTER: tuple[str, ...] = ()


def _dmy(d: date) -> str:
    return d.strftime("%d-%m-%Y")


def urls(window: Window):
    end = date.fromisoformat(window.end)
    for k in range(YEARS, 0, -1):
        to = end - timedelta(days=365 * (k - 1))
        yield Item(f"{HOST}?index=equities&from_date={_dmy(to - timedelta(days=364))}&to_date={_dmy(to)}", window.end)


SOURCES = [Source("x2", urls, NSE_POLICY, private=True)]
COLUMNS = {"isin": "string", "symbol": "string", "period_end": "date", "promoter_pct": "float64", "public_pct": "float64", "filed_on": "date",
           "known_from": "date"}


def _day(text) -> date | None:
    for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
        try:
            return datetime.strptime(str(text or "").strip().title(), fmt).date()
        except ValueError:
            continue
    return None


def _pct(text) -> float | None:
    try:
        v = float(str(text).strip())
    except ValueError:
        return None
    return v if 0 <= v <= 100 else None


def _filings(body: bytes, fetched_on: str) -> list[dict]:
    try:
        doc = json.loads(body)
    except ValueError:
        return []
    items = doc.get("data") if isinstance(doc, dict) else doc
    out = []
    for r in items if isinstance(items, list) else ():
        if not isinstance(r, dict) or not isinstance(r.get("symbol"), str):
            continue
        period, promoter = _day(r.get("date") or r.get("recordDate")), _pct(r.get("pr_and_prgrp"))
        if period is None or promoter is None:
            continue
        public = _pct(r.get("public_val"))
        out.append({"symbol": r["symbol"].strip().upper(), "date": period, "promoter_pct": promoter, "public_pct": public,
                    "filed_on": _day(r.get("submissionDate") or r.get("broadcastDate")) or date.fromisoformat(fetched_on)})
    return out


class Placed(list):
    """The rows, with the count of filings no stock answers to."""

    def __init__(self, rows, unplaced):
        super().__init__(rows)
        self.unplaced = unplaced


def transform(raw, tables):
    newest: dict[tuple[str, date], dict] = {}
    for f in raw.get("x2", []):
        for r in _filings(f.body, f.day):
            key = (r["symbol"], r["date"])
            if key not in newest or r["filed_on"] >= newest[key]["filed_on"]:  # the newest revision of a quarter wins
                newest[key] = r
    kept, dropped = with_isin(list(newest.values()), alias_table(tables["master"]))
    best: dict[tuple[str, date], dict] = {}
    for r in kept:  # a stock whose symbol changed can be named twice for one quarter: the later filing wins
        key = (r["isin"], r["date"])
        if key not in best or r["filed_on"] >= best[key]["filed_on"]:
            best[key] = r
    rows = [{"isin": r["isin"], "symbol": r["symbol"], "period_end": r["date"], "promoter_pct": r["promoter_pct"],
             "public_pct": r["public_pct"], "filed_on": r["filed_on"]} for r in best.values()]
    return Placed(rows, len(dropped))


def also(rows, raw, tables):
    return Extra(notes={"unplaced": getattr(rows, "unplaced", 0)})


def _some(rows, raw):
    return None if rows else "shareholding: no filing in the answers could be read and placed on a stock, so the feed's shape has changed"


OUTPUT = Output(table="shareholding", key=("isin", "period_end"), columns=COLUMNS, invariants=(_some,), revisable=True)


def build(rows: list[dict], symbol: str) -> dict | None:
    """One stock's section from its `shareholding` rows; None when it has none."""
    if not rows:
        return None
    newest = sorted(rows, key=lambda r: str(r["period_end"]))[-KEEP:]
    # the change is "on the quarter before": a missing quarter in between (more than four months apart) leaves it out
    gap = (newest[-1]["period_end"] - newest[-2]["period_end"]).days if len(newest) > 1 else None
    change = round(newest[-1]["promoter_pct"] - newest[-2]["promoter_pct"], 2) if gap is not None and gap <= MAX_GAP_DAYS else None
    return {"as_of": str(newest[-1]["period_end"]), "symbol": symbol,
            "quarters": [{"period_end": str(r["period_end"]), "promoter_pct": round(r["promoter_pct"], 2)} for r in newest], "change_pp": change}


def _promoters(model) -> dict[str, dict]:
    """By the stock's newest symbol on the master list (the filing's own symbol can be an older one)."""
    symbols = {r["isin"]: r["nse_symbol"] for r in model.rows("master", ["isin", "nse_symbol", "delisted_on"]) if r["nse_symbol"] and r["delisted_on"] is None}
    by_isin: dict[str, list[dict]] = {}
    for r in model.rows("shareholding", ["isin", "period_end", "promoter_pct"]):
        if r["isin"] in symbols:
            by_isin.setdefault(r["isin"], []).append(r)
    bodies = {symbols[isin]: build(rows, symbols[isin]) for isin, rows in by_isin.items()}
    return {symbol: body for symbol, body in bodies.items() if body}


SECTIONS = (Section("stock", "promoters", _promoters, stock=True),)
