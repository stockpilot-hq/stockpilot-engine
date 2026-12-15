"""The numbers the Factor families read, on a panel of split-adjusted closes: momentum, nearness to the 52-week high, volatility, trend and the
liquidity median, each from the rows up to the day only. Pure numpy; the Forecast (`stockpilot.forecast`) is built on them."""
import warnings
from dataclasses import dataclass

import numpy as np

FIRST_DAY = 252  # the 12-1 month momentum needs a year of closes
SKIP = 21  # the last month is skipped in the momentum
MIN_HISTORY = 240  # closes a stock needs in its last 252 days


@dataclass
class Panel:
    dates: list[str]  # (T,) trading days, oldest first
    symbols: list[str]  # (N,)
    close: np.ndarray  # (T, N) split-adjusted close, NaN where not trading
    value: np.ndarray  # (T, N) traded value, NaN where not trading
    bench: np.ndarray  # (T,) the Nifty 50, filled forward, NaN before its first day
    raw: np.ndarray | None = None  # (T, N) the close as traded (no split or bonus adjustment), NaN where not trading; None: the family that prices a filing is silent
    delivery: np.ndarray | None = None  # (T, N) the share of the day's volume taken for delivery in percent, NaN where the exchange's file gave none; None: not read


def rank01(x: np.ndarray) -> np.ndarray:
    """Percentile rank 0..1 across the finite values; NaN stays NaN."""
    out = np.full(x.shape, np.nan)
    ok = np.isfinite(x)
    n = int(ok.sum())
    if n:
        out[ok] = np.argsort(np.argsort(x[ok], kind="stable"), kind="stable") / (n - 1) if n > 1 else 0.5
    return out


def _spanned_vol(span: np.ndarray) -> np.ndarray:
    daily = span[1:] / span[:-1] - 1
    return np.where(np.isfinite(daily).sum(axis=0) >= 0.8 * len(daily), np.nanstd(daily, axis=0, ddof=1), np.nan)


def inputs_at(panel: Panel, t: int) -> dict[str, np.ndarray] | None:
    """The unranked numbers behind the model's inputs for every stock on day `t`; NaN where a stock lacks the history."""
    if t < FIRST_DAY:
        return None
    c = panel.close
    window = c[t - 251 : t + 1]
    with np.errstate(invalid="ignore", divide="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # an all-NaN column is a stock with no history: it stays NaN
        recent = c[t - 62 : t + 1]
        daily = recent[1:] / recent[:-1] - 1
        vol = np.where(np.isfinite(daily).sum(axis=0) >= 55, np.nanstd(daily, axis=0, ddof=1), np.nan)
        dma200, dma50 = np.nanmean(c[t - 199 : t + 1], axis=0), np.nanmean(c[t - 49 : t + 1], axis=0)
        # the daily-return volatility over the days each momentum rise spans (the NSE momentum recipe divides a rise by it); a rise needs most of its days
        vol12, vol6 = (_spanned_vol(c[t - lookback : t - SKIP + 1]) for lookback in (252, 126))
        out = {"vol12": vol12, "vol6": vol6, "mom6": c[t - SKIP] / c[t - 126] - 1, "mom12": c[t - SKIP] / c[t - 252] - 1,
               "near": c[t] / np.nanmax(window, axis=0), "vol": vol, "dma50": dma50, "dma200": dma200, "over200": c[t] / dma200,
               "liq": np.nanmedian(panel.value[t - 62 : t + 1], axis=0)}
    ok = (np.isfinite(window).sum(axis=0) >= MIN_HISTORY) & np.isfinite(c[t])
    return {k: np.where(ok, v, np.nan) for k, v in out.items()}


def regime_at(panel: Panel, t: int) -> float:
    """1 when the Nifty sits above its own 200-day average, else 0; NaN before 200 days."""
    return float(panel.bench[t] > panel.bench[t - 199 : t + 1].mean()) if t >= 199 else float("nan")
