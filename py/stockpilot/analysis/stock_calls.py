"""The mechanical forecast as one call per stock (ADR 0019): the v2 method (`method`) and call text (`calls`) on price history only (no funds, no tax
line). The `stock_call` Job builds the stock panel's `call` section from it, and `recompute` makes a partial one at live prices; the code is
here, outside both. The chance is for three months against the Nifty. When the history is too thin to fit and test the method (the recorded
year of 30 stocks is), every stock's call says "No view yet" and claims nothing else; a fitted forecast whose universe is thin or whose range
missed its coverage is refused, which fails the Job so Admin shows it."""
import json
from collections.abc import Iterable

import numpy as np

from stockpilot.analysis import calls, method
from stockpilot.platform.calls_history import MODEL_VERSION, place, row
from stockpilot.platform.stock_panel import identity_by_symbol, panel_of

SETTINGS = method.V2  # tests fit a thinner method on the recorded year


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


def bodies_of(model) -> dict[str, dict]:
    """The `call` of every stock on the panel: the morning forecast."""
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
            raise RuntimeError(f"{ready} stocks have a year of closes but the forecast returned nothing: the Nifty 50 has {have} of {len(panel.dates)} days in `index_levels`")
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
