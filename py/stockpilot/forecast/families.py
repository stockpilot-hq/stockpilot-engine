"""The rank Families (ADR 0016) and the numbers they read, on a panel of adjusted closes with the Nifty 50, the NSE sector indices and the
institutional flows beside it. Pure numpy over numbers: the Job gives it the panel, `backtest` replays it over the past.

Twelve Families, each graded from docs/research/signals.md. Each is judged by the pass rule (`pass_rule`, run by `python -m stockpilot.forecast.retest`);
`counts` holds its decision, and one that failed ranks in the shadow rank only, its scores kept. Decided on 15 Dec 2026 over Real local history, 2010 to 2026:
momentum and sector_leader count; low_volatility, near_high, sector_tide and market_mood do not. Earnings drift was judged the same day against those two
over 2021 to 2026 (the years with filings) and does not count. Earnings surprise and quality were judged the same way, against the same two, and do not count. Value was judged
alongside quality (lift +0.9% against the two and quality) but counts only while quality does, so it does not either.
- momentum (A): the rise from a year and from six months ago to a month ago, each divided by the volatility of the days it spans (NSE's recipe), blended 50/50.
- low_volatility (B): a quiet stock beats a loud one; low volatility and low beta.
- near_high (B): nearness to the 52-week high (George and Hwang 2004).
- sector_leader (B): the stock's 3-month rise against its own sector index, ranked inside its sector.
- sector_tide (B): the stock's sector index against the Nifty 50 over six months, ranked across every stock.
- market_mood (B): the market's mood (index trend, breadth, institutional flows) tilts toward high-beta stocks in a good market and
  away from them in a bad one.
- earnings_drift (B): how the market took the stock's last results, the 3-day abnormal return from the filed-on day (`drift`).
- earnings_surprise (B): the last quarter's EPS change on the same quarter a year before, over the deviation of the past such changes (`surprise`).
- quality (B): return on equity, debt to equity (financials skip it), EPS stability (`quality`).
- value (B): earnings, book, sales and dividend yields, only alongside quality (`value`).
- promoter_holding_change, delivery (shadow-only, no grade): the promoters' share against the quarter before (`holdings`), and the mean delivery share of the last
  20 days (`delivery`). Evidence is weak or absent, so there is no pass rule to run: they are scored and kept in the shadow rank and never count. Institutional holding
  change is not here: the exchange's shareholding feed gives the promoter and public shares only. Promoter pledge is no family: it caps a rank (`flags`)."""
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from stockpilot.analysis import method
from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR, SECTOR_INDEX
from stockpilot.platform.publish import is_in

from . import delivery, drift, holdings, quality, surprise, value
from .filed import Readings
from .framework import Family, Method, family_score, vote

BETA_DAYS, RS_SHORT, RS_LONG, FLOW_DAYS, MIN_FLOW_DAYS = 125, 63, 126, 20, 10
BENCHMARK = "Nifty 50"
SHAREHOLDING_COLUMNS = ["isin", "period_end", "promoter_pct", "filed_on"]
FINANCIALS = "Financial Services"  # the Industry with no debt rule: a bank's borrowings are its business
RESULT_COLUMNS = ["isin", "period_end", "basis", "eps", "filed_on", "revenue_cr", "profit_cr", "equity_cr", "borrowings_cr", "paid_up_cr", "face_value"]

