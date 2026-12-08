"""The content check through its one seam: problems(store, today) over a model store."""
import json

import pytest
from datetime import date
from pathlib import Path

from stockpilot.platform import content_check
from stockpilot.platform.content_check import problems
from stockpilot.platform.publish import MODEL_TAG
from stockpilot.platform.screens import current_screens
from stockpilot.platform.releases import DirReleases

MORNING = {"events", "rank"}
EMPTY = json.loads((Path(__file__).parents[1] / "fixtures/content_check/empty_morning.json").read_text())


def test_the_real_run_passes(real_run):
    store, _ = real_run
    assert problems(store, "2026-12-03", MORNING) == []


def test_the_real_run_s_adjusted_prices_hold_no_jump(real_run):
    assert problems(real_run[0], "2026-12-03", MORNING | {"stock_chart"}) == []


def test_twenty_years_of_real_prices_jump_on_two_one_for_one_bonuses_until_the_actions_table_lists_them(full_run, tmp_path, monkeypatch):
    """The recorded 2006 and 2017 bonuses of NSE-priced stocks that the exchange's file leaves uncorrected and the volume heuristic cannot see (volume fell that day); a third, priced by a BSE group then, is not judged."""
    import shutil
    from datetime import date

    from stockpilot.jobs import corporate_actions, stock_chart
    from stockpilot.platform.publish import ModelReader, publish_table

    monkeypatch.setattr(stock_chart, "DAILY_DAYS", 10**6)  # judge the whole history, not only the daily candles
    monkeypatch.setattr(content_check, "JUMP_MAX_GAP_DAYS", 10**6)  # the recordings hold a few days a year, far apart
    assert problems(full_run[0], "2026-12-03", {"stock_chart"}) == ["2 stocks have an unexplained daily price jump over 40%, first RELIANCE on 2017-09-07 (-50%)."]
    shutil.copytree(full_run[0].root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    isin = {symbol: i for i, symbol, _ in stock_chart.stocks_by_isin(ModelReader(store))}
    bonus = [{"symbol": s, "isin": isin[s], "ex_date": date.fromisoformat(d), "record_date": None, "kind": "bonus", "subject": "Bonus 1:1", "amount": None, "share_factor": 2.0,
              "face_value": None, "source": "nse"} for s, d in (("INFY", "2006-07-13"), ("TCS", "2006-07-28"), ("RELIANCE", "2017-09-07"))]
    publish_table(store, corporate_actions.OUTPUT, bonus, known_from="2026-12-01")
    assert problems(store, "2026-12-03", {"stock_chart"}) == []


def test_a_day_with_no_tagged_events_fails(real_run):
    store, _ = real_run
    assert problems(store, "2026-12-04", MORNING) == ["No event today (2026-12-04) is tagged to a stock."]


def test_the_recorded_empty_morning_fails_naming_each_empty_screen(tmp_path):
    store = DirReleases(tmp_path)
    for key, state in EMPTY["payloads"].items():
        store.put(MODEL_TAG, f"payload_{key}.json", json.dumps(state).encode())
    assert problems(store, "2026-12-05", MORNING) == [
        "The events screen was published empty.",
        "The ideas screen was published empty.",
        "No event today (2026-12-05) is tagged to a stock.",
    ]


def test_the_check_never_needs_a_network(monkeypatch, real_run):
    import socket

    def refuse(*a, **k):
        raise AssertionError("network used")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    assert problems(real_run[0], "2026-12-03", MORNING) == []


def test_a_rerun_without_the_events_job_is_not_failed_for_events(real_run):
    store, _ = real_run
    assert problems(store, "2026-12-04", {"rank"}) == []


def shard_store(tmp_path, blob_bytes):
    from types import SimpleNamespace

    from stockpilot.platform.job import Job, Output, Section
    from stockpilot.platform.screens import publish

    body = {"as_of": "2026-12-03", "symbol": "TCS", "name": "x" * blob_bytes, "isin": "INE000A01010", "exchange": "NSE", "close": 1.0, "prev_close": 1.0, "delivery_pct": None}
    section = Section("stock", "head", lambda model: {"TCS": body}, stock=True)
    store = DirReleases(tmp_path)
    publish(store, Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=Output("t", ("k",), {"k": "string"}), SECTIONS=(section,))), [], lambda: "t")
    return store


