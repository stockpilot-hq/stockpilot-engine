"""rank: the method framework with the momentum Family (ADR 0016, trimmed to momentum) ranking the stocks on the master list that pass
the liquidity floor. It feeds the `ideas` payload (the Ideas list and its screener table) and a `rank` section on every ranked stock's
payload (the Watchlist's order). Built from the model tables `prices_raw` and `master`; no source and no table of its own, and the rank
is rebuilt on every run from the newest priced day. A Job on the platform (ADR 0018).

Momentum Family, three Methods of equal weight: the rise from a year ago to a month ago, the rise from six months ago to a month
ago, and nearness to the 1-year high (the inputs of v3's chance model, `stock_call.method.inputs_at`). A stock needs a year of
closes and at least `LIQUIDITY_FLOOR` rupees of median daily turnover; others are not ranked and not listed.
The closes are the chart's split-adjusted ones, so a split the exchange's file leaves uncorrected is no crash."""
import numpy as np

from stockpilot.jobs.movers import LIQUIDITY_FLOOR
from stockpilot.jobs.stock_call import method, panel_of
from stockpilot.jobs.stock_chart import head_of, identity_by_symbol, stocks_by_symbol
from stockpilot.platform.calls_history import place, row
from stockpilot.platform.job import Output, Section

from .framework import Family, Method, family_score, ranks_of, vote

AFTER = ("prices_nse", "master")
SOURCES: list = []
OUTPUT = Output(table="rank", key=(), columns={"date": "date"})

TOP = 50  # the stocks the Ideas list shows, each with one sentence; the screener table lists every ranked stock
FAMILIES = (
    Family("momentum", (
        Method("rise_12_1", lambda i: i["mom12"]),
        Method("rise_6_1", lambda i: i["mom6"]),
        Method("near_high", lambda i: i["near"]),
    )),
)


def transform(raw):
    return []


def score_stocks(inputs: dict[str, np.ndarray], sector: list[str], families: tuple[Family, ...]) -> np.ndarray:
    """The vote of the Families over the stocks that pass the liquidity floor; NaN for the others."""
    passes = inputs["liq"] >= LIQUIDITY_FLOOR  # False for a NaN
    gated = {k: np.where(passes, v, np.nan) for k, v in inputs.items()}
    return vote([family_score(f, gated, sector) for f in families])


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
    heads, first_isin = {}, {}

    def passing():  # each stock's head and ISIN are taken as its rows pass, so twenty years of rows for every stock are never held at once
        for symbol, rows in stocks_by_symbol(model):
            heads[symbol], first_isin[symbol] = head_of(rows, names, symbol), rows[0]["isin"]
            yield symbol, rows

    panel = panel_of(model, passing())
    if not panel.symbols:
        return {"as_of": None, "universe": 0, "sectors": [], "stocks": []}
    t = len(panel.dates) - 1
    inputs = method.inputs_at(panel, t)
    base = {"as_of": panel.dates[-1], "universe": len(panel.symbols)}
    if inputs is None:  # under a year of closes: nothing can be ranked
        return {**base, "sectors": [], "stocks": []}
    sector = [industry.get(first_isin[s], "") for s in panel.symbols]
    score = score_stocks(inputs, sector, FAMILIES)
    ranks = ranks_of(score, panel.symbols)
    sectors = sorted({s for s, r in zip(sector, ranks) if r and s})
    out = []
    for i in sorted(np.flatnonzero(ranks), key=lambda i: ranks[i]):
        symbol = panel.symbols[i]
        head = heads[symbol]
        day = (head["close"] / head["prev_close"] - 1) * 100 if head["prev_close"] else None
        out.append({"symbol": symbol, "name": head["name"], "sector": sector[i], "rank": int(ranks[i]), "score": float(score[i]),
                    "close": head["close"], "day": day, "m6": inputs["mom6"][i] * 100, "m12": inputs["mom12"][i] * 100,
                    "gap": (1 - inputs["near"][i]) * 100})
    return {**base, "sectors": sectors, "stocks": out}


def _round(x: float | None, dp: int = 2) -> float | None:
    return None if x is None else round(float(x), dp)


def _ideas(_rows, model) -> dict:
    r = ranking_of(model)
    stocks = r["stocks"]
    where = {s: i for i, s in enumerate(r["sectors"])}
    columns = {"symbol": [s["symbol"] for s in stocks], "name": [s["name"] for s in stocks], "sector": [where.get(s["sector"], -1) for s in stocks],
               "close": [s["close"] for s in stocks], "day": [_round(s["day"]) for s in stocks], "m6": [_round(s["m6"], 1) for s in stocks],
               "m12": [_round(s["m12"], 1) for s in stocks], "gap": [_round(s["gap"], 1) for s in stocks]}
    return {"as_of": r["as_of"], "universe": r["universe"], "ranked": len(stocks), "sectors": r["sectors"], "table": columns,
            "top": [{"symbol": s["symbol"], "why": _why(s["m12"], s["gap"])} for s in stocks[:TOP]]}


def _rank(model) -> dict[str, dict]:
    r = ranking_of(model)
    return {s["symbol"]: {"as_of": r["as_of"], "symbol": s["symbol"], "rank": s["rank"], "of": len(r["stocks"]), "score": _round(s["score"], 3)}
            for s in r["stocks"]}


def rank_rows(bodies: dict[str, dict], model) -> list[dict]:
    """The day's `rank` sections (symbol -> body) as rows of the calls table: the rank is the call, there is no verdict."""
    who = identity_by_symbol(model)
    isin = place(bodies, {s: i for s, (i, _) in who.items()})
    return [row(date=b["as_of"], isin=isin[s], symbol=s, exchange=who[s][1], kind="rank", horizon_days=0, rank=b["rank"], of=b["of"], score=b["score"])
            for s, b in bodies.items()]


SECTIONS = (Section("ideas", "ranking", _ideas), Section("stock", "rank", _rank, stock=True, record=rank_rows))
