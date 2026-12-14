"""stock_call: the `call` section of every stock's payload (ADR 0019), a Part each: the v2 mechanical forecast method (`method`) and
call text (`calls`) rebuilt on the Job platform, for price history only (no funds, no tax line). Built from the model tables
`prices_raw` and `index_levels`; no source and no table of its own. A Job on the platform (ADR 0018).

The chance is for three months against the Nifty. When the history is too thin to fit and test the method (the recorded year of
30 stocks is), every stock's call says "No view yet" and claims nothing else; a fitted forecast whose universe is thin or whose
range missed its coverage is refused, which fails the Job so Admin shows it."""
from collections.abc import Iterable

import numpy as np
import pyarrow.compute as pc

import json

from stockpilot.jobs.stock_chart import actions_by_isin, actions_of, adjustment, identity_by_symbol, stocks_by_symbol
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.calls_history import MODEL_VERSION, place, row
from stockpilot.platform.job import Output, Section

from . import calls, method

AFTER = ("prices_nse", "indices")
SOURCES: list = []
OUTPUT = Output(table="stock_call", key=(), columns={"date": "date"})
BENCHMARK = "Nifty 50"
SETTINGS = method.V2  # tests fit a thinner method on the recorded year


def transform(raw):
    return []


def panel_of(model, stocks: Iterable[tuple[str, list[dict]]] | None = None) -> method.Panel:
    """Every stock still trading at the newest priced day as one adjusted-close matrix (days x stocks), with the Nifty 50 beside it.
    `stocks` is `stocks_by_symbol`'s answer (a stream: one stock's rows alive at a time) when the caller wants to see each stock as it passes."""
    per_symbol = {}
    by_isin = actions_by_isin(model)
    for symbol, rows in (stocks if stocks is not None else stocks_by_symbol(model)):
        days = one_per_day(rows)
        factor = adjustment(days, actions_of(rows, by_isin))
        # only the numbers the model reads are kept, so twenty years of rows for 2,600 stocks never sit in memory as dicts
        per_symbol[symbol] = ([str(d["date"]) for d in days], [d["close"] * f for d, f in zip(days, factor)], [d["turnover"] for d in days])
    dates = sorted({d for days, _, _ in per_symbol.values() for d in days})
    where = {d: i for i, d in enumerate(dates)}
    close = np.full((len(dates), len(per_symbol)), np.nan)
    value = np.full_like(close, np.nan)
    for j, (days, c, v) in enumerate(per_symbol.values()):
        at = [where[d] for d in days]
        close[at, j], value[at, j] = c, v
    return method.Panel(dates, list(per_symbol), close, value, _nifty(model, dates))


def _nifty(model, dates: list[str]) -> np.ndarray:
    """The Nifty 50 close on each trading day, filled forward over a day with no index file; NaN before its first day."""
    t = model.table("index_levels", ["date", "index", "close"])
    t = t.filter(pc.equal(t["index"], BENCHMARK))
    level = {str(d): c for d, c in zip(t["date"].to_pylist(), t["close"].to_pylist())}
    out, last = np.full(len(dates), np.nan), np.nan
    for i, d in enumerate(dates):
        last = level.get(d, last)
        out[i] = last
    return out


def _with_a_year(panel: method.Panel) -> int:
    """Stocks with enough closes in the last 252 days to be scored (`method.MIN_HISTORY`)."""
    last = panel.close[-method.FIRST_DAY:]
    return int((np.isfinite(last).sum(axis=0) >= method.MIN_HISTORY).sum())


