"""stock_call: the `call` section of every stock's payload, the v2 mechanical forecast method on the Job platform.
Seams: the verdict and text rules (a table of cases taken from v2's rules), the method on the recorded prices, and the Job
through the platform's `run` on the recordings. No network."""
import io
import re
import shutil
import sys
import tempfile

import numpy as np
import pyarrow.parquet as pq
import pytest

sys.path.insert(0, "py/tests")

from stockpilot.platform import stock_panel
from stockpilot.jobs import stock_call
from stockpilot.analysis import calls, method, stock_calls
from stockpilot.platform.publish import ModelReader, read_table

DAY = "2026-12-03"

# -- the verdict: v2's lines are buy 57, watch 52, sell 40, hard sell 30 (a chance on a line is on the better side of buy and worse of sell)
VERDICTS = [
    (None, "No view yet"), (0.85, "Buy"), (0.57, "Buy"), (0.569, "Watch"), (0.52, "Watch"), (0.519, "Hold"),
    (0.45, "Hold"), (0.401, "Hold"), (0.40, "Weak"), (0.35, "Weak"), (0.301, "Weak"), (0.30, "Sell"), (0.15, "Sell"),
]


@pytest.mark.parametrize(("chance", "word"), VERDICTS)
def test_the_verdict_follows_the_lines(chance, word):
    assert calls.verdict(chance) == word


def keys(sentences):
    return [s["key"] for s in sentences]


def body(chance, low=1200.0, likely=1330.0, high=1500.0, cases=800, limited=None):
    return calls.call_body("TCS", DAY, chance, (low, likely, high), 800 if cases is None else cases, 0.5, limited)


def test_a_buy_says_why_what_could_go_wrong_and_when_to_sell():
    b = body(0.63)
    assert b["verdict"] == "Buy" and b["chance"] == 0.63 and b["months"] == 3
    assert keys(b["sentences"]) == ["why_buy", "wrong_range", "wrong_odds", "could_rise", "sell_if"]
    en = [s["en"] for s in b["sentences"]]
    assert en[0] == "Our model gives it a 63 in 100 chance of beating the Nifty over 3 months, above our buy line of 57."
    assert en[1] == "It could still fall to about ₹1,200; our range for 3 months runs from ₹1,200 to ₹1,500."
    assert en[2] == "Even a good chance is not sure: about 37 in 100 times like this, it did not beat the Nifty."
    assert en[3] == "It could rise to about ₹1,500." and en[4] == "Sell at once if it falls to ₹1,200."
    assert (b["could_rise_to"], b["sell_at_once_at"]) == (1500.0, 1200.0)


def test_watch_hold_and_weak_add_the_line_to_buy_at():
    for chance, why, word in ((0.54, "why_watch", "Watch"), (0.46, "why_hold", "Hold"), (0.35, "why_weak", "Weak")):
        b = body(chance)
        assert b["verdict"] == word and keys(b["sentences"]) == [why, "wrong_range", "wrong_odds", "could_rise", "buy_if", "sell_if"]
        assert b["sentences"][4]["en"] == "We would buy if the chance reaches 57 in 100."
    assert body(0.35)["sentences"][0]["en"].endswith("near our sell line of 40.")


def test_a_sell_is_below_the_sell_line_and_has_no_buy_if():
    b = body(0.2)
    assert b["verdict"] == "Sell" and keys(b["sentences"])[0] == "why_sell" and "buy_if" not in keys(b["sentences"])
    assert b["sentences"][0]["en"].endswith("below our sell line of 40.")


def test_every_sentence_has_bengali_with_the_same_figures():
    figures = lambda text: set(re.findall(r"[0-9]+(?:,[0-9]{3})*", text))  # noqa: E731 - Bengali digits in the template's own words are not figures
    for chance in (0.63, 0.54, 0.46, 0.35, 0.2):
        for s in body(chance, limited=True)["sentences"]:
            assert re.search("[ঀ-৿]", s["bn"]), s
            assert figures(s["bn"]) <= figures(s["en"]), s