FAMILIES = (
    Family("momentum", (Method("rise_12_1_per_volatility", lambda i: _per(i["mom12"], i["vol12"])), Method("rise_6_1_per_volatility", lambda i: _per(i["mom6"], i["vol6"]))), grade="A"),
    Family("low_volatility", (Method("quiet", lambda i: -i["vol"]), Method("low_beta", lambda i: -i["beta"])), grade="B", counts=False),
    Family("near_high", (Method("near_high", lambda i: i["near"]),), grade="B", counts=False),
    Family("sector_leader", (Method("lead_3m_in_sector", lambda i: i["lead3"]),), grade="B"),
    Family("sector_tide", (Method("tide_6m", lambda i: i["tide6"], across=True),), grade="B", counts=False),
    Family("market_mood", (Method("mood_beta", lambda i: i["mood"] * (_pct(i["beta"]) - 0.5), across=True),), grade="B", counts=False),
    Family("earnings_drift", (Method("reaction_3d", lambda i: i["drift"]),), grade="B", counts=False),
    Family("earnings_surprise", (Method("eps_change_over_deviation", lambda i: i["surprise"]),), grade="B", counts=False),
    Family("quality", (Method("return_on_equity", lambda i: i["roe"]), Method("low_debt_to_equity", lambda i: -i["debt_to_equity"], skippable=True),
                       Method("steady_eps", lambda i: i["eps_stability"])), grade="B", counts=False),
    Family("value", (Method("earnings_yield", lambda i: i["earnings_yield"]), Method("book_yield", lambda i: i["book_yield"]),
                     Method("sales_yield", lambda i: i["sales_yield"]), Method("dividend_yield", lambda i: i["dividend_yield"], skippable=True)),
           grade="B", counts=False, alongside="quality"),
    Family("promoter_holding_change", (Method("promoter_pp_change", lambda i: i["promoter_change"]),), grade="", counts=False, shadow_only=True),
    Family("delivery", (Method("delivery_share", lambda i: i["delivery"]),), grade="", counts=False, shadow_only=True),
)


def _per(rise: np.ndarray, vol: np.ndarray) -> np.ndarray:
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(vol > 0, rise / vol, np.nan)


def _pct(x: np.ndarray) -> np.ndarray:
    return method.rank01(x)


@dataclass
class Context:
    panel: method.Panel
    sector_of: np.ndarray  # (N,) the column of `sector_close` a stock's sector index is; -1: it has none
    sector_close: np.ndarray  # (T, S) the sector indices' closes, filled forward; NaN before an index's first day
    sector_names: list[str]  # (S,)
    flows: np.ndarray  # (T,) FII and DII net buying in rupees crore; NaN on a day with no flows file
    reactions: drift.Reactions | None = None  # the stocks' reactions to their results filings; None: no filings held, so no stock has a drift
    surprises: Readings | None = None  # the stocks' earnings surprises; None: no filings held, so no stock has one
    quality: Readings | None = None  # the stocks' return on equity, debt and EPS stability; None: no filings held
    promoters: Readings | None = None  # the stocks' promoter holding change (shadow-only); None: no shareholding filings held
    values: value.Values | None = None  # the stocks' yields; None: no filings held, or no unadjusted closes on the panel
    financial: np.ndarray | None = None  # (N,) the stock is in Financial Services, which has no debt rule; None: none is


def _ffill(level: dict[str, float], dates: list[str]) -> np.ndarray:
    out, last = np.full(len(dates), np.nan), np.nan
    for i, d in enumerate(dates):
        last = level.get(d, last)
        out[i] = last
    return out


def sector_levels(model, industry: list[str]) -> dict[str, dict[str, float]]:
    """The closes by day of the sector indices the stocks' industries belong to, from the model's `index_levels`."""
    wanted = sorted({SECTOR_INDEX[i] for i in industry if i in SECTOR_INDEX})
    levels = model.table("index_levels", ["date", "index", "close"])
    levels = levels.filter(is_in(levels["index"], wanted))
    by_index: dict[str, dict[str, float]] = {}
    for d, name, close in zip(levels["date"].to_pylist(), levels["index"].to_pylist(), levels["close"].to_pylist()):
        by_index.setdefault(name, {})[str(d)] = close
    return by_index


