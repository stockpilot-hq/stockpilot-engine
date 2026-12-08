"""One stock's `valuation` section (#456): its price-to-earnings figure (the `fundamentals` table's) against
- its own history: the same figure at each of its last (up to) 20 quarter ends, the unadjusted close on the quarter end over the basic EPS of the
  four quarters ending then (the `results` table), and
- its sector: the middle figure of the other stocks in its sector (the master list's industry) (five or more).
Each comparison is None when its source gave too little, and a stock with neither has no section. "Below" and "above" mean more than 15% under or over
the middle figure. A history point needs four consecutive quarters on one basis (consolidated or standalone, never a mix) adding to a profit, a close
within a week of the quarter end, and no split or bonus from the year before it until the last of those four quarters was filed (EPS filed before
a split and the close after it, or the close before it and EPS filed after it, are on different share counts)."""
from bisect import bisect_right
from datetime import date, timedelta
from statistics import median

MIN_POINTS = 8  # two years of quarter ends
MAX_POINTS = 20  # five years
MIN_PEERS = 5
NEAR = 0.15
CLOSE_WITHIN_DAYS = 7
FILING_LAG_DAYS = 90  # when a quarter has no filing day on record
YEAR_DAYS = 365


def _months(d: date) -> int:
    return d.year * 12 + d.month


def _standing(pe: float, middle: float) -> str:
    return "above" if pe > middle * (1 + NEAR) else "below" if pe < middle * (1 - NEAR) else "near"


def _close_on(days: list[date], closes: list[tuple[date, float]], day: date) -> float | None:
    """The last close on or before `day`, when it is within a week of it. `days` are the dates of `closes`."""
    i = bisect_right(days, day) - 1
    return closes[i][1] if i >= 0 and (day - days[i]).days <= CLOSE_WITHIN_DAYS else None


def own_history(quarters: list[dict], closes: list[tuple[date, float]], split_days: list[date]) -> list[tuple[date, float]]:
    """(quarter end, price-to-earnings) for each quarter end that qualifies, oldest first, the newest MAX_POINTS."""
    by_month = {_months(q["period_end"]): q for q in quarters}
    days = [d for d, _ in closes]
    points = []
    for q in sorted(quarters, key=lambda r: r["period_end"]):
        year = [by_month.get(_months(q["period_end"]) - 3 * k) for k in range(4)]
        if any(r is None or r["eps"] is None or r["basis"] != q["basis"] for r in year):
            continue
        eps = sum(r["eps"] for r in year)
        end = q["period_end"]
        filed = max((r.get("filed_on") or end + timedelta(days=FILING_LAG_DAYS)) for r in year)
        if eps <= 0 or any(end - timedelta(days=YEAR_DAYS) < ex <= filed for ex in split_days):
            continue
        close = _close_on(days, closes, end)
        if close:
            points.append((end, close / eps))
    return points[-MAX_POINTS:]


def build(symbol: str, fields: dict[str, dict], quarters: list[dict], closes: list[tuple[date, float]], split_days: list[date],
          peers: list[float], *, as_of: str, stale: bool) -> dict | None:
    pe = fields["pe"]["number"] if "pe" in fields else None
    if pe is None or pe <= 0:
        return None
    points = own_history(quarters, closes, split_days)
    own = None
    if len(points) >= MIN_POINTS:
        own = {"median": round(median(p for _, p in points), 1), "years": round((points[-1][0] - points[0][0]).days / 365.25, 1), "points": len(points)}
    name = fields["sector"]["text"] if "sector" in fields else None
    sector = {"name": name, "median": round(median(peers), 1), "peers": len(peers)} if name and len(peers) >= MIN_PEERS else None
    if not own and not sector:
        return None
    return {"as_of": as_of, "symbol": symbol, "pe": round(pe, 1), "own": own, "sector": sector,
            "vs_own": _standing(pe, own["median"]) if own else None, "vs_sector": _standing(pe, sector["median"]) if sector else None, "stale": stale}