def test_a_built_shard_over_three_megabytes_fails_naming_it(tmp_path):
    from stockpilot.platform.content_check import big_shards

    assert big_shards(current_screens(shard_store(tmp_path, 3_100_000))) == ["The stock-54 shard is 3.1 MB, over the 3 MB limit."]


def test_a_shard_under_the_limit_passes(tmp_path):
    from stockpilot.platform.content_check import big_shards

    assert big_shards(current_screens(shard_store(tmp_path, 2_900_000))) == []


def test_every_shard_of_the_real_run_is_under_the_limit(full_run):
    from stockpilot.platform.content_check import big_shards

    assert big_shards(current_screens(full_run[0])) == []


def history_store(tmp_path, listed, first_price):
    """A model store with one listed stock per (listing day, first price day) pair and a price on its first day and on 2026-12-03."""
    from stockpilot.jobs import master, prices_nse
    from stockpilot.platform.publish import publish_table

    store = DirReleases(tmp_path)
    stocks = [{**{c: None for c in master.OUTPUT.columns}, "isin": f"INE{n:03d}A01010", "kind": "stock", "name": f"S{n}", "nse_symbol": f"S{n}",
               "listed_on": date.fromisoformat(day), "name_variants": [], "symbol_spans": []} for n, day in enumerate(listed)]
    publish_table(store, master.OUTPUT, stocks, known_from="2026-12-03")
    prices = [{"isin": s["isin"], "symbol": s["nse_symbol"], "series": "EQ", "date": day, "open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0,
               "prev_close": 1.0, "volume": 1, "turnover": 1.0, "trades": 1, "delivery_qty": None, "delivery_pct": None}
              for s, first in zip(stocks, first_price) for day in {first, "2026-12-03"}]
    publish_table(store, prices_nse.OUTPUT, prices)
    return store


def test_a_stock_with_less_history_than_its_listing_age_fails_naming_it(tmp_path):
    store = history_store(tmp_path, ["2001-03-05", "2001-03-05"], ["2001-03-06", "2020-01-01"])
    assert problems(store, "2026-12-03", {"prices_nse"}) == ["1 listed stock has less price history than its listing age allows, first S1 (listed 2001-03-05, prices from 2020-01-01)."]


def test_full_history_passes_and_a_listing_before_the_exchange_files_begin_is_held_to_the_first_file(tmp_path):
    store = history_store(tmp_path, ["1980-01-01", "2026-06-01", "2001-03-05"], ["1994-11-03", "2026-06-02", "2001-03-05"])
    assert problems(store, "2026-12-03", {"prices_nse"}) == []


def test_the_history_check_runs_only_when_prices_ran(tmp_path):
    store = history_store(tmp_path, ["2001-03-05"], ["2020-01-01"])
    assert problems(store, "2026-12-03", {"rank"}) == []


def test_a_store_with_no_price_file_before_2006_has_no_history_to_check(tmp_path):
    store = history_store(tmp_path, ["2010-03-05"], ["2020-01-01"])
    assert problems(store, "2026-12-03", {"prices_nse"}) == []


# The adjusted price series: the jump check and the cross-check against Yahoo (#454). Each test builds a one-stock store.
ISIN = "INE000A01010"
DAYS = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]


def price_store(tmp_path, closes, actions=(), yahoo=None, series="EQ", symbol="ABC", days=DAYS, isins=None):
    from datetime import date

    from helpers import list_stocks

    from stockpilot.jobs import corporate_actions, prices_nse
    from stockpilot.platform.job import Output
    from stockpilot.platform.publish import publish_table

    store = DirReleases(tmp_path)
    isins = isins or [ISIN] * len(days)  # one ISIN a day: a stock whose ISIN changed under the same symbol has two
    rows = [{"isin": i, "symbol": symbol, "series": series, "date": d, "open": c, "high": c, "low": c, "close": c, "prev_close": p, "volume": 1, "turnover": 1.0, "trades": 1,
             "delivery_qty": None, "delivery_pct": None} for i, d, c, p in zip(isins, days, closes, [closes[0], *closes])]
    publish_table(store, prices_nse.OUTPUT, rows)
    list_stocks(store, *dict.fromkeys(isins))
    full = [{"symbol": symbol, "isin": ISIN, "ex_date": date.fromisoformat(ex), "record_date": None, "kind": kind, "subject": f"{kind} {ex}", "amount": amount, "share_factor": factor,
             "face_value": None, "source": "nse"} for ex, kind, factor, amount in actions]
    if full:
        publish_table(store, corporate_actions.OUTPUT, full, known_from="2026-11-01")
    if yahoo:
        table = Output("prices_yahoo", ("isin", "date"), {"isin": "string", "date": "date", "adj_close": "float64"})
        publish_table(store, table, [{"isin": ISIN, "date": d, "adj_close": v} for d, v in zip(days, yahoo)])
    return store