def context_of(by_index: dict[str, dict[str, float]], panel: method.Panel, industry: list[str], flows: np.ndarray,
               results: list[dict] | None = None, isins: list[str] | None = None, dividends: list[dict] | None = None,
               shareholdings: list[dict] | None = None) -> Context:
    """The sector indices (`sector_levels`) and flows laid on the panel's days. `industry` is each panel stock's Industry. `results` are the `results` rows
    (`RESULT_COLUMNS`) the filings families read, `dividends` the dividend rows (isin, ex_date, amount) and `isins` the panel's columns' ISINs (default: the
    panel's symbols); `shareholdings` the `shareholding` rows (isin, period_end, promoter_pct, filed_on)."""
    names = sorted(by_index)
    close = np.column_stack([_ffill(by_index[n], panel.dates) for n in names]) if names else np.full((len(panel.dates), 0), np.nan)
    where = {n: j for j, n in enumerate(names)}
    sector_of = np.array([where.get(SECTOR_INDEX.get(i, ""), -1) for i in industry], dtype=int)
    ids = isins or panel.symbols
    reactions = drift.reactions_of(drift.filed_days(results), ids, panel.dates, panel.close, panel.bench) if results else None
    return Context(panel, sector_of, close, names, flows, reactions, surprise.surprises_of(results, ids, panel.dates) if results else None,
                   quality.quality_of(results, ids, panel.dates) if results else None,
                   holdings.promoter_change_of(shareholdings, ids, panel.dates) if shareholdings else None,
                   value.values_of(results, dividends or [], ids, panel.dates, panel.raw, panel.close) if results and panel.raw is not None else None,
                   np.array([i == FINANCIALS for i in industry]))


def build_context(model, panel: method.Panel, industry: list[str], isins: list[str] | None = None) -> Context:
    """The sector indices, flows and results filings of the model tables laid on the panel's days. `industry` is each panel stock's Industry, `isins` its ISIN."""
    net: dict[str, float] = {}
    for r in model.rows("flows", ["date", "category", "net"]):
        if r["net"] is not None:
            net[str(r["date"])] = net.get(str(r["date"]), 0.0) + r["net"]
    results = model.rows("results", RESULT_COLUMNS)
    dividends = [r for r in model.rows("corporate_actions", ["isin", "ex_date", "kind", "amount"]) if r["kind"] == "dividend"]
    shareholdings = model.rows("shareholding", SHAREHOLDING_COLUMNS)
    return context_of(sector_levels(model, industry), panel, industry, np.array([net.get(d, np.nan) for d in panel.dates]), results, isins, dividends, shareholdings)


def _beta(panel: method.Panel, t: int) -> np.ndarray:
    c = panel.close[t - BETA_DAYS : t + 1]
    with np.errstate(invalid="ignore", divide="ignore"):
        r, b = c[1:] / c[:-1] - 1, panel.bench[t - BETA_DAYS + 1 : t + 1] / panel.bench[t - BETA_DAYS : t] - 1
    m = np.isfinite(r) & np.isfinite(b)[:, None]
    n = m.sum(axis=0)
    bx, rx = np.where(m, b[:, None], 0.0), np.where(m, r, 0.0)
    with np.errstate(invalid="ignore", divide="ignore"):
        mb, mr = bx.sum(axis=0) / n, rx.sum(axis=0) / n
        cov = (m * (bx - mb) * (rx - mr)).sum(axis=0) / (n - 1)
        var = (m * (bx - mb) ** 2).sum(axis=0) / (n - 1)
        return np.where(n >= 100, cov / var, np.nan)


def _rise(x: np.ndarray, t: int, days: int) -> np.ndarray:
    with np.errstate(invalid="ignore", divide="ignore"):
        return x[t] / x[t - days] - 1


def mood_at(ctx: Context, t: int, base: dict[str, np.ndarray] | None = None) -> float:
    """The market's mood on day `t` from -1 to 1: the mean of what is known of the index trend (the Nifty 50 above or below its 200-day
    average), breadth (the share of stocks above their own 50-day average) and the last month's institutional flows (net buying or selling)."""
    p = ctx.panel
    base = base if base is not None else method.inputs_at(p, t)
    parts = []
    trend = method.regime_at(p, t)
    if np.isfinite(trend):
        parts.append(1.0 if trend else -1.0)
    if base is not None:
        c, dma = p.close[t], base["dma50"]
        ok = np.isfinite(c) & np.isfinite(dma)
        if ok.any():
            parts.append(float((c[ok] > dma[ok]).mean()) * 2 - 1)
    seen = ctx.flows[t - FLOW_DAYS + 1 : t + 1]
    seen = seen[np.isfinite(seen)]
    if len(seen) >= MIN_FLOW_DAYS and seen.sum() != 0:
        parts.append(1.0 if seen.sum() > 0 else -1.0)
    return float(np.mean(parts)) if parts else 0.0


