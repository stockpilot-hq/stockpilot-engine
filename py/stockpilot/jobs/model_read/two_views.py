"""Two views (#459, ADR 0028): the model's newest read of each stock set beside today's mechanical call. A stock the model has read keeps its
last read, shown with the day it was made. The two views disagree when the model's word (buy, watch, avoid) is not the word the mechanical
verdict reads as (`brief.CALL_WORDS`); that sets the "two views" mark, which raises the stock on Today. A read older than `STALE_DAYS` against
the newest forecast day is still shown with its date but marks nothing: it says nothing about today. The Job's stock section and the
shared stock list both read this, so a pane and a list never disagree about a mark."""
from datetime import date

from stockpilot.jobs.analyse.brief import CALL_WORDS

STALE_DAYS = 10
READ_COLUMNS = ["date", "isin", "symbol", "call", "chance_pct", "code_call", "code_chance_pct", "summary_en", "summary_bn", "reasons_json",
                "risks_json", "model"]


def word_of(verdict: str | None) -> str | None:
    """The call word a mechanical verdict reads as; None when there is no verdict (no forecast, so nothing to disagree with)."""
    return None if verdict is None else CALL_WORDS.get(verdict, "watch")


def current(model) -> dict[str, dict]:
    """By ISIN: `on` (the day of the stock's newest read), `call`, `chance_pct`, `two_views` (the mark) and `read` (the whole row)."""
    reads = sorted(model.rows("model_views", READ_COLUMNS), key=lambda r: r["date"])
    if not reads:
        return {}
    newest = {r["isin"]: r for r in reads}
    forecasts = [r for r in model.rows("calls", ["date", "isin", "kind", "verdict", "horizon_days"], since=reads[-1]["date"].isoformat()) if r["kind"] == "forecast"]
    day = max((r["date"] for r in forecasts), default=None)
    verdict: dict[str, str] = {}
    for r in sorted((r for r in forecasts if r["date"] == day), key=lambda r: -r["horizon_days"]):
        verdict[r["isin"]] = r["verdict"]  # the shortest horizon is the call shown
    out = {}
    for isin, r in newest.items():
        word = word_of(verdict.get(isin))
        fresh = day is not None and (day - _day(r["date"])).days <= STALE_DAYS
        out[isin] = {"on": r["date"].isoformat(), "call": r["call"], "chance_pct": r["chance_pct"], "read": r,
                     "two_views": bool(word and fresh and r["call"] != word)}
    return out


def _day(d) -> date:
    return d if isinstance(d, date) else date.fromisoformat(str(d))
