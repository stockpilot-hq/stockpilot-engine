"""Which tracked stocks are recomputed now (spec #510 phase C, #527). One seam: `select(snapshot)` runs the trigger rules in `RULES` and returns the
tracked stocks any of them named, largest move first, at most `CAP`. A rule is `(Snapshot) -> {isin: reason}`. C2 (#528) adds its triggers (a tagged
story, a sector or Nifty move) by appending rules and the data they read to `Snapshot`; nothing else changes.

Only tracked stocks (holdings and watched, from the Worker's signed read) are ever picked, and only a stock with a forecast made before today's
quote and a quote to price it with. `reference` is the price at the stock's last forecast: yesterday's close for the morning forecast, or the price
of its own last recompute today, so a stock is picked again only when it moves another 2% from there."""
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field

MOVE = 0.02  # a move over this share since the last forecast picks a stock
CAP = 25  # stocks recomputed in one run: each is one KV write, so a wild day stays inside the day's budget (the quota guard still has the last word)


@dataclass(frozen=True)
class Quote:
    symbol: str
    price: float


@dataclass(frozen=True)
class Snapshot:
    day: str  # the quotes' day (IST)
    tracked: frozenset[str]  # ISINs
    quotes: Mapping[str, Quote]  # isin -> the newest quote
    reference: Mapping[str, float]  # isin -> the price at its last forecast
    forecast_day: Mapping[str, str | None]  # isin -> the closing day its last morning forecast reads (None: it has none)
    extra: Mapping[str, object] = field(default_factory=dict)  # data C2's rules read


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


RULES: tuple[Rule, ...] = (price_moved,)


def select(snap: Snapshot, rules: tuple[Rule, ...] = RULES, cap: int = CAP) -> list[Pick]:
    found: dict[str, list[str]] = {}
    for rule in rules:
        for isin, why in rule(snap).items():
            if isin in snap.tracked and isin in snap.quotes and (snap.forecast_day.get(isin) or "9999") < snap.day:
                found.setdefault(isin, []).append(why)
    order = sorted(found, key=lambda i: (-abs(_move(snap, i)), i))[:cap]
    return [Pick(i, snap.quotes[i].symbol, snap.quotes[i].price, tuple(found[i])) for i in order]
