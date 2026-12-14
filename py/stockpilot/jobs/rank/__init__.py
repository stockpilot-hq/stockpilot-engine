"""rank: the method framework with six Families (ADR 0016, `families`) ranking the stocks on the master list that pass the liquidity
floor. It feeds the `ideas` payload (the top `TOP` candidates, each with figures and one sentence, the Families' past-data results and the
sector strength series) and a `rank` section on every ranked stock's payload (the Watchlist's order). Built from the model tables `prices_raw`,
`master`, `index_levels`, `flows` and `surveillance` (the exchange's ASM and GSM lists; none yet is no flag); no source and no table of its own,
and the rank is rebuilt on every run from the newest priced day. A Job on the platform (ADR 0018).

Red flags (`flags`) cap a stock's rank, never zero it: a flagged stock holds no better than place `flags.CAP`, so it never reaches the candidates.
The Ideas screen ships only the top `TOP`: public Jobs never see what the owner holds, so the browser removes held stocks and shows the first 30 that are left.

Each run replays every Family over the whole price history (`backtest`). A Family counts toward the rank while it has an evidence grade
and has not failed that past-data test; the others vote in the shadow rank only, shown beside the rank and never in it. A stock needs a
year of closes and at least `LIQUIDITY_FLOOR` rupees of median daily turnover; others are not ranked and not listed.
The closes are the chart's split-adjusted ones, so a split the exchange's file leaves uncorrected is no crash."""
import numpy as np

from stockpilot.jobs.movers import LIQUIDITY_FLOOR
from stockpilot.jobs.stock_call import panel_of
from stockpilot.jobs.stock_chart import head_of, identity_by_symbol, stocks_by_symbol
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.calls_history import place, row
from stockpilot.platform.job import Output, Section

from . import backtest, flags
from .families import FAMILIES, build_context, family_scores, inputs_for, score_stocks  # noqa: F401 - score_stocks: the vote over Families
from .framework import ranks_of, vote

AFTER = ("prices_nse", "master", "indices", "flows")
SOURCES: list = []
OUTPUT = Output(table="rank", key=(), columns={"date": "date"})

TOP = 60  # the candidates the Ideas screen ships, each with figures and one sentence; the browser removes held ones and shows the first 30 that are left
SERIES_EVERY, SERIES_DAYS = 5, 252  # the sector strength series: a point a week for a year
TAIL_ROWS = 200  # the newest rows of a stock the flags read (sixty days and the last, with room for a second series a day)


def transform(raw):
    return []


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


