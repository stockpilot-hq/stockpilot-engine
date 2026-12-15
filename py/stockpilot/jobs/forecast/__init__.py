"""forecast: the Forecast (GLOSSARY, ADR 0032) published. One score for every stock that clears the liquidity floor, its chance from the
Replay's calibration (`data/forecast_fit.json`, written by `python -m stockpilot.forecast --write-fit`), its verdict word from that chance.
The Job replaces the rank and `stock_call`: a derived view (ADR 0018) with no source and no table of its own, built from `prices_raw`, `master`,
`index_levels`, `flows` and `surveillance`, rebuilt on every run from the newest priced day.

Three sections:
- `stock.call`: every stock's Forecast. Its verdict, chance and day are the every-stock bundle's fast content; the score, the families'
  contributions, the facts behind them and the reasons stay in the stock shard. A stock under the liquidity floor says "Too thinly traded to
  forecast". Each stock's call is also appended to the calls history (ADR 0024), a record that is never wiped.
- `stock.rank`: the stock's place by score among the stocks that have one (the Watchlist's order). Red flags (`flags`) cap a place, never zero it.
- `ideas.ranking`: the top `IDEAS_TOP` of that order less SME-board and surveillance-listed stocks (`tradeable`), with the families' past-data results
  and the sector strength series. The browser removes held stocks and shows the first 25 that are left (Ideas, GLOSSARY).

The closes are the chart's split-adjusted ones, so a split the exchange's file leaves uncorrected is no crash."""
import dataclasses
import json

import numpy as np

from stockpilot.analysis import calls
from stockpilot.forecast import Day, day_of
from stockpilot.forecast import challenger, fit as fits
from stockpilot.forecast.flags import cap_scores, flags_of, pledged_now, surveillance_now, thin_below, trading_figures
from stockpilot.forecast.framework import ranks_of, vote
from stockpilot.forecast.families import FAMILIES
from stockpilot.platform.calls_history import MODEL_VERSION, place, row
from stockpilot.platform import registry
from stockpilot.platform.job import Section
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.stock_panel import IDEAS_TOP, LIQUIDITY_FLOOR, head_of, identity_by_symbol

AFTER = ("prices_nse", "master", "indices", "flows")

FIT = fits.FIT_JSON  # the Replay's decision the live Forecast runs on; a test points it at a fit of its own
REGISTRY = registry.REGISTRY_FILE  # its `forecast` entry's `score` is the one switch between the families' average and the LightGBM challenger; a test points it at a file of its own
CHALLENGER = challenger.CHALLENGER_JSON  # the challenger's model and calibration, read only when that switch says "lightgbm"
SERIES_EVERY, SERIES_DAYS = 5, 252  # the sector strength series: a point a week for a year
TAIL_ROWS = 200  # the newest rows of a stock the flags read (sixty days and the last, with room for a second series a day)


def _why(m12: float, gap: float) -> dict:
    """The one plain sentence under a stock on the Ideas list, in both languages (the same figures in each)."""
    if m12 < 0:
        key = "held_up"
    else:
        key = "high" if gap < 1 else "up"
    n, g = f"{abs(m12):.0f}", f"{gap:.0f}"
    en = {"held_up": f"Down {n}% in the year to a month ago, but it has held up better than most stocks like it.",
          "high": f"Up {n}% in the year to a month ago, and at its 1-year high.",
          "up": f"Up {n}% in the year to a month ago, and {g}% below its 1-year high."}[key]
    bn = {"held_up": f"এক মাস আগে পর্যন্ত এক বছরে {n}% কমেছে, তবু একই ধরনের বেশিরভাগ শেয়ারের চেয়ে ভালো টিকে আছে।",
          "high": f"এক মাস আগে পর্যন্ত এক বছরে {n}% বেড়েছে, আর এখন তার এক বছরের সর্বোচ্চ দামে।",
          "up": f"এক মাস আগে পর্যন্ত এক বছরে {n}% বেড়েছে, এক বছরের সর্বোচ্চ দামের চেয়ে {g}% নিচে।"}[key]
    return {"key": key, "en": en, "bn": bn}


def _round(x: float | None, dp: int = 2) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), dp)


def _family(r, counting) -> dict:
    """A Factor family's past-data result as published: whether it counts (the fit's), and the figures behind it (the IC and t as is, the spread in percent)."""
    return {"name": r.name, "grade": r.grade, "status": r.status, "counted": r.name in counting, "months": r.months, "ic": _round(r.ic, 3),
            "hit": _round(r.hit, 2), "spread": _round(None if r.spread is None else r.spread * 100, 1), "t": _round(r.t_stat, 1)}