CHART = {"stock_chart"}


def test_an_unexplained_daily_jump_over_forty_percent_fails_naming_the_stock_and_day(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 150.0, 150.0])
    assert problems(store, "2026-11-05", CHART) == ["1 stock has an unexplained daily price jump over 40%, first ABC on 2026-11-04 (+50%)."]


def test_a_fall_of_over_forty_percent_fails_too(tmp_path):
    assert len(problems(price_store(tmp_path, [100.0, 100.0, 40.0, 40.0]), "2026-11-05", CHART)) == 1  # (a fall to exactly half would read as an uncorrected 1:2 split)


def test_a_move_of_thirty_percent_passes(tmp_path):
    assert problems(price_store(tmp_path, [100.0, 100.0, 130.0, 130.0]), "2026-11-05", CHART) == []


def test_a_listed_one_for_ten_split_is_no_jump(tmp_path):
    store = price_store(tmp_path, [1000.0, 1000.0, 100.0, 100.0], actions=[("2026-11-04", "split", 10.0, None)])
    assert problems(store, "2026-11-05", CHART) == []


def test_a_demerger_on_the_day_explains_a_jump(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 50.0, 50.0], actions=[("2026-11-04", "demerger", None, None)])
    assert problems(store, "2026-11-05", CHART) == []


def test_a_dividend_that_moves_the_price_on_its_ex_date_is_no_jump(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 58.0, 58.0], actions=[("2026-11-04", "dividend", None, 40.0)])
    assert problems(store, "2026-11-05", CHART) == []


def test_a_fall_of_over_forty_percent_beyond_the_dividend_is_still_a_jump(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 58.0, 58.0], actions=[("2026-11-04", "dividend", None, 1.0)])
    assert len(problems(store, "2026-11-05", CHART)) == 1


def test_a_new_isin_under_the_same_symbol_with_a_unit_split_the_feed_lacks_is_no_jump(tmp_path):
    other = "INE000A01028"
    store = price_store(tmp_path, [100.0, 100.0, 10.0, 10.0], isins=[ISIN, ISIN, other, other])
    assert problems(store, "2026-11-05", CHART) == []


def test_a_real_jump_after_an_isin_handover_is_still_judged(tmp_path):
    other = "INE000A01028"
    store = price_store(tmp_path, [100.0, 10.0, 10.0, 20.0], isins=[ISIN, other, other, other])
    assert problems(store, "2026-11-05", CHART) == ["1 stock has an unexplained daily price jump over 40%, first ABC on 2026-11-05 (+100%)."]


def test_a_bonus_that_leaves_a_jump_behind_is_not_an_explanation(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 50.0, 50.0], actions=[("2026-11-04", "bonus", 1.1, None)])
    assert len(problems(store, "2026-11-05", CHART)) == 1


JUMPING = [100.0, 100.0, 150.0, 150.0]


@pytest.mark.parametrize("series", ["A", "B", "XT", "SM", "ST"])
def test_a_jump_in_a_bse_group_or_an_sme_series_is_not_judged(tmp_path, series):
    # only NSE's main-board feed (EQ, BE) has a corporate-actions source and a stock the owners can act on
    assert problems(price_store(tmp_path, JUMPING, series=series), "2026-11-05", CHART) == []


def test_a_jump_in_nse_s_trade_for_trade_series_is_judged(tmp_path):
    assert len(problems(price_store(tmp_path, JUMPING, series="BE"), "2026-11-05", CHART)) == 1