def test_a_thin_base_rate_says_limited_evidence():
    assert body(0.63, cases=12)["limited"] is True and keys(body(0.63, cases=12)["sentences"])[-1] == "limited"
    assert body(0.63, cases=800)["limited"] is False and "limited" not in keys(body(0.63, cases=800)["sentences"])
    assert body(0.63, cases=12)["sentences"][-1]["en"] == "Limited evidence: the past cases behind this are few or have moved."


def test_no_chance_is_no_view_yet_with_one_plain_sentence_and_no_levels():
    b = calls.no_view("TCS", DAY)
    assert (b["verdict"], b["chance"], b["low"], b["high"], b["could_rise_to"], b["sell_at_once_at"]) == ("No view yet", None, None, None, None, None)
    assert b["sentences"] == [{"key": "why_none", "en": "We do not have enough price history to give a view yet.",
                               "bn": "মতামত দেওয়ার মতো দামের ইতিহাস এখনও আমাদের কাছে নেই।"}]
    assert b["as_of"] == DAY and b["symbol"] == "TCS"


# -- the method on the recorded prices (30 stocks, 394 trading days to 3 Dec 2026)

@pytest.fixture(scope="module")
def recorded(real_run, tmp_path_factory):
    """prices_raw, master and the index closes from the real recordings, on a copy of the shared recorded run: (releases, the model reader)."""
    from stockpilot.platform.releases import DirReleases

    shutil.copytree(real_run[0].root, root := tmp_path_factory.mktemp("recorded"), dirs_exist_ok=True)
    store = DirReleases(root)
    return store, ModelReader(store)


@pytest.fixture(scope="module")
def panel(recorded):
    return stock_panel.panel_of(recorded[1])


def adjusted_closes(store, symbol):
    """The recorded closes with the exchange's own ex-date corrections taken out: each day moves by close / prev_close."""
    rows = read_table(store, "prices_raw")
    mine = sorted((r for r in rows if r["symbol"] == symbol and r["series"] == "EQ"), key=lambda r: r["date"])
    out = [mine[0]["close"]]
    for r in mine[1:]:
        out.append(out[-1] * r["close"] / r["prev_close"])
    return out


def test_the_panel_holds_every_recorded_day_and_stock_with_the_nifty_beside_it(recorded, panel):
    assert len(panel.dates) == 394 and panel.dates[-1] == DAY and panel.dates == sorted(panel.dates)
    assert len(panel.symbols) == 30 and panel.close.shape == (394, 30) == panel.value.shape
    assert np.isfinite(panel.bench).all() and panel.bench[-1] > 10_000  # the Nifty 50 level
    i = panel.symbols.index("RELIANCE")
    last = [r for r in read_table(recorded[0], "prices_raw") if r["symbol"] == "RELIANCE" and r["series"] == "EQ"]
    assert panel.close[-1, i] == max(last, key=lambda r: r["date"])["close"]  # the latest adjusted close is the real one
    a = adjusted_closes(recorded[0], "RELIANCE")
    assert panel.close[:, i] / panel.close[-1, i] == pytest.approx(np.array(a) / a[-1])


def test_momentum_is_the_return_from_six_months_to_one_month_ago_ranked_across_the_stocks(recorded, panel):
    t = len(panel.dates) - 1
    got = method.inputs_at(panel, t)
    for sym in ("RELIANCE", "TCS"):
        c = adjusted_closes(recorded[0], sym)
        assert got["mom6"][panel.symbols.index(sym)] == pytest.approx(c[-1 - 21] / c[-1 - 126] - 1)
        assert got["mom12"][panel.symbols.index(sym)] == pytest.approx(c[-1 - 21] / c[-1 - 252] - 1)
        assert got["near"][panel.symbols.index(sym)] == pytest.approx(c[-1] / max(c[-252:]))
    ranks = method.rank01(got["mom6"])
    assert ranks[np.nanargmax(got["mom6"])] == 1.0 and ranks[np.nanargmin(got["mom6"])] == 0.0


