"""corporate_actions: every dividend, bonus, split, buy-back, rights issue and demerger NSE lists for the whole market -> model table
`corporate_actions` (#438, ADR 0024). Prices stay unadjusted; this table adjusts them on read (#454).

Whole-market, not per stock: one call of NSE's `corporates-corporateActions` answers every stock for a window of ex-dates (about 80 KB for two
months), so the 1996 backfill is 31 calls (a year each) and a normal day is one, against about 2,600 one-second calls a stock at a time. A normal
day's window also looks 90 days ahead, so an ex-date is known the day NSE lists it. Paced like the other NSE JSON calls (1.1 s), the first 429
stops the sweep and keeps what arrived.

Append-only with `known_from` (ADR 0012): a row is one action (stock, ex-date, the exchange's subject); a revised record date appends a new row.
NSE's answer carries no announcement time, so `known_from` is the day we first saw the action; backfilled history is known from the backfill day.
The cash per share of a dividend is read from the subject text: the recorded answer has no per-share field of its own (face value is the only
structured number), so the subject is the only place it lives. `share_factor` is how many shares one becomes (bonus 1:1 gives 2, split Rs 10 to Rs 2 gives 5)."""
import json
import re
from dataclasses import replace
from datetime import date, datetime, timedelta
from urllib.parse import urlsplit

from stockpilot.jobs.events.exchange import NSE_POLICY as NSE_JSON
from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Item, Output, Source, Window

API = "https://www.nseindia.in/api/corporates-corporateActions?index=equities&from_date={start}&to_date={end}"
FIRST_DAY = "1996-01-01"  # NSE's lists reach back to its first years (source map X4)
LOOK_AHEAD_DAYS = 90
SOURCE = "nse"
POLICY = replace(NSE_JSON, halt=(429,))


def _ask(start: date, end: date, day: str) -> Item:
    return Item(API.format(start=start.strftime("%d-%m-%Y"), end=end.strftime("%d-%m-%Y")), day)


def urls(window: Window):
    """One call a calendar year from the window's start; the last reaches 90 days past the window's end."""
    start, last, final = date.fromisoformat(window.start), date.fromisoformat(window.end), date.fromisoformat(window.end) + timedelta(days=LOOK_AHEAD_DAYS)
    while start <= final:
        year_end = date(start.year, 12, 31)
        end = final if last <= year_end else year_end
        yield _ask(start, end, min(end, last).isoformat())
        start = end + timedelta(days=1)


SOURCES = [Source("x4", urls=urls, policy=POLICY, first_day=FIRST_DAY)]
READS = ("master",)  # a row the exchange left without an ISIN is placed by its symbol

COLUMNS = {"symbol": "string", "isin": "string", "ex_date": "date", "record_date": "date", "kind": "string", "subject": "string",
           "amount": "float64", "share_factor": "float64", "face_value": "float64", "source": "string", "known_from": "date"}
OUTPUT = Output(table="corporate_actions", key=("isin", "ex_date", "subject"), columns=COLUMNS, revisable=True)

_RS = re.compile(r"\b(?:rs|re)(?![a-z])\.?\s*-?\s*(\d+(?:\.\d+)?)", re.IGNORECASE)  # NSE writes "Rs 5", "Re. 1" and "Rs. - 2.80"
_BONUS = re.compile(r"bonus\s+(\d+)\s*:\s*(\d+)", re.IGNORECASE)
_SPLIT = re.compile(r"\b(?:rs|re)(?![a-z])\.?\s*(\d+(?:\.\d+)?)\D*?\bto\s+(?:rs|re)(?![a-z])\.?\s*(\d+(?:\.\d+)?)", re.IGNORECASE)  # "From Rs 10 To Re 1", "Fv Split Rs.10/- To Rs.2"


def _bonus_factor(s: str) -> float | None:
    m = _BONUS.search(s)
    return (int(m[1]) + int(m[2])) / int(m[2]) if m and int(m[2]) else None


def read_subject(subject: str) -> tuple[str, float | None, float | None]:
    """(kind, cash per share, share factor) from the exchange's subject text."""
    s = re.sub(r"\.{2,}", ".", subject or "")  # the exchange types "Re 0..30" and "Rs 62..50"
    if re.search(r"spl(?:i)?t|sub-?division", s, re.IGNORECASE) and (m := _SPLIT.search(s)) and float(m[2]):
        bonus = _bonus_factor(s) or 1.0  # "Bonus 1:1/Face Value Split From Rs 10 To Re 1": both happen on the one ex-date
        return "split", None, round(float(m[1]) / float(m[2]) * bonus, 6)  # before the dividend branch: "Interim Div - Rs 6/- + Face Value Split From Rs 10 To Re 1" is a split
    if _BONUS.search(s) and _bonus_factor(s):
        return "bonus", None, _bonus_factor(s)  # "Bonus 1:1/Dividend- Rs 7": the share count moves the price, the cash is a lesser thing on the same day
    if re.search(r"dividend", s, re.IGNORECASE):
        return "dividend", round(sum(float(a) for a in _RS.findall(s)), 4) or None, None
    if re.search(r"spl(?:i)?t|sub-?division", s, re.IGNORECASE):
        return "split", None, None  # no face values in the subject: a split whose ratio the exchange did not write
    if re.search(r"buy\s*back", s, re.IGNORECASE):
        return "buyback", None, None
    if re.search(r"rights", s, re.IGNORECASE):
        return "rights", None, None
    if re.search(r"demerger", s, re.IGNORECASE):
        return "demerger", None, None
    return "other", None, None


def _day(text):
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime((text or "").strip().title(), fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _face_value(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


class PlacedActions(list):
    """The actions that have an ISIN, with the count no ISIN could be found for riding along to `also`."""

    def __init__(self, kept: list[dict], unplaced: int):
        super().__init__(kept)
        self.unplaced = unplaced
        self.unread = sum(1 for r in kept if (r["kind"] == "dividend" and r["amount"] is None) or (r["kind"] in ("split", "bonus") and r["share_factor"] is None))


def transform(raw, tables):
    seen: dict[tuple, dict] = {}
    for f in raw.get("x4", []):
        for r in json.loads(f.body) or []:
            ex = _day(r.get("exDate"))
            if not ex or not r.get("symbol"):
                continue  # a meeting or a notice with no ex-date is not an action
            kind, amount, factor = read_subject(r.get("subject", ""))
            seen.setdefault((r["symbol"], ex, r["subject"]), {
                "symbol": r["symbol"], "isin": (r.get("isin") or "").strip(), "date": ex, "ex_date": ex, "record_date": _day(r.get("recDate")),
                "kind": kind, "subject": r["subject"], "amount": amount, "share_factor": factor, "face_value": _face_value(r.get("faceVal")), "source": SOURCE})
    rows = list(seen.values())
    kept, dropped = with_isin(rows, alias_table(tables["master"], [r for r in rows if r["isin"]]))
    return PlacedActions([{k: v for k, v in r.items() if k != "date"} for r in kept], len(dropped))


def also(rows, raw, tables):
    return Extra(notes={"unplaced": rows.unplaced, "unread": rows.unread})