def _sector_strength(ctx) -> dict:
    """The sector indices against the Nifty 50, a point a week for the last year: each series is the index divided by the Nifty 50, 100 at the first
    day, so a rising line is a sector doing better than the market. `m6` is its six-month rise past the Nifty 50's in percentage points."""
    p, t = ctx.panel, len(ctx.panel.dates) - 1
    days = list(range(t, max(t - SERIES_DAYS, -1), -SERIES_EVERY))[::-1]
    series = []
    for j, name in enumerate(ctx.sector_names):
        close = ctx.sector_close[days, j]
        with np.errstate(invalid="ignore", divide="ignore"):
            rel = close / p.bench[days]
            rel = rel / rel[np.isfinite(rel)][0] * 100 if np.isfinite(rel).any() else rel
            m6 = (ctx.sector_close[t, j] / ctx.sector_close[t - 126, j] - (p.bench[t] / p.bench[t - 126])) * 100 if t >= 126 else np.nan
        series.append({"name": name, "m6": _round(m6, 1), "rs": [_round(x, 2) if np.isfinite(x) else None for x in rel]})
    series.sort(key=lambda s: (s["m6"] is None, -(s["m6"] or 0.0), s["name"]))
    return {"dates": [p.dates[d] for d in days], "series": series}


def _fit() -> fits.Fit | None:
    return fits.load(FIT)


def _score_source(fit: fits.Fit | None) -> tuple[fits.Fit | None, challenger.Model | None]:
    """The fit the live Forecast runs on and the model that scores in place of the families' average: none while the registry's `forecast` entry says "average",
    the challenger's (whose out-of-sample calibration then tells the chance) when it says "lightgbm". Switched with no fit written is an error, not a quiet fallback."""
    if registry.entries(REGISTRY)["forecast"].score != "lightgbm":
        return fit, None
    live = challenger.load(CHALLENGER)
    if live is None:
        raise RuntimeError("the registry's forecast score is lightgbm but there is no challenger fit; run `python -m stockpilot.forecast --write-fit`")
    fit = dataclasses.replace(fit, calibration=live.calibration, reliability=live.reliability) if fit else fits.Fit(live.as_of, (), live.calibration, (), live.reliability)
    return fit, challenger.Model.loads(live.model)


def forecast_day(model) -> tuple[Day, dict]:
    """The Forecast of the newest priced day and each stock's head and trading figures, read in the one pass over the prices."""
    rows = model.rows("master", ["isin", "name", "board"])
    master = {r["isin"]: r["name"] for r in rows}
    boards = {r["isin"]: r["board"] for r in rows}
    heads, figures = {}, {}

    def seen(isin: str, symbol: str, rows: list[dict]) -> None:
        heads[symbol], figures[symbol] = head_of(rows, master, symbol), trading_figures(one_per_day(rows[-TAIL_ROWS:]))
        heads[symbol]["board"] = boards.get(heads[symbol]["isin"])

    fit, scorer = _score_source(_fit())
    day = day_of(model, fit.calibration if fit else None, fit.counting if fit else (), on_stock=seen, challenger=scorer)
    return day, {"heads": heads, "figures": figures, "fit": fit}


