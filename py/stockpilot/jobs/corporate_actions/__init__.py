"""corporate_actions: every dividend, bonus, split, rights issue and buy-back NSE lists for every stock on the master list
(X4 `corporates-corporateActions`, one answer per stock for the whole run window) -> model table `corporate_actions`.

A Job on the platform (ADR 0018). Rows are keyed by stock, ex-date and the exchange's own subject text. `kind` and the two numbers
are read from the subject: `amount` is the cash per share of a dividend (two dividends in one subject add up), `share_factor` is how
many shares one share becomes (a 1:1 bonus gives 2, a split of Rs 10 to Rs 2 gives 5). An action with no ex-date (a meeting, a
record-date-only notice) is not a row. A later daily run asks from the day after the watermark."""
import json
import re
import zlib
from datetime import datetime
from urllib.parse import quote

from stockpilot.jobs.announcements import NSE_POLICY
from stockpilot.platform.job import Item, Output, Source, Window

API = "https://www.nseindia.in/api/corporates-corporateActions?index=equities&symbol={symbol}&from_date={start}&to_date={end}"
FIRST_DAY = "1996-01-01"  # NSE's lists reach back to its first years; the report names the earliest action that came back
PARTS = 8  # one answer per stock all day-stamped with the run's end: eight releases a year keep each under the 900-file limit


def urls(symbol: str, window: Window):
    start, end = (datetime.fromisoformat(d).strftime("%d-%m-%Y") for d in (window.start, window.end))
    yield Item(API.format(symbol=quote(symbol, safe=""), start=start, end=end), window.end, part=str(zlib.crc32(symbol.encode()) % PARTS))


AFTER = ("master",)  # the per-stock requests are named from the master list
SOURCES = [Source("x4", symbol_urls=urls, policy=NSE_POLICY, first_day=FIRST_DAY)]

COLUMNS = {"symbol": "string", "isin": "string", "ex_date": "date", "record_date": "date", "kind": "string", "subject": "string",
           "amount": "float64", "share_factor": "float64"}
OUTPUT = Output(table="corporate_actions", key=("symbol", "ex_date", "subject"), columns=COLUMNS)

_RS = re.compile(r"rs\.?\s*([\d.]+)", re.IGNORECASE)
_BONUS = re.compile(r"bonus\s+(\d+)\s*:\s*(\d+)", re.IGNORECASE)
_SPLIT = re.compile(r"from\s+rs\.?\s*([\d.]+).*?to\s+rs\.?\s*([\d.]+)", re.IGNORECASE)


def read_subject(subject: str) -> tuple[str, float | None, float | None]:
    """(kind, cash per share, share factor) from the exchange's subject text."""
    s = subject or ""
    if re.search(r"dividend", s, re.IGNORECASE):
        return "dividend", round(sum(float(a.rstrip(".")) for a in _RS.findall(s)), 4) or None, None
    if m := _BONUS.search(s):
        new, held = int(m[1]), int(m[2])
        return "bonus", None, (new + held) / held if held else None
    if re.search(r"split|sub-?division", s, re.IGNORECASE):
        m = _SPLIT.search(s)
        return "split", None, round(float(m[1].rstrip(".")) / float(m[2].rstrip(".")), 6) if m and float(m[2].rstrip(".")) else None
    if re.search(r"buy\s*back", s, re.IGNORECASE):
        return "buyback", None, None
    if re.search(r"rights", s, re.IGNORECASE):
        return "rights", None, None
    return "other", None, None


def _day(text):
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime((text or "").strip().title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


def transform(raw):
    rows: dict[tuple, dict] = {}
    for f in raw.get("x4", []):
        for r in json.loads(f.body) or []:
            ex = _day(r.get("exDate"))
            if not ex or not r.get("symbol"):
                continue
            kind, amount, factor = read_subject(r.get("subject", ""))
            rows.setdefault((r["symbol"], ex, r["subject"]), {
                "symbol": r["symbol"], "isin": (r.get("isin") or "").strip() or None, "ex_date": ex, "record_date": _day(r.get("recDate")),
                "kind": kind, "subject": r["subject"], "amount": amount, "share_factor": factor})
    return list(rows.values())