@pytest.mark.parametrize("symbol", ["ABC-RE", "ABC-RE3"])
def test_a_rights_entitlement_ticker_is_not_a_stock(tmp_path, symbol):
    assert problems(price_store(tmp_path, JUMPING, symbol=symbol), "2026-11-05", CHART) == []


def test_a_move_after_a_week_without_a_price_is_not_a_daily_move(tmp_path):
    days = ["2026-10-20", "2026-11-03", "2026-11-04", "2026-11-05"]  # the stock traded nothing for two weeks
    assert problems(price_store(tmp_path, [100.0, 150.0, 150.0, 150.0], days=days), "2026-11-05", CHART) == []


def test_a_move_after_a_long_weekend_still_is(tmp_path):
    days = ["2026-10-30", "2026-11-03", "2026-11-04", "2026-11-05"]
    assert len(problems(price_store(tmp_path, [100.0, 150.0, 150.0, 150.0], days=days), "2026-11-05", CHART)) == 1


def test_a_jump_older_than_the_daily_candles_is_not_judged(tmp_path, monkeypatch):
    from stockpilot.jobs import stock_chart

    monkeypatch.setattr(stock_chart, "DAILY_DAYS", 2)  # the chart's last two days are daily candles: the jump is two days before them
    assert problems(price_store(tmp_path, [100.0, 150.0, 150.0, 150.0]), "2026-11-05", CHART) == []
    assert len(problems(price_store(tmp_path, [100.0, 100.0, 150.0, 150.0]), "2026-11-05", CHART)) == 1


def test_a_skipped_jump_does_not_hide_a_later_one(tmp_path):
    days = ["2026-10-01", "2026-10-20", "2026-10-21", "2026-10-22"]  # a gap, then a real jump in a row of days
    assert problems(price_store(tmp_path, [100.0, 150.0, 150.0, 300.0], days=days), "2026-11-05", CHART) == ["1 stock has an unexplained daily price jump over 40%, first ABC on 2026-10-22 (+100%)."]


def test_the_price_checks_apply_only_when_the_chart_job_ran(tmp_path):
    assert problems(price_store(tmp_path, [100.0, 100.0, 150.0, 150.0]), "2026-11-05", {"rank"}) == []


def test_yahoo_agreeing_with_the_with_dividend_series_passes(tmp_path):
    # a Rs 5 dividend on 11-04: the with-dividend close is flat; Yahoo's adjusted close, anchored on the same real close, is the same
    store = price_store(tmp_path, [100.0, 100.0, 95.0, 95.0], actions=[("2026-11-04", "dividend", None, 5.0)], yahoo=[95.0, 95.0, 95.0, 95.0])
    assert problems(store, "2026-11-05", CHART) == []


def test_yahoo_disagreeing_beyond_tolerance_is_listed(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 95.0, 95.0], actions=[("2026-11-04", "dividend", None, 5.0)], yahoo=[90.0, 90.0, 95.0, 95.0])
    assert problems(store, "2026-11-05", CHART) == ["1 stock disagrees with Yahoo's adjusted close by more than 3%: ABC (on 2026-11-02 ours 95.0, Yahoo's 90.0)."]


def test_a_small_difference_inside_tolerance_passes(tmp_path):
    store = price_store(tmp_path, [100.0, 100.0, 95.0, 95.0], actions=[("2026-11-04", "dividend", None, 5.0)], yahoo=[94.0, 94.0, 95.0, 95.0])
    assert problems(store, "2026-11-05", CHART) == []


def test_no_yahoo_answer_means_no_cross_check(tmp_path):
    assert problems(price_store(tmp_path, [100.0, 100.0, 95.0, 95.0], actions=[("2026-11-04", "dividend", None, 5.0)]), "2026-11-05", CHART) == []


# Ideas candidates (#455): the client takes held stocks out of the top 40, so under 20 before that filter leaves it short.

def ideas_screen(n, as_of="2026-12-03"):
    return {"ideas": {"key": "ideas", "body": {"version": 1, "sections": {"ranking": {"as_of": as_of, "top": [{"symbol": f"S{i}"} for i in range(n)]}}}}}


def test_the_real_run_has_twenty_ideas_candidates_or_more(real_run):
    from stockpilot.platform.content_check import few_ideas

    assert few_ideas(current_screens(real_run[0])) == []