def test_a_day_before_a_year_of_closes_has_no_inputs(panel):
    assert method.inputs_at(panel, 251) is None and method.rows_at(panel, 100) is None


def test_the_recorded_year_is_too_thin_to_fit_so_no_stock_gets_a_view(panel):
    assert method.forecast(panel) is None  # v2 needs 300 training rows: 30 stocks over 130 days are under 130


def test_the_fit_runs_on_the_real_prices_and_keeps_to_v2_s_bounds(panel):
    thin = method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30)  # the recorded window only fits a one-month horizon
    f = method.forecast(panel, thin)
    assert f is not None and f.as_of == DAY and 20 <= len(f.stocks) <= 30
    assert f.cases > 0 and 0 < f.base_rate < 1 and 0 < f.coverage <= 1
    for chance, (low, likely, high) in f.stocks.values():
        assert 0.15 <= chance <= 0.85  # the clip
        assert 0 < low <= likely <= high
    assert method.forecast(panel, thin).stocks == f.stocks  # the same prices give the same answer


def test_a_forecast_is_refused_when_its_universe_is_thin_or_its_range_missed_its_coverage():
    ok = {f"S{i}": (0.5, (90.0, 100.0, 110.0)) for i in range(1500)}
    assert method.refusal(method.Forecast(DAY, 800, 0.5, 0.8, ok)) is None
    assert "only 1499 stocks" in method.refusal(method.Forecast(DAY, 800, 0.5, 0.8, dict(list(ok.items())[:1499])))
    assert "outside (0.6, 0.95)" in method.refusal(method.Forecast(DAY, 800, 0.5, 0.97, ok))
    assert "outside (0.6, 0.95)" in method.refusal(method.Forecast(DAY, 800, 0.5, 0.55, ok))


# -- the Job on the platform

def test_every_recorded_stock_has_a_call_that_says_no_view_yet_because_a_year_is_too_thin(recorded):
    built = stock_call.SECTIONS[0].build(recorded[1])
    assert len(built) == 30 and {"RELIANCE", "HDFCBANK", "TCS", "INFY", "APOLLOHOSP"} <= set(built)
    for symbol, b in built.items():
        assert (b["symbol"], b["as_of"], b["verdict"], b["chance"], b["could_rise_to"]) == (symbol, DAY, "No view yet", None, None)
        assert [s["key"] for s in b["sentences"]] == ["why_none"]


def test_the_call_is_the_same_stocks_as_the_chart_and_every_stock_gets_its_call_in_its_shard(recorded):
    from stockpilot.jobs import stock_chart
    from stockpilot.platform import Job
    from stockpilot.platform.screens import current_screens, publish

    assert publish(recorded[0], Job.from_module("stock_call", stock_call), [], lambda: "now") == 30
    stocks = {s: e for screen in current_screens(recorded[0]).values() if screen["key"].startswith("stock-") for s, e in screen["body"]["stocks"].items()}
    assert stocks["RELIANCE"]["call"]["symbol"] == "RELIANCE" and "verdict" not in stocks["RELIANCE"]["call"]  # the word and chance are the bundle's
    assert set(stock_chart.SECTIONS[1].build(recorded[1])) == set(stock_call.SECTIONS[0].build(recorded[1]))


def test_the_platform_runs_the_job_after_its_prices_and_indices(real_run):
    from helpers import screen

    store, reports = real_run  # the recorded run lists its Jobs out of order on purpose
    assert reports["stock_call"].ok, reports["stock_call"].error
    assert reports["stock_call"].sections_built == 30
    assert screen(store, "stock-54")["body"]["stocks"]["TCS"]["call"]["symbol"] == "TCS"


