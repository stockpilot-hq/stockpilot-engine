"""flows: FII and DII cash buy, sell and net per day (source X8), read from the daily files the feeds Job saves on the
`raw-flows` release -> model table `flows`, and the `flows` section of the `market` payload. NSE serves only the latest
day, so history starts at the first saved day; the Job also reads that live answer itself, so the latest day shows without
waiting for a file. A trading day with no saved file is named in the section, never a zero row.
A Job on the platform (ADR 0018): it declares SOURCES, transform, OUTPUT, AFTER and SECTIONS. Amounts are rupees crore."""
import json
from datetime import datetime

import zstandard

from stockpilot.platform.job import Item, Output, Policy, Section, Source, Window

RELEASE = "https://github.com/stockpilot-hq/stockpilot-engine/releases/download/raw-flows"
POLICY = Policy(min_interval=0.2, retries=3, backoff=2.0, breaker=5)
AFTER = ("prices_nse",)  # the trading days that should have a file come from the day's prices
SHOWN_DAYS = 20
SAVED_WEEKDAYS = 30
CATEGORIES = {"FII": "FII", "DII": "DII"}
TOLERANCE = 0.05  # NSE rounds each figure to 2 decimals


def x8_urls(window: Window):
    """The window's last SAVED_WEEKDAYS weekdays: NSE serves one day, so no file exists from before the saving began."""
    days = [d for d in window.days() if datetime.strptime(d, "%Y-%m-%d").weekday() < 5]  # noqa: DTZ007 - a calendar day
    for day in days[-SAVED_WEEKDAYS:]:
        yield Item(f"{RELEASE}/flows-{day}.json.zst", day)


LIVE = "https://www.nseindia.in/api/fiidiiTradeReact"  # NSE's answer for its latest day: the same rows the saved files hold
SOURCES = [Source("x8", x8_urls, POLICY), Source("x8_live", [LIVE], POLICY)]

COLUMNS = {"date": "date", "category": "string", "buy": "float64", "sell": "float64", "net": "float64"}


def _category(label: str) -> str | None:
    return CATEGORIES.get(label.replace("*", "").strip().split("/")[0].strip().upper())


def transform(raw):
    """One row per day and category: a day both saved and live is read once (the file wins; the live answer holds the same figures)."""
    answers = [json.loads(zstandard.ZstdDecompressor().decompress(f.body)) for f in raw.get("x8", [])]
    answers += [json.loads(f.body) for f in raw.get("x8_live", [])]
    rows: dict[tuple[str, str], dict] = {}
    for answer in answers:
        for r in answer:
            category = _category(r.get("category") or "")
            if category:
                day = datetime.strptime(r["date"], "%d-%b-%Y").date().isoformat()  # noqa: DTZ007 - a calendar day
                rows.setdefault((day, category), {"date": day, "category": category, "buy": float(r["buyValue"]), "sell": float(r["sellValue"]), "net": float(r["netValue"])})
    return list(rows.values())


def _net_matches(rows, raw):
    bad = [r for r in rows if abs(r["buy"] - r["sell"] - r["net"]) > TOLERANCE]
    return f"{len(bad)} flow rows have net different from buy minus sell, first {bad[0]['category']} {bad[0]['date']}" if bad else None


def _both_categories(rows, raw):
    have: dict[str, set] = {}
    for r in rows:
        have.setdefault(r["date"], set()).add(r["category"])
    short = sorted((d, sorted(set(CATEGORIES.values()) - c)) for d, c in have.items() if c != set(CATEGORIES.values()))
    return f"{len(short)} saved days lack a category, first {short[0][0]} lacks {short[0][1][0]}" if short else None


OUTPUT = Output(table="flows", key=("date", "category"), columns=COLUMNS, invariants=(_net_matches, _both_categories))


def _day(by_category: dict) -> dict:
    return {c.lower(): {k: by_category[c][k] for k in ("buy", "sell", "net")} for c in CATEGORIES.values()}


def _shown(rows: list[dict]) -> list[str]:
    return sorted({str(r["date"]) for r in rows})[-SHOWN_DAYS:]


def build_section(rows: list[dict], priced_days: list[str]) -> dict:
    """The `market.flows` section: the last 20 saved days newest first (the first is today's), the first day ever saved, and the
    trading days since the oldest shown day that have prices but no file."""
    days = _shown(rows)
    if not days:
        return {"as_of": None, "since": None, "missing_days": [], "days": []}
    by_day: dict[str, dict] = {}
    for r in rows:
        if str(r["date"]) in days:
            by_day.setdefault(str(r["date"]), {})[r["category"]] = r
    have = {str(r["date"]) for r in rows}
    return {"as_of": days[-1], "since": min(str(r["date"]) for r in rows),
            "missing_days": sorted(d for d in set(priced_days) if d >= days[0] and d not in have),
            "days": [{"date": d, **_day(by_day[d])} for d in reversed(days)]}


def _section(rows, model):
    days = _shown(rows)
    return build_section(rows, model.days("prices_raw", days[0]) if days else [])


SECTIONS = (Section("market", "flows", _section),)
