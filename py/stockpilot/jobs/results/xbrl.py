"""The figures of one integrated-filing XBRL file: the three-month column of the quarter it reports, in rupees crore.
A company files `RevenueFromOperations`, `ProfitLossForPeriod` and its basic EPS; a bank files total `Income` and its own profit and
EPS tags. The first tag a file has wins; a figure the file does not give is None, never a guess. The year-to-date column (a context of
more than three months) and any figure broken down by a segment are never read."""
import xml.etree.ElementTree as ET
from datetime import date

CRORE = 1e7
REVENUE = ("RevenueFromOperations", "Income")
PROFIT = ("ProfitLossForPeriod", "ProfitLossForThePeriod")
EPS = ("BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations", "BasicEarningsPerShareAfterExtraordinaryItems",
       "BasicEarningsPerShareBeforeExtraordinaryItems")
QUARTER_DAYS = range(80, 101)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _quarter_contexts(root) -> dict[str, date]:
    """context id -> period end, for the plain three-month contexts (no dimension)."""
    found = {}
    for ctx in root.iter():
        if _local(ctx.tag) != "context":
            continue
        parts = {_local(e.tag): (e.text or "").strip() for e in ctx.iter()}
        if "segment" in parts or "scenario" in parts:
            continue
        try:
            start, end = date.fromisoformat(parts["startDate"]), date.fromisoformat(parts["endDate"])
        except (KeyError, ValueError):
            continue
        if (end - start).days in QUARTER_DAYS:
            found[ctx.get("id")] = end
    return found


def parse(body: bytes) -> dict | None:
    """{period_end, revenue_cr, profit_cr, eps} of a results file, or None when it is not one. No DTDs are read: nothing
    legitimate needs one, and it keeps entity bombs out."""
    if b"<!DOCTYPE" in body[:4096].upper() or b"<!ENTITY" in body.upper():
        return None
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        return None
    contexts = _quarter_contexts(root)
    values: dict[str, dict[date, float]] = {}
    for el in root.iter():
        end = contexts.get(el.get("contextRef"))
        text = (el.text or "").strip()
        if end is None or not text:
            continue
        try:
            values.setdefault(_local(el.tag), {}).setdefault(end, float(text.replace(",", "")))
        except ValueError:
            continue
    wanted = {t for group in (REVENUE, PROFIT, EPS) for t in group}
    ends = {end for tag, by_end in values.items() if tag in wanted for end in by_end}
    if not ends:
        return None
    period_end = max(ends)

    def pick(tags):
        return next((values[t][period_end] for t in tags if period_end in values.get(t, {})), None)

    revenue, profit = pick(REVENUE), pick(PROFIT)
    crore = lambda v: None if v is None else round(v / CRORE, 2)
    return {"period_end": period_end, "revenue_cr": crore(revenue), "profit_cr": crore(profit), "eps": pick(EPS)}