def _panel(stocks, days, bench):
    rng = np.random.default_rng(7)
    close = 100 * np.cumprod(1 + rng.normal(0, 0.01, (days, stocks)), axis=0)
    dates = [f"2025-{1 + d // 28:02d}-{1 + d % 28:02d}" for d in range(days)]
    return method.Panel(dates, [f"S{i}" for i in range(stocks)], close, np.full_like(close, 1e6), bench)


def test_an_empty_index_fails_the_job_while_stocks_have_the_closes(monkeypatch, recorded):
    """The 7 Dec defect: one day of index closes left every stock with no view and the run green."""
    bench = np.full(300, np.nan)
    bench[-1] = 25000.0
    monkeypatch.setattr(stock_calls, "panel_of", lambda model, stocks=None: _panel(1600, 300, bench))
    with pytest.raises(RuntimeError, match="1600 stocks have a year of closes but the forecast returned nothing.*1 of 300 days"):
        stock_call.SECTIONS[0].build(recorded[1])


def test_a_young_universe_with_an_index_is_still_no_view_yet_for_every_stock(monkeypatch, recorded):
    monkeypatch.setattr(stock_calls, "panel_of", lambda model, stocks=None: _panel(1600, 200, np.linspace(20000, 25000, 200)))  # under a year of closes
    built = stock_call.SECTIONS[0].build(recorded[1])
    assert len(built) == 1600 and {b["verdict"] for b in built.values()} == {"No view yet"}


@pytest.fixture
def thin(monkeypatch):
    """The method fitted on the recorded year (one month ahead, 20 stocks enough): the recordings hold 30 stocks, production 2,600."""
    settings = method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0))
    monkeypatch.setattr(stock_calls, "SETTINGS", settings)
    return settings


def test_the_recorded_index_history_gives_every_stock_a_real_verdict(thin, recorded):
    built = stock_call.SECTIONS[0].build(recorded[1])
    assert len(built) == 30 and {b["as_of"] for b in built.values()} == {DAY}
    scored = [b for b in built.values() if b["verdict"] != "No view yet"]
    assert len(scored) >= 20 and all(0.15 <= b["chance"] <= 0.85 and b["low"] <= b["high"] for b in scored)