def inputs_for(ctx: Context, t: int) -> dict[str, np.ndarray] | None:
    """Every number the Families read, for every stock on day `t`; None before a year of closes. A number a stock lacks the history for is NaN."""
    p = ctx.panel
    base = method.inputs_at(p, t)
    if base is None:
        return None
    n = len(p.symbols)
    mapped = ctx.sector_of >= 0
    # each sector index's rise, then laid on the stocks (never the whole (T, N) history of indices: that copy ran once a month of the replay)
    def sector_rise(days: int) -> np.ndarray:
        if not ctx.sector_close.shape[1]:
            return np.full(n, np.nan)
        return _rise(ctx.sector_close, t, days)[np.where(mapped, ctx.sector_of, 0)]

    market = lambda days: np.full(n, _rise(p.bench[:, None], t, days)[0])  # noqa: E731
    # a stock with no sector index, or whose index has too little history, takes the market as its sector: the Nifty 50 against itself is 0
    sec_short, sec_long = sector_rise(RS_SHORT), sector_rise(RS_LONG)
    sec_short, sec_long = np.where(np.isfinite(sec_short) & mapped, sec_short, market(RS_SHORT)), np.where(np.isfinite(sec_long) & mapped, sec_long, market(RS_LONG))
    with np.errstate(invalid="ignore"):
        out = {**base, "beta": _beta(p, t), "lead3": _rise(p.close, t, RS_SHORT) - sec_short, "tide6": sec_long - market(RS_LONG)}
    ok = np.isfinite(base["vol"])
    out["drift"] = drift.drift_at(ctx.reactions, t) if ctx.reactions else np.full(n, np.nan)
    out["surprise"] = surprise.surprise_at(ctx.surprises, t) if ctx.surprises else np.full(n, np.nan)
    out.update(quality.quality_at(ctx.quality, t) if ctx.quality else {k: np.full(n, np.nan) for k in quality.NAMES})
    out.update(value.value_at(ctx.values, t, p.close[t]) if ctx.values else {k: np.full(n, np.nan) for k in value.NAMES})
    out.update(holdings.promoter_change_at(ctx.promoters, t) if ctx.promoters else {k: np.full(n, np.nan) for k in holdings.NAMES})
    out["delivery"] = delivery.delivery_at(p.delivery, t, n)
    if ctx.financial is not None:
        out["debt_to_equity"] = np.where(ctx.financial, np.nan, out["debt_to_equity"])
    out = {k: np.where(ok, v, np.nan) if k in ("beta", "lead3", "tide6", "drift", "surprise", "delivery", *quality.NAMES, *value.NAMES, *holdings.NAMES) else v for k, v in out.items()}
    out["mood"] = np.full(n, mood_at(ctx, t, base))
    return out


def score_stocks(inputs: dict[str, np.ndarray], sector: list[str], families: Sequence[Family]) -> np.ndarray:
    """The vote of the Families over the stocks that pass the liquidity floor; NaN for the others."""
    return vote(family_scores(inputs, sector, families))


def family_scores(inputs: dict[str, np.ndarray], sector: list[str], families: Sequence[Family]) -> list[np.ndarray]:
    """Each Family's score for the stocks that pass the liquidity floor, NaN for the others."""
    passes = inputs["liq"] >= LIQUIDITY_FLOOR  # False for a NaN
    gated = {k: np.where(passes, v, np.nan) for k, v in inputs.items()}
    return [family_score(f, gated, sector) for f in families]
