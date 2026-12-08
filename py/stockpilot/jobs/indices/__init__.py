"""indices: NSE index closes (source N4, `ind_close_all_{DDMMYYYY}.csv`, every index with P/E, P/B and dividend yield)
-> model table `index_levels`, and the `indices` section of the `market` payload (the indices plus the day's breadth
from `prices_raw`) and its `sector` section (sector mood from the sectoral indices' closes). A Job on the platform (ADR 0018): it declares SOURCES, transform, OUTPUT, AFTER and SECTIONS."""
import csv
import io
from datetime import date, datetime, timedelta

import pyarrow.compute as pc

from stockpilot.platform.job import Item, Output, Policy, Section, Source, Window

ARCHIVES = "https://nsearchives.nseindia.in"
POLICY = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5,
                reject=lambda r: "HTML page instead of a file" if r.body[:5].lower() in (b"<!doc", b"<html") else None)
AFTER = ("prices_nse",)  # breadth reads the day's prices
RECENT_DAYS = 14  # a day with prices but no index close is named when it falls in this window


def n4_urls(window: Window):
    for day in window.days():
        d = date.fromisoformat(day)
        if d.weekday() < 5:
            yield Item(f"{ARCHIVES}/content/indices/ind_close_all_{d:%d%m%Y}.csv", day)


HISTORY_DAYS = 3 * 366 + 14  # the forecast needs the Nifty beside every stock-day of its training years: a store without this much is filled back from the raw bundles
SOURCES = [Source("n4", n4_urls, POLICY, history_days=HISTORY_DAYS)]

COLUMNS = {"date": "date", "index": "string", "open": "float64", "high": "float64", "low": "float64", "close": "float64",
           "change_pct": "float64", "volume": "int64", "turnover": "float64", "pe": "float64", "pb": "float64", "div_yield": "float64"}


def _num(text, cast=float):
    text = (text or "").strip()
    return None if text in ("", "-") else cast(text)


def transform(raw):
    rows = []
    for f in raw.get("n4", []):
        text = f.body.decode("utf-8-sig")
        for r in csv.DictReader(io.StringIO(text)):
            r = {k.strip(): v for k, v in r.items()}
            day = datetime.strptime(r["Index Date"].strip(), "%d-%m-%Y").date().isoformat()  # noqa: DTZ007 - a calendar day
            rows.append({"date": day, "index": r["Index Name"].strip(),
                         "open": _num(r["Open Index Value"]), "high": _num(r["High Index Value"]), "low": _num(r["Low Index Value"]),
                         "close": _num(r["Closing Index Value"]), "change_pct": _num(r["Change(%)"]),
                         "volume": _num(r["Volume"], lambda t: int(float(t))), "turnover": _num(r["Turnover (Rs. Cr.)"]),
                         "pe": _num(r["P/E"]), "pb": _num(r["P/B"]), "div_yield": _num(r["Div Yield"])})
    return rows


def _ordered(rows, raw):
    """A dollar index (Nifty50 USD) converts its open, high and low at other rates than its close, so its close may fall outside."""
    bad = [r for r in rows if not r["index"].endswith(" USD") and None not in (r["low"], r["high"], r["close"]) and not (r["low"] <= r["close"] <= r["high"])]
    return f"{len(bad)} index rows break low <= close <= high, first {bad[0]['index']} {bad[0]['date']}" if bad else None


def _one_row_per_index(rows, raw):
    named = [r for r in rows if not r["index"] or r["close"] is None]
    return f"{len(named)} index rows have no name or no close" if named else None


OUTPUT = Output(table="index_levels", key=("date", "index"), columns=COLUMNS, by_year=True, invariants=(_ordered, _one_row_per_index))


TREND_DAYS = 30  # the card's trend line: the closes of the last 30 calendar days
TREND_INDICES = ("nifty 50", "nifty bank", "nifty it", "nifty smallcap 100", "india vix")  # the five the card draws; the other indices carry no trend
WEEK_52 = 364  # 52 weeks, in days


def week52_counts(prices: list[dict], as_of: str) -> dict | None:
    """How many EQ stocks made their highest high (`highs`) or lowest low (`lows`) of the last 52 weeks on `as_of`. A stock counts only when
    its prices reach back a full 52 weeks (a newly listed one is at its extreme by being new); None when no stock does."""
    since = (date.fromisoformat(as_of) - timedelta(days=WEEK_52)).isoformat()
    by_stock: dict[str, list[dict]] = {}
    for r in prices:
        if r["series"] == "EQ" and str(r["date"]) <= as_of:
            by_stock.setdefault(r["isin"], []).append(r)
    counts, counted = {"highs": 0, "lows": 0}, 0
    for rows in by_stock.values():
        if min(str(r["date"]) for r in rows) > since:
            continue
        today = next((r for r in rows if str(r["date"]) == as_of), None)
        year = [r for r in rows if str(r["date"]) >= since]
        highs, lows = [r["high"] for r in year if r["high"] is not None], [r["low"] for r in year if r["low"] is not None]
        counted += 1
        if today and today["high"] is not None and today["high"] >= max(highs):
            counts["highs"] += 1
        if today and today["low"] is not None and today["low"] <= min(lows):
            counts["lows"] += 1
    return counts if counted else None


def _trend(levels: list[dict], name: str, as_of: str) -> list[float]:
    since = (date.fromisoformat(as_of) - timedelta(days=TREND_DAYS)).isoformat()
    return [round(r["close"], 2) for r in sorted(levels, key=lambda r: str(r["date"])) if r["index"] == name and since <= str(r["date"]) <= as_of and r["close"] is not None]


