"""Which tracked stocks are recomputed now (spec #510 phase C, #527). One seam: `select(snapshot)` runs the trigger rules in `RULES` and returns the
tracked stocks any of them named, largest move first, at most `CAP`. A rule is `(Snapshot) -> {isin: reason}`. C2 (#528) added a tagged story or filing, a sector move and a Nifty move the same way.

Only tracked stocks (holdings and watched, from the Worker's signed read) are ever picked, and only a stock with a forecast made before today's
quote and a quote to price it with. `reference` is the price at the stock's last forecast: yesterday's close for the morning forecast, or the price
of its own last recompute today, so a stock is picked again only when it moves another 2% from there."""
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from statistics import median

IST = timezone(timedelta(hours=5, minutes=30))
NEVER = datetime.min.replace(tzinfo=IST)

MOVE = 0.02  # a move over this share since the last forecast picks a stock
SECTOR_MOVE = 0.02  # a sector (the median day change of its stocks) that moved this far since a stock's last recompute picks the tracked stocks in it
NIFTY_MOVE = 0.015  # the same for the market: the median day change of every quoted stock stands for the Nifty (the index tables are daily, so they cannot say what it did this hour)
MIN_SECTOR = 5  # stocks a sector needs in the quotes before its move counts
MIN_MARKET = 50  # quoted stocks the market's move needs
OPEN = "09:15"  # a story or filing before the open is already in the morning forecast
CAP = 25  # stocks recomputed in one run: each is one KV write, so a wild day stays inside the day's budget (the quota guard still has the last word)


@dataclass(frozen=True)
class Quote:
    symbol: str
    price: float


@dataclass(frozen=True)
class Moves:
    """The sector and market day changes as they stand now, and as each stock saw them at its last recompute."""

    sector_of: Mapping[str, str] = field(default_factory=dict)  # isin -> sector
    sector: Mapping[str, float] = field(default_factory=dict)  # sector -> day change
    sector_seen: Mapping[str, float] = field(default_factory=dict)  # isin -> its sector's change at its last recompute
    nifty: float | None = None  # the market's day change
    nifty_seen: Mapping[str, float] = field(default_factory=dict)  # isin -> the market's change at its last recompute


@dataclass(frozen=True)
class Snapshot:
    day: str  # the quotes' day (IST)
    tracked: frozenset[str]  # ISINs
    quotes: Mapping[str, Quote]  # isin -> the newest quote
    reference: Mapping[str, float]  # isin -> the price at its last forecast
    forecast_day: Mapping[str, str | None]  # isin -> the closing day its last morning forecast reads (None: it has none)
    quoted_at: Mapping[str, str] = field(default_factory=dict)  # isin -> the time of its quote
    news_at: Mapping[str, datetime] = field(default_factory=dict)  # isin -> its newest tagged story or filing today
    last_at: Mapping[str, datetime] = field(default_factory=dict)  # isin -> its last recompute today
    moves: Moves = Moves()


Rule = Callable[[Snapshot], dict[str, str]]


@dataclass(frozen=True)
class Pick:
    isin: str
    symbol: str
    price: float
    triggers: tuple[str, ...]


def _move(snap: Snapshot, isin: str) -> float:
    ref = snap.reference.get(isin)
    return snap.quotes[isin].price / ref - 1 if ref else 0.0


def price_moved(snap: Snapshot) -> dict[str, str]:
    """A stock whose quote is more than 2% from the price at its last forecast."""
    return {i: f"price moved {_move(snap, i) * 100:.1f}%" for i in snap.quotes if abs(_move(snap, i)) > MOVE}


def moves(changes: Mapping[str, float], sector_of: Mapping[str, str]) -> tuple[float | None, dict[str, float]]:
    """The market's and each sector's day change from the stocks' own (`isin -> close / prev_close - 1`): the median, so one wild stock moves neither.
    A sector with fewer than `MIN_SECTOR` quoted stocks is left out, and the market is None below `MIN_MARKET` stocks."""
    by_sector: dict[str, list[float]] = {}
    for isin, change in changes.items():
        if sector_of.get(isin):
            by_sector.setdefault(sector_of[isin], []).append(change)
    market = median(changes.values()) if len(changes) >= MIN_MARKET else None
    return market, {s: median(v) for s, v in by_sector.items() if len(v) >= MIN_SECTOR}


def when(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=IST)


def new_story(snap: Snapshot) -> dict[str, str]:
    """A story or filing tagged to a stock after the open and after the stock's last recompute today."""
    floor = datetime.fromisoformat(f"{snap.day}T{OPEN}:00+05:30")
    return {i: "new story or filing" for i, t in snap.news_at.items() if when(t) > max(floor, when(snap.last_at[i]) if i in snap.last_at else floor)}


def sector_moved(snap: Snapshot) -> dict[str, str]:
    """A stock whose sector's day change is more than 2% from what it was at the stock's last recompute."""
    m = snap.moves
    return {i: f"sector moved {m.sector[s] * 100:.1f}%" for i, s in m.sector_of.items() if s in m.sector and abs(m.sector[s] - m.sector_seen.get(i, 0.0)) > SECTOR_MOVE}


def nifty_moved(snap: Snapshot) -> dict[str, str]:
    """Every stock, when the market's day change is more than 1.5% from what it was at the stock's last recompute."""
    now, seen = snap.moves.nifty, snap.moves.nifty_seen
    return {i: f"Nifty moved {now * 100:.1f}%" for i in snap.quotes if now is not None and abs(now - seen.get(i, 0.0)) > NIFTY_MOVE}


RULES: tuple[Rule, ...] = (price_moved, new_story, sector_moved, nifty_moved)


def select(snap: Snapshot, rules: tuple[Rule, ...] = RULES, cap: int = CAP) -> list[Pick]:
    found: dict[str, list[str]] = {}
    for rule in rules:
        for isin, why in rule(snap).items():
            if isin in snap.tracked and isin in snap.quotes and (snap.forecast_day.get(isin) or "9999") < snap.day:
                found.setdefault(isin, []).append(why)
    order = sorted(found, key=lambda i: (-abs(_move(snap, i)), i))[:cap]
    return [Pick(i, snap.quotes[i].symbol, snap.quotes[i].price, tuple(found[i])) for i in order]