def ranking_of(model) -> dict:
    """The newest priced day's ranking: `as_of`, the stocks on the master list still trading (`universe`), and the ranked ones best first, each
    with its figures."""
    day, seen = forecast_day(model)
    fit = seen["fit"]
    families = [_family(r, fit.counting) for r in fit.families] if fit else []
    nothing = {"families": families, "sector_strength": {"dates": [], "series": []}, "stocks": []}
    if not day.rows:
        return {"as_of": None, "universe": 0, **nothing}
    base = {"as_of": day.as_of, "universe": len(day.rows)}
    if day.inputs is None:  # under a year of closes: nothing can be ranked
        return {**base, **nothing}
    heads, figures = seen["heads"], seen["figures"]
    symbols = day.ctx.panel.symbols
    score = np.array([r.score if r.score is not None else np.nan for r in day.rows])
    listed = surveillance_now(model.rows("surveillance", ["date", "isin"]), day.as_of)
    pledged = pledged_now(model.rows("pledge", ["date", "isin", "pledged_pct"]), day.as_of)  # no Job fills it yet: the feed names a company, keeps no history
    passing_liq = np.where(day.inputs["liq"] >= LIQUIDITY_FLOOR, day.inputs["liq"], np.nan)
    thin = thin_below(passing_liq)
    carried = [flags_of(liq=passing_liq[i], thin_below=thin, surveillance=heads[s]["isin"] in listed, pledged_pct=pledged.get(heads[s]["isin"]), **figures[s]) for i, s in enumerate(symbols)]
    ranks = ranks_of(cap_scores(score, np.array([bool(c) for c in carried])), symbols)  # a red flag caps the place; the shadow rank is the vote alone
    shadow = ranks_of(vote([day.scores[f.name] for f in FAMILIES]), symbols)
    inputs, out = day.inputs, []
    for i in sorted(np.flatnonzero(ranks), key=lambda i: ranks[i]):
        symbol, head = symbols[i], heads[symbols[i]]
        out.append({"symbol": symbol, "isin": head["isin"], "name": head["name"], "sector": day.labels[i], "rank": int(ranks[i]), "score": float(score[i]),
                    "flags": carried[i], "board": head["board"], "shadow": int(shadow[i]), "close": head["close"], "prev_close": head["prev_close"] or None,
                    "m6": inputs["mom6"][i] * 100, "m12": inputs["mom12"][i] * 100, "gap": (1 - inputs["near"][i]) * 100})
    return {**base, "families": families, "sector_strength": _sector_strength(day.ctx), "stocks": out}


def tradeable(stocks: list[dict]) -> list[dict]:
    """The ranked stocks an Idea may be, in their order: no SME-board stock and none on a surveillance list (the cap alone only pushes them down)."""
    return [s for s in stocks if s["board"] != "sme" and "surveillance" not in s["flags"]]


def _ideas(_rows, model) -> dict:
    r = ranking_of(model)
    top = [{"symbol": s["symbol"], "isin": s["isin"], "name": s["name"], "sector": s["sector"], "close": s["close"], "prev_close": s["prev_close"],
            "m6": _round(s["m6"], 1), "m12": _round(s["m12"], 1), "gap": _round(s["gap"], 1), "shadow": s["shadow"], "why": _why(s["m12"], s["gap"])}
           for s in tradeable(r["stocks"])[:IDEAS_TOP]]
    return {"as_of": r["as_of"], "universe": r["universe"], "ranked": len(r["stocks"]), "families": r["families"],
            "sector_strength": r["sector_strength"], "top": top}


def _rank(model) -> dict[str, dict]:
    r = ranking_of(model)
    return {s["symbol"]: {"as_of": r["as_of"], "symbol": s["symbol"], "rank": s["rank"], "of": len(r["stocks"]), "score": _round(s["score"], 3), "flags": s["flags"]}
            for s in r["stocks"]}


def _calls(model) -> dict[str, dict]:
    """The `call` of every stock on the panel: the morning's Forecast."""
    day, seen = forecast_day(model)
    fit = seen["fit"]
    cases, rate = (fit.cases, fit.base_rate) if fit else (0, None)
    out = {}
    for r in day.rows:
        body = calls.call_body(r.symbol, day.as_of, r.chance, r.score, r.contributions, {k: v for k, v in r.facts.items() if v is not None}, cases, rate, r.thin)
        held = calls.check(body)
        if held:
            raise RuntimeError(f"{r.symbol}: call held back: {held}")
        out[r.symbol] = body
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
            chance=b["chance"], base_cases=n, base_rate=rate, sell_line=calls.SELL_AT, buy_line=calls.BUY_AT, limited=int(b["limited"]),
            sentences_json=json.dumps(b["sentences"], ensure_ascii=False), similar_n=n, similar_beat=round(rate * n) if rate is not None else 0,
            model_version=MODEL_VERSION, score=b["score"], thin=int(b["thin"])))
    return out


def rank_rows(bodies: dict[str, dict], model) -> list[dict]:
    """The day's `rank` sections (symbol -> body) as rows of the calls table: the rank is the call, there is no verdict."""
    who = identity_by_symbol(model)
    isin = place(bodies, {s: i for s, (i, _) in who.items()})
    return [row(date=b["as_of"], isin=isin[s], symbol=s, exchange=who[s][1], kind="rank", horizon_days=0, rank=b["rank"], of=b["of"], score=b["score"])
            for s, b in bodies.items()]


SECTIONS = (Section("ideas", "ranking", _ideas), Section("stock", "call", _calls, stock=True, record=forecast_rows),
            Section("stock", "rank", _rank, stock=True, record=rank_rows))