def build_section(levels: list[dict], prices: list[dict], year_prices: list[dict] | None = None) -> dict:
    """The `market.indices` section: the newest day's indices (the card's five with their 30-day trend), that day's breadth, the 52-week
    highs and lows of that day (from `year_prices`, a year of EQ highs and lows; null without them) and the recent days that have prices but no index close."""
    days = sorted({str(r["date"]) for r in levels})
    as_of = days[-1] if days else None
    latest = [r for r in levels if str(r["date"]) == as_of]
    eq = [r for r in prices if str(r["date"]) == as_of and r["series"] == "EQ" and r.get("prev_close")]
    breadth = {"advances": sum(r["close"] > r["prev_close"] for r in eq), "declines": sum(r["close"] < r["prev_close"] for r in eq),
               "unchanged": sum(r["close"] == r["prev_close"] for r in eq)}
    have, priced = set(days), {str(r["date"]) for r in prices}
    missing = sorted(d for d in priced if d not in have and (as_of is None or d > as_of or d >= (date.fromisoformat(as_of) - timedelta(days=RECENT_DAYS)).isoformat()))
    rows = [{k: r[k] for k in ("close", "change_pct", "pe", "pb", "div_yield")} | {"name": r["index"]}
            | {"trend": _trend(levels, r["index"], as_of) if r["index"].lower() in TREND_INDICES else []} for r in sorted(latest, key=lambda r: r["index"])]
    return {"as_of": as_of, "missing_days": missing, "breadth": breadth, "week52": week52_counts(year_prices, as_of) if year_prices and as_of else None, "indices": rows}


SECTION_DAYS = 120  # the sector mood reads three months back and a stale-close allowance; the sections read no more of the year files


def _recent_levels(model) -> list[dict]:
    """The newest `SECTION_DAYS` days of `index_levels`: the table is kept by year, so a section reads it through the model reader, not from the run's rows."""
    days = model.days("index_levels")
    since = (date.fromisoformat(days[-1]) - timedelta(days=SECTION_DAYS)).isoformat() if days else None
    return model.rows("index_levels", list(COLUMNS), since)


def _year_prices(model, since: str | None) -> list[dict]:
    """A year of EQ highs and lows for the 52-week counts, read once per run (the Job computes them; the Worker never does)."""
    if since is None:
        return []
    table = model.table("prices_raw", ["date", "isin", "series", "high", "low"], since)
    return table.filter(pc.equal(table["series"], "EQ")).to_pylist()


def _section(_, model):
    levels = _recent_levels(model)
    days = sorted({str(r["date"]) for r in levels})
    since = (date.fromisoformat(days[-1]) - timedelta(days=RECENT_DAYS)).isoformat() if days else None
    year = (date.fromisoformat(days[-1]) - timedelta(days=WEEK_52 + 7)).isoformat() if days else None  # a week of slack so the first day of the 52 weeks has its history
    return build_section(levels, model.rows("prices_raw", ["date", "series", "close", "prev_close"], since), _year_prices(model, year))


SECTORS = ("Nifty Auto", "Nifty Bank", "Nifty Financial Services", "Nifty FMCG", "Nifty IT", "Nifty Media", "Nifty Metal", "Nifty Pharma",
           "Nifty PSU Bank", "Nifty Realty", "Nifty Energy", "Nifty Oil & Gas", "Nifty Consumer Durables", "Nifty Capital Goods")
MOOD_POINTS = 3.0  # a sector is strong or weak when its 3-month change is this many points past the Nifty 50's
MONTH_DAYS, QUARTER_DAYS, STALE_DAYS = 30, 91, 7  # a past close older than STALE_DAYS before the target day is not that day's close


def _change_since(closes: dict[str, float], as_of: str, days: int) -> float | None:
    """Percent change from the last close on or before `days` calendar days earlier; None when no close is that near the target."""
    target = date.fromisoformat(as_of) - timedelta(days=days)
    past = [d for d in closes if d <= target.isoformat() and (target - date.fromisoformat(d)).days <= STALE_DAYS]
    return round((closes[as_of] / closes[max(past)] - 1) * 100, 2) if past else None


def build_sector_section(levels: list[dict]) -> dict:
    """The `market.sector` section: the sector indices of SECTORS present on the newest day, each with its 1-day, 1-month and
    3-month change and a mood from its 3-month change against the Nifty 50, strongest first. A sector index without
    three months of closes has no mood and goes last; no sector index on the day means an empty list (the screen hides it)."""
    closes: dict[str, dict[str, float]] = {}
    for r in levels:
        closes.setdefault(r["index"], {})[str(r["date"])] = r["close"]
    days = sorted({str(r["date"]) for r in levels})
    as_of = days[-1] if days else None
    if as_of is None:
        return {"as_of": None, "sectors": []}
    day_move = {r["index"]: r["change_pct"] for r in levels if str(r["date"]) == as_of}
    nifty = _change_since(closes["Nifty 50"], as_of, QUARTER_DAYS) if as_of in closes.get("Nifty 50", {}) else None
    sectors = []
    for name in SECTORS:
        if as_of not in closes.get(name, {}):
            continue
        m3 = _change_since(closes[name], as_of, QUARTER_DAYS)
        mood = None if m3 is None or nifty is None else "strong" if m3 - nifty >= MOOD_POINTS else "weak" if nifty - m3 >= MOOD_POINTS else "flat"
        sectors.append({"name": name, "d1": day_move[name], "m1": _change_since(closes[name], as_of, MONTH_DAYS), "m3": m3, "mood": mood})
    sectors.sort(key=lambda s: (s["m3"] is None, -(s["m3"] or 0.0), s["name"]))
    return {"as_of": as_of, "sectors": sectors}


SECTIONS = (Section("market", "indices", _section), Section("today", "indices", _section), Section("market", "sector", lambda _, model: build_sector_section(_recent_levels(model))))
