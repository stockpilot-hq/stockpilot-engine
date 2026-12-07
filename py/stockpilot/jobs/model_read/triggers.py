"""Which stocks the model reads today (spec #426, #447): a stock is read only when something happened to it, and at most `cap` a day.

A trigger is one of: the mechanical verdict changed since the last forecast; the close went through a level that forecast named; a large
tagged story, new results or a filing arrived; the stock is just outside the Ideas list and climbing. Only stocks with a forecast today are
read. Order: stocks needing action (a verdict changed, a level crossed), then ideas, then the other changes; inside a tier the stock with
more triggers first, then by symbol. A public Job never sees what the owners hold or watch, so the Worker's owner read raises the ones on
Today and the Watchlist; the tiers are what code can say alone."""
from dataclasses import dataclass
from datetime import date, timedelta

from stockpilot.jobs.rank import TOP

IDEAS_TOP = TOP  # the Ideas list holds the top candidates of the rank
IDEAS_MARGIN = 10  # "about to enter": this many places below the list
NEWS_DAYS = 2  # a story, filing or result is new for this many days, the day itself included
NO_VIEW = "No view yet"
TIERS = ("action", "ideas", "changed")
LEVELS = ("up_at", "down_at", "sell_at_once_at", "could_rise_to")


@dataclass(frozen=True)
class Pick:
    isin: str
    symbol: str
    tier: str
    triggers: tuple[str, ...]


def _by_isin_newest(rows: list[dict], day: str) -> tuple[dict[str, dict], dict[str, dict]]:
    """(today's row, the newest earlier row) by ISIN. Within a day the shortest horizon is the call shown."""
    today: dict[str, dict] = {}
    earlier: dict[str, dict] = {}
    for r in sorted(rows, key=lambda r: (str(r["date"]), -(r.get("horizon_days") or 0))):
        d = str(r["date"])
        if d == day:
            today[r["isin"]] = r
        elif d < day:
            earlier[r["isin"]] = r
    return today, earlier


def _crossed(close: float, prev_close: float, level: float) -> bool:
    return prev_close < level <= close or close <= level < prev_close


def _fresh(day: str, stamp: str) -> bool:
    since = (date.fromisoformat(day) - timedelta(days=NEWS_DAYS - 1)).isoformat()
    return since <= str(stamp)[:10] <= day


def choose(*, forecasts: list[dict], ranks: list[dict], prices: dict[str, tuple[float, float]], stories: list[dict], results: list[dict],
           filings: list[dict], day: str, cap: int, done: set[str]) -> list[Pick]:
    """`forecasts` and `ranks`: rows of the calls history (kind forecast and rank) for the last days. `prices`: ISIN -> (close, previous close)
    of the day. `stories`: {isin, size, published_at} per tagged story; `results`: {isin, filed_on}; `filings`: {isin, published_at}.
    `done`: ISINs already read today, which count against `cap`. Returns the picks in reading order."""
    now, before = _by_isin_newest(forecasts, day)
    rank_now, rank_before = _by_isin_newest(ranks, day)
    found: dict[str, list[str]] = {isin: [] for isin in now}

    def add(isin: str, trigger: str) -> None:
        if isin in found and trigger not in found[isin]:
            found[isin].append(trigger)

    for isin, cur in now.items():
        prev = before.get(isin)
        if prev and NO_VIEW not in (cur["verdict"], prev["verdict"]) and cur["verdict"] != prev["verdict"]:
            add(isin, "verdict changed")
        if prev and isin in prices:
            close, prev_close = prices[isin]
            if any(prev.get(k) is not None and _crossed(close, prev_close, prev[k]) for k in LEVELS):
                add(isin, "level crossed")
    for s in stories:
        if s["size"] == "large" and _fresh(day, s["published_at"]):
            add(s["isin"], "large story")
    for r in results:
        if _fresh(day, r["filed_on"]):
            add(r["isin"], "new results")
    for f in filings:
        if _fresh(day, f["published_at"]):
            add(f["isin"], "filing")
    for isin, cur in rank_now.items():
        prev = rank_before.get(isin)
        if IDEAS_TOP < cur["rank"] <= IDEAS_TOP + IDEAS_MARGIN and (prev is None or cur["rank"] < prev["rank"]):
            add(isin, "about to enter Ideas")

    def tier(t: list[str]) -> str:
        return "action" if {"verdict changed", "level crossed"} & set(t) else "ideas" if "about to enter Ideas" in t else "changed"

    picks = [Pick(isin, now[isin]["symbol"], tier(t), tuple(t)) for isin, t in found.items() if t and isin not in done]
    picks.sort(key=lambda p: (TIERS.index(p.tier), -len(p.triggers), p.symbol, p.isin))
    return picks[:max(cap - len(done), 0)]