def with_live(panel: method.Panel, live: dict[str, float], day: str) -> method.Panel:
    """The panel with the day `day` added (or replaced, when its last day already is `day`): every stock's close carried forward, the stocks
    in `live` at their live price, the Nifty and the traded values carried forward. The forecast then reads the day as it stands now."""
    keep = len(panel.dates) - (1 if panel.dates[-1] == day else 0)
    close, value = panel.close[:keep], panel.value[:keep]
    row = close[-1].copy()
    for symbol, price in live.items():
        if symbol in panel.symbols:
            row[panel.symbols.index(symbol)] = price
    return method.Panel([*panel.dates[:keep], day], panel.symbols, np.vstack([close, row]), np.vstack([value, value[-1]]),
                        np.append(panel.bench[:keep], panel.bench[keep - 1]))


def _call(model) -> dict[str, dict]:
    return _bodies(panel_of(model))


def calls_for(model, symbols: Iterable[str], live: dict[str, float] | None = None, day: str | None = None) -> dict[str, dict]:
    """The partial `stock_call` (#527): the call of only `symbols`, the method fitted as in the morning on the whole panel. With `live` (symbol -> price)
    and its `day`, the panel first gets that day at those prices, so the call follows the day's move; without, it is the morning call."""
    panel = panel_of(model)
    if live and panel.symbols:
        panel = with_live(panel, live, day or panel.dates[-1])
    wanted = set(symbols)
    return _bodies(panel, wanted)


def _bodies(panel: method.Panel, only: set[str] | None = None) -> dict[str, dict]:
    if not panel.symbols:
        return {}
    as_of = panel.dates[-1]
    f = method.forecast(panel, SETTINGS)
    if f is None:  # too little history to fit and test: no stock has a view
        ready = _with_a_year(panel)
        if ready >= SETTINGS.min_stocks:  # a universe the forecast needs, yet it returned nothing: a missing input, not a young market
            have = int(np.isfinite(panel.bench).sum())
            raise RuntimeError(f"{ready} stocks have a year of closes but the forecast returned nothing: the {BENCHMARK} has {have} of {len(panel.dates)} days in `index_levels`")
        return {s: calls.no_view(s, as_of) for s in panel.symbols}
    problem = method.refusal(f, SETTINGS)
    if problem:
        raise RuntimeError(problem)
    out = {}
    for symbol in panel.symbols:
        if only is not None and symbol not in only:
            continue
        body = calls.no_view(symbol, as_of)
        if symbol in f.stocks:
            chance, band = f.stocks[symbol]
            levels = calls.step_levels(float(panel.close[-1, panel.symbols.index(symbol)]), chance, f.moves, f.curve[symbol]) if symbol in f.curve else (None, None)
            body = calls.call_body(symbol, as_of, chance, band, f.cases, f.base_rate, levels=levels)
        held = calls.check(body)
        if held:
            raise RuntimeError(f"{symbol}: call held back: {held}")
        out[symbol] = body
    return out


def forecast_rows(bodies: dict[str, dict], model) -> list[dict]:
    """The day's `call` sections (symbol -> body) as rows of the calls table, each keyed by the ISIN of the stock's own price rows."""
    who = identity_by_symbol(model)
    isin = place(bodies, {s: i for s, (i, _) in who.items()})
    out = []
    for symbol, b in bodies.items():
        n, rate = b["base_cases"], b["base_rate"]
        out.append(row(
            date=b["as_of"], isin=isin[symbol], symbol=symbol, exchange=who[symbol][1], kind="forecast", horizon_days=b["horizon_days"], verdict=b["verdict"],
            chance=b["chance"], base_cases=n, base_rate=rate, sell_line=calls.SELL_AT, buy_line=calls.BUY_AT, could_rise_to=b["could_rise_to"],
            would_buy_at=None, sell_at_once_at=b["sell_at_once_at"], limited=int(b["limited"]), sentences_json=json.dumps(b["sentences"], ensure_ascii=False), up_at=b["up_at"], down_at=b["down_at"],
            similar_n=n, similar_beat=round(rate * n) if rate is not None else 0, model_version=MODEL_VERSION, low=b["low"], likely=b["likely"], high=b["high"]))
    return out


SECTIONS = (Section("stock", "call", _call, stock=True, record=forecast_rows),)