def ranking_of(model) -> dict:
    """The newest priced day's ranking: `as_of`, the stocks on the master list still trading (`universe`), and the ranked ones
    best first, each with its figures."""
    master = model.rows("master", ["isin", "name", "industry"])
    names, industry = {r["isin"]: r["name"] for r in master}, {r["isin"]: r["industry"] or "" for r in master}
    heads, first_isin, figures = {}, {}, {}

    def passing():  # each stock's head, ISIN and flag figures are taken as its rows pass, so twenty years of rows for every stock are never held at once
        for symbol, rows in stocks_by_symbol(model):
            heads[symbol], first_isin[symbol] = head_of(rows, names, symbol), rows[0]["isin"]
            figures[symbol] = flags.trading_figures(one_per_day(rows[-TAIL_ROWS:]))
            yield symbol, rows

    panel = panel_of(model, passing())
    nothing = {"families": [], "sector_strength": {"dates": [], "series": []}, "stocks": []}
    if not panel.symbols:
        return {"as_of": None, "universe": 0, **nothing}
    t = len(panel.dates) - 1
    base = {"as_of": panel.dates[-1], "universe": len(panel.symbols)}
    sector = [industry.get(first_isin[s], "") for s in panel.symbols]
    ctx = build_context(model, panel, sector)
    inputs = inputs_for(ctx, t)
    if inputs is None:  # under a year of closes: nothing can be ranked
        return {**base, **nothing}
    results = backtest.past_test(ctx, FAMILIES, sector)
    scores = family_scores(inputs, sector, FAMILIES)
    counting = [s for s, r in zip(scores, results) if backtest.counted(r)]
    score = vote(counting) if counting else np.full(len(panel.symbols), np.nan)
    listed = flags.surveillance_now(model.rows("surveillance", ["date", "isin"]), panel.dates[-1])
    passing_liq = np.where(inputs["liq"] >= LIQUIDITY_FLOOR, inputs["liq"], np.nan)
    thin = flags.thin_below(passing_liq)
    carried = [flags.flags_of(liq=passing_liq[i], thin_below=thin, surveillance=heads[symbol]["isin"] in listed, **figures[symbol]) for i, symbol in enumerate(panel.symbols)]
    ranks = ranks_of(flags.cap_scores(score, np.array([bool(c) for c in carried])), panel.symbols)  # a red flag caps the rank; the shadow rank is the vote alone
    shadow = ranks_of(vote(scores), panel.symbols)
    out = []
    for i in sorted(np.flatnonzero(ranks), key=lambda i: ranks[i]):
        symbol = panel.symbols[i]
        head = heads[symbol]
        day = (head["close"] / head["prev_close"] - 1) * 100 if head["prev_close"] else None
        out.append({"symbol": symbol, "isin": head["isin"], "name": head["name"], "sector": sector[i], "rank": int(ranks[i]), "score": float(score[i]),
                    "flags": carried[i], "shadow": int(shadow[i]), "close": head["close"], "day": day, "m6": inputs["mom6"][i] * 100, "m12": inputs["mom12"][i] * 100,
                    "gap": (1 - inputs["near"][i]) * 100})
    return {**base, "families": [_family(r) for r in results], "sector_strength": _sector_strength(ctx), "stocks": out}


def _family(r: backtest.Result) -> dict:
    """A Family's past-data result as published: whether it counts, and the figures behind it (the IC and t as is, the spread in percent)."""
    return {"name": r.name, "grade": r.grade, "status": r.status, "counted": backtest.counted(r), "months": r.months, "ic": _round(r.ic, 3),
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


def _round(x: float | None, dp: int = 2) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), dp)


def _ideas(_rows, model) -> dict:
    r = ranking_of(model)
    top = [{"symbol": s["symbol"], "isin": s["isin"], "name": s["name"], "sector": s["sector"], "close": s["close"], "day": _round(s["day"]),
            "m6": _round(s["m6"], 1), "m12": _round(s["m12"], 1), "gap": _round(s["gap"], 1), "shadow": s["shadow"], "why": _why(s["m12"], s["gap"])}
           for s in r["stocks"][:TOP]]
    return {"as_of": r["as_of"], "universe": r["universe"], "ranked": len(r["stocks"]), "families": r["families"],
            "sector_strength": r["sector_strength"], "top": top}


def _rank(model) -> dict[str, dict]:
    r = ranking_of(model)
    return {s["symbol"]: {"as_of": r["as_of"], "symbol": s["symbol"], "rank": s["rank"], "of": len(r["stocks"]), "score": _round(s["score"], 3), "flags": s["flags"]}
            for s in r["stocks"]}


def rank_rows(bodies: dict[str, dict], model) -> list[dict]:
    """The day's `rank` sections (symbol -> body) as rows of the calls table: the rank is the call, there is no verdict."""
    who = identity_by_symbol(model)
    isin = place(bodies, {s: i for s, (i, _) in who.items()})
    return [row(date=b["as_of"], isin=isin[s], symbol=s, exchange=who[s][1], kind="rank", horizon_days=0, rank=b["rank"], of=b["of"], score=b["score"])
            for s, b in bodies.items()]


SECTIONS = (Section("ideas", "ranking", _ideas), Section("stock", "rank", _rank, stock=True, record=rank_rows))
