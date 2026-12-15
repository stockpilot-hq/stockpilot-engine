"""Red flags (docs/research/signals.md: "flags, not rank inputs"): a warning sign caps a stock's rank, it never zeroes it and never sits in a Family.
Five flags, in this order: `thin` (among the thinnest traded of the ranked stocks), `surveillance` (on the exchange's ASM or GSM list), `pledge` (a heavy share of the promoters' holding pledged: forced sales, a risk and not a return score), `volume` (the last day's volume is a spike
against the stock's own norm), `delivery` (an extreme share of the day's volume taken for delivery). The thresholds are judgement, not fitted
to data. Pure numbers: the Job reads the table and the prices and hands the figures over."""
from datetime import date

import numpy as np

from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR

CAP = 100  # the best place a flagged stock can hold: it can never reach Ideas (the top 40)
THIN_SHARE = 0.05  # the thinnest twentieth of the stocks that pass the liquidity floor is flagged `thin` (a red flag is rare: GLOSSARY, at most 10% of the universe)...
THIN_MOST = 5 * LIQUIDITY_FLOOR  # ...and only a stock under 5 crore of median daily turnover: in a market of liquid stocks nobody is thin
VOLUME_SPIKE = 10.0  # the last day's volume at least this many times the median of the sixty days before it
HEAVY_PLEDGE = 25.0  # percent of the promoters' holding pledged (docs/research/trial-data-caveats.md: this edge flagged 17 of 500)
EXTREME_DELIVERY = 90.0  # percent of the last day's volume taken for delivery
BASELINE_DAYS, MIN_BASELINE = 60, 20
SURVEILLANCE_FRESH_DAYS = 7  # a list older than this against the price day is a fetch that stopped: no flag from it
PLEDGE_FRESH_DAYS = 100  # the pledge figures come with the quarter's filing: one older than this against the price day is stale, no flag from it


def trading_figures(days: list[dict]) -> dict[str, float | None]:
    """The two figures a stock's last day gives the flags, from its rows oldest first (`one_per_day`): `volume_ratio` (the last day's volume over
    the median of the sixty before it; None under twenty of them) and `delivery_pct` (None when the exchange's file gave none)."""
    if not days:
        return {"volume_ratio": None, "delivery_pct": None}
    before = [d["volume"] for d in days[-BASELINE_DAYS - 1 : -1] if d.get("volume")]
    last = days[-1].get("volume")
    ratio = float(last / np.median(before)) if last is not None and len(before) >= MIN_BASELINE else None
    return {"volume_ratio": ratio, "delivery_pct": days[-1].get("delivery_pct")}


def thin_below(liq: np.ndarray) -> float:
    """The median turnover under which a stock is `thin`: the `THIN_SHARE` quantile of the stocks that have one, never above `THIN_MOST` (NaN: none has)."""
    ok = liq[np.isfinite(liq)]
    return float(min(np.quantile(ok, THIN_SHARE), THIN_MOST)) if len(ok) else float("nan")


def flags_of(*, liq: float, thin_below: float, volume_ratio: float | None, delivery_pct: float | None, surveillance: bool, pledged_pct: float | None = None) -> list[str]:
    """The red flags a stock carries, in the fixed order of this module's doc. A figure the exchange did not give (`pledged_pct` None: the feed lists only companies with a pledge) is no flag."""
    out = []
    if np.isfinite(liq) and liq < thin_below:
        out.append("thin")
    if surveillance:
        out.append("surveillance")
    if pledged_pct is not None and pledged_pct >= HEAVY_PLEDGE:
        out.append("pledge")
    if volume_ratio is not None and volume_ratio >= VOLUME_SPIKE:
        out.append("volume")
    if delivery_pct is not None and delivery_pct >= EXTREME_DELIVERY:
        out.append("delivery")
    return out


def cap_scores(score: np.ndarray, flagged: np.ndarray, cap: int | None = None) -> np.ndarray:
    """The scores with each flagged stock held just under the clean stock before place `cap`, so the best place a flagged stock can take is
    `cap` (below every clean stock when there are fewer than that). Clean stocks and a flagged stock already lower keep their score, and a stock
    with no score stays unscored."""
    cap = CAP if cap is None else cap
    clean = np.sort(score[np.isfinite(score) & ~flagged])[::-1]
    k = min(cap - 1, len(clean))
    if k < 1:
        return score
    ceiling = np.nextafter(clean[k - 1], -np.inf)
    return np.where(flagged & np.isfinite(score), np.minimum(score, ceiling), score)


def surveillance_now(rows: list[dict], as_of: str) -> set[str]:
    """The ISINs on the newest surveillance list (`rows`: date and isin), or none when the newest list is more than `SURVEILLANCE_FRESH_DAYS`
    older than the price day `as_of` (the fetch stopped: a stale list would flag stocks that have left it) or no list was ever fetched."""
    if not rows:
        return set()
    newest = max(r["date"] for r in rows)
    if (date.fromisoformat(as_of) - newest).days > SURVEILLANCE_FRESH_DAYS:
        return set()
    return {r["isin"] for r in rows if r["date"] == newest}


def pledged_now(rows: list[dict], as_of: str) -> dict[str, float]:
    """The pledged percent of each stock on the newest pledge list (`rows`: date, isin, pledged_pct), or none when the newest list is more than
    `PLEDGE_FRESH_DAYS` older than the price day `as_of` or no list was ever fetched."""
    if not rows:
        return {}
    newest = max(r["date"] for r in rows)
    if (date.fromisoformat(as_of) - newest).days > PLEDGE_FRESH_DAYS:
        return {}
    return {r["isin"]: r["pledged_pct"] for r in rows if r["date"] == newest and r["pledged_pct"] is not None}
