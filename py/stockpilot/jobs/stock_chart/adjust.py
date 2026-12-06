"""Prices adjusted on read (ADR 0012, ADR 0024, #418, #454). `prices_raw` stays as fetched; this turns one stock's priced days into a
split- and bonus-adjusted close and, for a stock that paid dividends, a with-dividend (total-return) close, both anchored on the latest real close.

A split or bonus is taken from the `corporate_actions` table when it lists one. Where it lists none, the exchange's own previous close
(corrected on most ex-dates) and `split_ratio`'s reading of an uncorrected split stay as the fallback. A dividend never moves the adjusted
close (the drop is real); it adds the cash back to the with-dividend close on its ex-date. NSE's previous close is not corrected for cash
dividends, so the fallback step is the plain day's move there."""
from bisect import bisect_left
from dataclasses import dataclass

import numpy as np

SPLIT_TOLERANCE = 0.15  # how far from exactly 1/k an uncorrected split day may close (the stock also moves that day)


def split_ratio(prev: dict, day: dict) -> int | None:
    """The k of a k-for-1 split or bonus the exchange's file shows on `day` without correcting its previous close: the close
    fell to about 1/k of the day before, the previous close is that day's own raw close, and the volume rose with the share
    count (a real crash of the same size does not). None otherwise."""
    if not prev["close"] or not day["close"] or abs(day["prev_close"] / prev["close"] - 1) > 0.005:
        return None
    k = round(prev["close"] / day["close"])
    shows = k >= 2 and abs(day["close"] * k / prev["close"] - 1) <= SPLIT_TOLERANCE
    return k if shows and (day["volume"] or 0) >= k / 2 * (prev["volume"] or 0) else None


@dataclass(frozen=True)
class Adjusted:
    """Per priced day, the factor taking the raw price to the adjusted one; `total` is the same for the with-dividend close, None when no
    dividend falls inside the priced days."""

    factor: list[float]
    total: list[float] | None


def _on_ex_dates(days: list[dict], actions) -> tuple[dict[int, float], dict[int, float]]:
    """({day index: share factor}, {day index: cash per share}) of the actions that fall inside the priced days. An ex-date with no price that
    day counts from the next priced day; one on or before the first day, or after the last, changes nothing."""
    dates = [str(d["date"]) for d in days]
    shares: dict[int, float] = {}
    cash: dict[int, float] = {}
    for a in actions:
        i = bisect_left(dates, str(a["ex_date"]))
        if i < 1 or i >= len(days):
            continue
        if a["kind"] in ("split", "bonus") and a.get("share_factor") and a["share_factor"] > 0:
            shares[i] = shares.get(i, 1.0) * a["share_factor"]
        elif a["kind"] == "dividend" and a.get("amount"):
            cash[i] = cash.get(i, 0.0) + a["amount"]
    return shares, cash


def adjust(days: list[dict], actions=()) -> Adjusted:
    """`days` is `one_per_day`'s answer (oldest first); `actions` are the stock's `corporate_actions` rows (ex_date, kind, share_factor, amount)."""
    shares, cash = _on_ex_dates(days, actions)

    def step(i: int, p: dict, d: dict) -> float:
        if i in shares:
            return d["close"] * shares[i] / p["close"]
        k = split_ratio(p, d) if d["prev_close"] else None
        if k:
            return d["close"] * k / p["close"]
        return d["close"] / d["prev_close"] if d["prev_close"] and d["prev_close"] > 0 else d["close"] / p["close"]

    steps = [step(i, p, d) for i, (p, d) in enumerate(zip(days, days[1:]), start=1)]
    last = days[-1]["close"]

    def factors(moves: list[float]) -> list[float]:
        cum = np.cumprod([1.0, *moves])
        return [float(cum[i] / cum[-1] * last / d["close"]) for i, d in enumerate(days)]

    total = None
    if cash:
        total = factors([s + cash.get(i, 0.0) * shares.get(i, 1.0) / days[i - 1]["close"] for i, s in enumerate(steps, start=1)])
    return Adjusted(factors(steps), total)


def adjustment(days: list[dict], actions=()) -> list[float]:
    """The split- and bonus-adjusted factor alone: what the model's panel and the chart's candles use."""
    return adjust(days, actions).factor
