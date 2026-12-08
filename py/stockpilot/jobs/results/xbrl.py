"""The figures of one XBRL results file: the three-month column of the quarter the filing index names, in rupees crore.
A company files `RevenueFromOperations`, `ProfitLossForPeriod` and its basic EPS; a bank files total `Income` and its own profit and
EPS tags. The first tag a file has wins; a figure the file does not give is None, never a guess. The year-to-date column (a context of
more than three months) and any figure broken down by a segment or other dimension are never read.

Beside the result the file gives what a company's value is worked out from (#535): the paid-up share capital and face value (every
quarter), and, in the half-yearly filings that carry a balance sheet, the owners' equity and the borrowings at the quarter's end (an
instant context), plus total expenses and finance costs. Each is None when the file lacks it; a bank's quarterly file has the share
capital but no balance sheet, and no total expenses, so those stay None."""
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, timedelta

CRORE = 1e7
REVENUE = ("RevenueFromOperations", "Income")  # a bank has no revenue from operations: its total income
PROFIT = ("ProfitLossForPeriod", "ProfitLossForThePeriod")
PBT = ("ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax")
EXPENSES = ("Expenses",)
FINANCE = ("FinanceCosts",)
PAID_UP = ("PaidUpValueOfEquityShareCapital", "EquityShareCapital")  # the share-capital line of the quarter, else the balance sheet's
FACE_VALUE = ("FaceValueOfEquityShareCapital",)
EQUITY = ("EquityAttributableToOwnersOfParent", "Equity")  # the owners' equity, else all of it (a company with no subsidiaries files only the second)
BORROWINGS = (("Borrowings",), ("BorrowingsNoncurrent", "BorrowingsCurrent"))  # one total, else the long-term and short-term lines added
EPS = ("BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsPerShareAfterExtraordinaryItems",
       "BasicEarningsPerShareBeforeExtraordinaryItems")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _num(text):
    try:
        return float(str(text).replace(",", ""))
    except (TypeError, ValueError):
        return None


def _instants(root, end: date, defined: set[str]) -> list[str]:
    """The contexts that hold the balance sheet at the quarter's end: an instant on that day, no dimension. NSE's standard `OneI` stands in
    when the file never defines it."""
    found = []
    for c in root.iter():
        if _local(c.tag) != "context" or any("Member" in _local(x.tag) for x in c.iter()):
            continue
        p = {_local(e.tag): (e.text or "").strip() for e in c.iter()}
        try:
            if date.fromisoformat(p["instant"]) == end:
                found.append(c.get("id"))
        except (KeyError, ValueError):
            continue
    return found or ([] if "OneI" in defined else ["OneI"])


def read_quarter(blob: bytes, period_end: str) -> dict | None:
    """{revenue_cr, profit_cr, pbt_cr, eps, and the share capital, equity, debt and cost figures above} of the quarter ending `period_end`, or None when the file has no such quarter or is not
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
    at_end = _instants(root, end, defined)
    values: dict[str, dict[str, float]] = defaultdict(dict)  # element -> context -> value
    for e in root.iter():
        if e.get("contextRef") in quarter + at_end and (v := _num(e.text)) is not None:
            values[_local(e.tag)].setdefault(e.get("contextRef"), v)

    def first(names, scale=1.0, contexts=quarter):
        for n in names:
            if n in values and (c := next((c for c in contexts if c in values[n]), None)):
                return round(values[n][c] / scale, 2)
        return None

    def borrowings():
        for names in BORROWINGS:
            parts = [first((n,), CRORE, at_end) for n in names]
            if any(p is not None for p in parts):
                return round(sum(p for p in parts if p is not None), 2)
        return None

    out = {"revenue_cr": first(REVENUE, CRORE), "profit_cr": first(PROFIT, CRORE), "pbt_cr": first(PBT, CRORE), "eps": first(EPS)}
    out |= {"paid_up_cr": first(PAID_UP, CRORE, quarter + at_end), "face_value": first(FACE_VALUE, 1.0, quarter + at_end),
            "equity_cr": first(EQUITY, CRORE, at_end), "borrowings_cr": borrowings(),
            "expenses_cr": first(EXPENSES, CRORE), "finance_costs_cr": first(FINANCE, CRORE)}
    return out if out["revenue_cr"] is not None or out["profit_cr"] is not None else None
