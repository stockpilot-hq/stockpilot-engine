"""live_scorer (GLOSSARY: Live scorer): once a call's window ends, writes its score into the calls history (ADR 0024), and builds the `scores`
section of the `record` screen from the scores kept so far.

A call is scored over two windows: the horizon it was made for (63 trading days, 3 months) and 21 trading days (1 month). A window ends on the
trading day that many days after the call's day, the days being the exchange's (the main-board days of `prices_raw`). Its score:
- hit: the stock's total return over the window beat the Nifty 50 TRI's (`data/nifty50_tri.csv`, carried past its last day from `index_levels`);
  the stock's side is its split-adjusted close with dividends added back, booked to its last price when it delists inside the window;
- excess: the stock's return less the TRI's;
- Brier (only on the window the chance was told for): (chance - hit)^2, beside (base rate - hit)^2 of the call's base rate alone.
A score is a record: exactly one per call and window, written into the file of the day the window ended, never again on a rerun, and kept
when the Jobs that derive the screens are rebuilt. A Job on the platform (ADR 0018): no source of its own; it reads the calls and the prices."""
from __future__ import annotations

from bisect import bisect_right
from datetime import date, timedelta

from stockpilot.platform import calls_history
from stockpilot.contract_generated import NO_VIEW
from stockpilot.platform.calls_history import SCORES, brier_pair, call_id
from stockpilot.platform.job import Section
from stockpilot.platform.price_reader import STOCK_SERIES, PriceReader
from stockpilot.platform.publish import is_in, read_table
from stockpilot.platform.real_history import TRI_CSV
from stockpilot.platform.stock_panel import actions_by_isin, actions_of, adjust
from stockpilot.replay.inputs import extend_tri, read_tri

AFTER = ("prices_nse", "indices", "forecast")
SOURCES: list = []
OUTPUT = SCORES
READS = ("call_scores",)

SHORT_WINDOW = 21  # trading days: the 1-month window every call of a longer horizon is also scored over
LOOKBACK_DAYS = 10  # calendar days of prices read before the oldest unscored call, so its entry day has a bar
RECENT = 30  # scored calls the record screen lists
TOO_EARLY, LEAN_UNTIL = 30, 100  # scored calls before a result is called a lean, and a result (the contract's RECORD_TOO_EARLY and RECORD_LEAN_UNTIL)


def windows_of(horizon: int) -> tuple[int, ...]:
    """The windows a call of this horizon (trading days) is scored over: its own, and the short one when its own is longer."""
    return (horizon, SHORT_WINDOW) if horizon > SHORT_WINDOW else (horizon,)


def _level_on(days: list[str], levels: list[float], day: str) -> float | None:
    """The level of a series on `day`, or on the latest day before it; None before its first."""
    i = bisect_right(days, day) - 1
    return levels[i] if i >= 0 else None


def _trading_days(model, since: str) -> list[str]:
    t = model.table("prices_raw", ["date", "series"], since)
    t = t.filter(is_in(t["series"], STOCK_SERIES))
    return sorted({d.isoformat() for d in t["date"].to_pylist()})


def _tri(model) -> tuple[list[str], list[float]]:
    index = [r for r in model.rows("index_levels", ["date", "index", "close", "div_yield"]) if r["index"] == "Nifty 50"]
    tri = extend_tri(read_tri(TRI_CSV), index)
    days = sorted(tri)
    return days, [tri[d] for d in days]