def test_a_run_whose_index_holds_one_day_fails_instead_of_reporting_success(thin, recorded, tmp_path):
    import shutil

    from helpers import REAL_END, REAL_ENV

    from stockpilot.jobs import indices
    from stockpilot.platform import Job, run
    from stockpilot.platform.publish import MODEL_TAG, publish_table
    from stockpilot.platform.releases import DirReleases

    shutil.copytree(recorded[0].root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    one_day = [r for r in read_table(store, "index_levels") if str(r["date"]) == DAY]
    for name in [n for n in store.assets(MODEL_TAG) if n.startswith("index_levels.")]:
        (tmp_path / MODEL_TAG / name).unlink()
    publish_table(store, indices.OUTPUT, one_day, known_from=DAY)
    [rep] = run([Job.from_module("stock_call", stock_call)], releases=store, env=REAL_ENV, end=REAL_END)
    assert not rep.ok and "30 stocks have a year of closes but the forecast returned nothing" in rep.error and "1 of 394 days" in rep.error


def test_a_job_that_finds_a_thin_fitted_forecast_fails_instead_of_publishing_it(monkeypatch, recorded):
    thin = method.Forecast(DAY, 800, 0.5, 0.8, {"TCS": (0.6, (90.0, 100.0, 110.0))})
    monkeypatch.setattr(method, "forecast", lambda panel, s=method.V2: thin)
    with pytest.raises(RuntimeError, match="only 1 stocks forecast"):
        stock_call.SECTIONS[0].build(recorded[1])


def test_a_fitted_forecast_becomes_calls_with_a_band_and_the_walk_forward_cases(monkeypatch, recorded):
    stocks = {s: (0.6, (90.0, 100.0, 110.0)) for s in ("TCS", "INFY")}
    monkeypatch.setattr(method, "forecast", lambda panel, s=method.V2: method.Forecast(DAY, 800, 0.5, 0.8, stocks))
    monkeypatch.setattr(method, "refusal", lambda f, s=method.V2: None)
    built = stock_call.SECTIONS[0].build(recorded[1])
    tcs = built["TCS"]
    assert (tcs["verdict"], tcs["chance"], tcs["could_rise_to"], tcs["sell_at_once_at"], tcs["base_cases"]) == ("Buy", 0.6, 110.0, 90.0, 800)
    assert built["RELIANCE"]["verdict"] == "No view yet"  # a stock the model could not score


# -- the calls history: each run appends the day's calls (ADR 0024)

def test_two_consecutive_runs_leave_two_dates_of_calls_from_stock_call_and_rank(real_run, tmp_path):
    """The Jobs run on the recorded prices to the day before the last, then to the last: the history holds both dates."""
    from helpers import REAL_END, REAL_ENV, REAL_START

    from stockpilot.jobs import indices, prices_nse, rank
    from stockpilot.platform import Job, calls_history, run
    from stockpilot.platform.publish import MODEL_TAG, publish_table
    from stockpilot.platform.releases import DirReleases

    store, before = DirReleases(tmp_path), "2026-12-02"
    shutil.copytree(real_run[0].root, tmp_path, dirs_exist_ok=True)  # prices, master and indices are in the recorded run; the calls are made here
    for name in [n for n in store.assets(MODEL_TAG) if n.startswith("calls.")]:
        (tmp_path / MODEL_TAG / name).unlink()
    mods = {"stock_call": stock_call, "rank": rank}
    for end in (before, REAL_END):
        for out in (prices_nse.OUTPUT, indices.OUTPUT):  # the prices and index as they stood on `end`
            rows = [r for r in read_table(real_run[0], out.table) if str(r["date"]) <= end]
            for name in [n for n in store.assets(MODEL_TAG) if n.startswith(f"{out.table}.")]:
                (tmp_path / MODEL_TAG / name).unlink()
            publish_table(store, out, rows, known_from=end)
        reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=end)
        assert all(r.ok for r in reports), [r.error for r in reports]
    kept = read_table(store, "calls")
    assert sorted({str(r["date"]) for r in kept}) == [before, REAL_END]
    for day in (before, REAL_END):
        today = [r for r in kept if str(r["date"]) == day]
        assert sum(r["kind"] == "forecast" for r in today) == 30 and sum(r["kind"] == "rank" for r in today) > 0
        assert all(r["isin"].startswith("IN") for r in today)
    assert {c["date"] for c in calls_history.scorecard(store)} == {before, REAL_END}


# -- the partial call (#527): the same method, run for a list of stocks at a live price

def test_a_partial_call_gives_only_the_listed_stocks_the_same_method_at_the_live_price(thin, recorded):
    whole = stock_call.SECTIONS[0].build(recorded[1])
    scored = sorted(s for s, b in whole.items() if b["verdict"] != "No view yet")[:2]
    price = whole[scored[0]]["likely"]
    part = stock_calls.calls_for(recorded[1], scored, live={scored[0]: price * 0.9}, day="2026-12-04")
    assert set(part) == set(scored)
    assert part[scored[0]]["as_of"] == "2026-12-04" and part[scored[1]]["as_of"] == "2026-12-04"  # the live day is the call's day
    assert part[scored[0]]["low"] != whole[scored[0]]["low"]  # the range moved with the price
    assert part[scored[1]]["chance"] is not None and part[scored[1]]["symbol"] == scored[1]


def test_a_partial_call_with_no_live_price_is_the_morning_call(thin, recorded):
    whole = stock_call.SECTIONS[0].build(recorded[1])
    some = sorted(whole)[:3]
    assert stock_calls.calls_for(recorded[1], some) == {s: whole[s] for s in some}
