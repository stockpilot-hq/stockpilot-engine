"""indices: NSE index closes (source N4, `ind_close_all_{DDMMYYYY}.csv`, every index with P/E, P/B and dividend yield)
-> model table `index_levels`, and the `indices` section of the `market` payload (the indices plus the day's breadth
from `prices_raw`). A Job on the platform (ADR 0018): it declares SOURCES, transform, OUTPUT, AFTER and PAYLOADS."""
import csv
import io
from datetime import date, datetime, timedelta

from stockpilot.platform.job import Item, Output, Payload, Policy, Source, Window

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


SOURCES = [Source("n4", n4_urls, POLICY)]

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


OUTPUT = Output(table="index_levels", key=("date", "index"), columns=COLUMNS, invariants=(_ordered, _one_row_per_index))


def build_section(levels: list[dict], prices: list[dict]) -> dict:
    """The `market.indices` section: the newest day's indices, that day's breadth, and the recent days that have prices but no index close."""
    days = sorted({str(r["date"]) for r in levels})
    as_of = days[-1] if days else None
    latest = [r for r in levels if str(r["date"]) == as_of]
    eq = [r for r in prices if str(r["date"]) == as_of and r["series"] == "EQ" and r.get("prev_close")]
    breadth = {"advances": sum(r["close"] > r["prev_close"] for r in eq), "declines": sum(r["close"] < r["prev_close"] for r in eq),
               "unchanged": sum(r["close"] == r["prev_close"] for r in eq)}
    have, priced = set(days), {str(r["date"]) for r in prices}
    missing = sorted(d for d in priced if d not in have and (as_of is None or d > as_of or d >= (date.fromisoformat(as_of) - timedelta(days=RECENT_DAYS)).isoformat()))
    return {"as_of": as_of, "missing_days": missing, "breadth": breadth,
            "indices": [{k: r[k] for k in ("close", "change_pct", "pe", "pb", "div_yield")} | {"name": r["index"]} for r in sorted(latest, key=lambda r: r["index"])]}


def _section(levels, model):
    days = sorted({str(r["date"]) for r in levels})
    since = (date.fromisoformat(days[-1]) - timedelta(days=RECENT_DAYS)).isoformat() if days else None
    return build_section(levels, model.rows("prices_raw", ["date", "series", "close", "prev_close"], since))


PAYLOADS = (Payload("market", "indices", _section),)