def transform(raw, tables) -> list[dict]:
    """The scores of every call window that has ended and has none yet."""
    model = tables.model
    kept = {(r["call_id"], r["window_days"]) for r in tables["call_scores"]}
    pending = [(c, w) for c in read_table(model.store, "calls") if c["kind"] == "forecast" and c["verdict"] != NO_VIEW and c["chance"] is not None
               for w in windows_of(c["horizon_days"]) if (call_id({**c, "date": str(c["date"])}), w) not in kept]
    if not pending:
        return []
    first = min(str(c["date"]) for c, _ in pending)
    since = (date.fromisoformat(first) - timedelta(days=LOOKBACK_DAYS)).isoformat()
    calendar = _trading_days(model, since)
    tri_days, tri_levels = _tri(model)
    due = []  # (call, window, entry day, exit day)
    for c, w in pending:
        entry = bisect_right(calendar, str(c["date"])) - 1
        if entry >= 0 and entry + w < len(calendar):
            due.append((c, w, calendar[entry], calendar[entry + w]))
    if not due:
        return []
    bars = PriceReader(model).bars({c["isin"] for c, *_ in due}, since, columns=["volume"])
    actions = actions_by_isin(model)
    level: dict[str, tuple[list[str], list[float]]] = {}
    out = []
    for c, w, entry_day, exit_day in due:
        days = bars.get(c["isin"])
        if not days:
            continue
        if c["isin"] not in level:
            adj = adjust(days, actions_of(days, actions))
            level[c["isin"]] = ([str(d["date"]) for d in days], [d["close"] * f for d, f in zip(days, adj.total or adj.factor)])
        stock_in, stock_out = (_level_on(*level[c["isin"]], day) for day in (entry_day, exit_day))
        tri_in, tri_out = (_level_on(tri_days, tri_levels, day) for day in (entry_day, exit_day))
        if None in (stock_in, stock_out, tri_in, tri_out):
            continue
        stock_ret, tri_ret = stock_out / stock_in - 1, tri_out / tri_in - 1
        hit = int(stock_ret > tri_ret)
        told = w == c["horizon_days"]  # the chance was told for the call's own horizon, not for the short window
        chance, base_rate = (c["chance"], c["base_rate"]) if told else (None, None)
        brier, base_brier = brier_pair(chance, base_rate, hit)
        out.append({"date": exit_day, "call_id": call_id({**c, "date": str(c["date"])}), "isin": c["isin"], "window_days": w, "hit": hit,
                    "stock_ret": stock_ret, "tri_ret": tri_ret, "excess": stock_ret - tri_ret, "chance": chance, "base_rate": base_rate,
                    "brier": brier, "base_brier": base_brier})
    return out


def _mean(xs: list[float]) -> float | None:
    return sum(xs) / len(xs) if xs else None


def _standing(n: int) -> str:
    return "too_early" if n < TOO_EARLY else "lean" if n < LEAN_UNTIL else "result"


def _reliability(scores: list[dict]) -> list[dict]:
    """Ten bins of told chance: what was said (mean chance) beside what happened (share that hit), the empty bins left out."""
    told = [s for s in scores if s["chance"] is not None]
    bins: dict[int, list[dict]] = {}
    for s in told:
        bins.setdefault(min(int(s["chance"] * 10), 9), []).append(s)
    return [{"from": b / 10, "to": (b + 1) / 10, "said": _mean([s["chance"] for s in g]), "happened": _mean([s["hit"] for s in g]), "n": len(g)}
            for b, g in sorted(bins.items())]


def record_body(cards: list[dict], as_of: str | None) -> dict:
    """The `record.scores` section from the scorecard's calls (`calls_history.scorecard`): a window each for 3 months and 1 month, and the newest scored calls."""
    scored = [(c, s) for c in cards for s in c["scores"]]
    windows = []
    for w in sorted({s["window_days"] for _, s in scored} | {63, SHORT_WINDOW}, reverse=True):
        group = [s for _, s in scored if s["window_days"] == w]
        told = [s for s in group if s["brier"] is not None]
        windows.append({"window_days": w, "months": round(w / 21), "n": len(group), "standing": _standing(len(group)),
                        "hit_share": _mean([s["hit"] for s in group]), "mean_excess": _mean([s["excess"] for s in group]),
                        "brier": _mean([s["brier"] for s in told]), "base_brier": _mean([s["base_brier"] for s in told if s["base_brier"] is not None]),
                        "reliability": _reliability(group)})
    newest = sorted(scored, key=lambda cs: (cs[1]["scored_on"], cs[0]["symbol"], cs[1]["window_days"]), reverse=True)[:RECENT]
    recent = [{"symbol": c["symbol"], "call_on": c["date"], "scored_on": s["scored_on"], "window_days": s["window_days"], "verdict": c["verdict"],
               "chance": s["chance"], "hit": bool(s["hit"]), "excess": s["excess"]} for c, s in newest]
    return {"as_of": as_of, "windows": windows, "recent": recent}


def _section(_rows, model) -> dict:
    return record_body(calls_history.scorecard(model.store), model.newest("prices_raw"))


SECTIONS = (Section("record", "scores", _section),)
