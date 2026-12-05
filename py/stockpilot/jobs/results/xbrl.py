"""The figures of one XBRL results file: the three-month column of the quarter the filing index names, in rupees crore.
A company files `RevenueFromOperations`, `ProfitLossForPeriod` and its basic EPS; a bank files total `Income` and its own profit and
EPS tags. The first tag a file has wins; a figure the file does not give is None, never a guess. The year-to-date column (a context of
more than three months) and any figure broken down by a segment or other dimension are never read."""
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, timedelta

CRORE = 1e7
REVENUE = ("RevenueFromOperations", "Income")  # a bank has no revenue from operations: its total income
PROFIT = ("ProfitLossForPeriod", "ProfitLossForThePeriod")
PBT = ("ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax")
EPS = ("BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsPerShareAfterExtraordinaryItems",
       "BasicEarningsPerShareBeforeExtraordinaryItems")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _num(text):
    try:
        return float(str(text).replace(",", ""))
    except (TypeError, ValueError):
        return None


def read_quarter(blob: bytes, period_end: str) -> dict | None:
    """{revenue_cr, profit_cr, pbt_cr, eps} of the quarter ending `period_end`, or None when the file has no such quarter or is not
    XBRL. Only contexts with no dimension count; some files mislabel the year's context with the quarter's dates, so the first
    matching context in the file (the quarter's) wins. Some older files never define the standard `OneD` (quarter) context they
    use: it is read as the quarter when the file defines no context of that name. No DTDs are read: nothing legitimate needs one,
    and it keeps entity bombs out."""
    if b"<!DOCTYPE" in blob[:4096].upper() or b"<!ENTITY" in blob.upper():
        return None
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