def test_nineteen_ideas_candidates_fail_and_twenty_pass():
    from stockpilot.platform.content_check import few_ideas

    assert few_ideas(ideas_screen(19)) == ["The Ideas list has 19 candidates before the owner's held stocks come out, under the 20 it needs."]
    assert few_ideas(ideas_screen(20)) == [] and few_ideas(ideas_screen(40)) == []


def test_an_ideas_screen_with_no_day_is_the_empty_screen_check_s_to_report_not_this_one():
    from stockpilot.platform.content_check import few_ideas

    assert few_ideas(ideas_screen(0, as_of=None)) == [] and few_ideas(ideas_screen(0)) == [] and few_ideas({}) == []


def test_the_ideas_check_runs_only_when_rank_ran(monkeypatch):
    from stockpilot.platform import content_check

    monkeypatch.setattr(content_check, "current_screens", lambda store: ideas_screen(3))
    monkeypatch.setattr(content_check, "empty_screens", lambda screens: [])
    assert content_check.problems(None, "2026-12-03", {"flows"}) == []
    assert len(content_check.problems(None, "2026-12-03", {"rank"})) == 1


def _shards(verdicts):
    """Stock shards (two stocks' calls per shard) holding the given verdicts."""
    calls = [{"call": {"verdict": v, "sentences": [{"key": "x"}]}} for v in verdicts]
    return {f"stock-{i // 2}": {"body": {"stocks": {f"S{i + j}": c for j, c in enumerate(calls[i:i + 2])}}} for i in range(0, len(calls), 2)}


def test_a_run_below_the_minimum_share_of_real_verdicts_fails_and_says_the_counts():
    got = content_check.few_verdicts(_shards(["Buy"] * 300 + ["No view yet"] * 700))
    assert got == ["Only 300 of 1000 stocks (30%) have a real verdict, under the 50% a run needs: Buy 300, No view yet 700."]


def _lists(verdicts):
    """The Today and Watchlist screens, each holding the one stock list with the given verdicts (None: a stock with no call row)."""
    rows = [{"symbol": f"S{i}", "verdict": v} for i, v in enumerate(verdicts)]
    return {k: {"body": {"sections": {"stocks": {"as_of": "2026-12-08", "stocks": rows}}}} for k in ("today", "watchlist")}


def test_a_run_whose_lists_are_all_no_view_yet_fails_though_its_shards_hold_real_calls():
    screens = {**_shards(["Hold"] * 1000), **_lists(["No view yet"] * 1000)}
    got = content_check.few_verdicts(screens)
    assert got == ["Only 0 of 1000 stocks (0%) on the lists have a real verdict, under the 50% a run needs: No view yet 1000."]


def test_a_stock_list_row_with_no_call_counts_as_no_view_yet():
    got = content_check.few_verdicts(_lists([None] * 1000))
    assert got == ["Only 0 of 1000 stocks (0%) on the lists have a real verdict, under the 50% a run needs: No view yet 1000."]


def test_lists_with_real_verdicts_pass_and_a_small_list_is_not_judged():
    assert content_check.few_verdicts({**_shards(["Hold"] * 1000), **_lists(["Hold", "Weak"] * 500)}) == []
    assert content_check.few_verdicts(_lists(["No view yet"] * 30)) == []


def test_a_small_panel_such_as_the_recordings_is_not_judged():
    assert content_check.few_verdicts(_shards(["No view yet"] * 30)) == []


def test_a_run_at_or_above_the_minimum_share_passes():
    assert content_check.few_verdicts(_shards(["Buy", "Hold", "Sell", "Weak", "Watch"] + ["No view yet"] * 5)) == []


def test_a_run_with_no_calls_at_all_is_left_to_the_empty_screen_check():
    assert content_check.few_verdicts({}) == []


def test_the_verdict_share_is_checked_only_when_stock_call_ran(monkeypatch, tmp_path):
    monkeypatch.setattr(content_check, "current_screens", lambda store: _shards(["No view yet"] * 1000))
    store = DirReleases(tmp_path)
    assert problems(store, "2026-12-03", {"rank"}) == []
    assert problems(store, "2026-12-03", {"stock_call"}) == ["Only 0 of 1000 stocks (0%) have a real verdict, under the 50% a run needs: No view yet 1000."]
