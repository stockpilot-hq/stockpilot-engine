"""A backfilled stock's payload carries its full series (#388): every day since 2006 for the five long-history recordings, days older
than a year as weekly candles for one more year and monthly before, each chart under 200 KB, and a later daily run appends from the watermark."""
import json

import pytest

from helpers import screen

from stockpilot.platform import stock_panel
from stockpilot.jobs import stock_chart
from stockpilot.platform.screens import stock_screen_name

LONG = ["RELIANCE", "HDFCBANK", "TCS", "INFY", "ITC"]
CHART_LIMIT = 200_000
FIRST_MONTH = {"INFY": "2011-07"}  # the exchange listed it as INFOSYSTCH until mid 2011: the symbol's own series starts there


def chart_of(store, symbol):
    """The chart section of a stock, as the stock's shard screen carries it."""
    return screen(store, stock_screen_name(symbol))["body"]["stocks"][symbol]["chart"]


def test_the_backfill_and_the_recent_window_run_without_a_replay_miss(full_run):
    _, reports = full_run
    for name in ("prices_nse", "master", "stock_chart"):
        assert reports[name].ok, (name, reports[name].error)


@pytest.mark.parametrize("symbol", LONG)
def test_a_long_history_stock_carries_its_whole_series_in_one_section_under_200_kb(full_run, symbol):
    body = chart_of(full_run[0], symbol)
    assert body["d"][0][:7] <= FIRST_MONTH.get(symbol, "2006-01")  # the first monthly candle: the first recorded month, or earlier
    assert body["d"][-1] == "2026-12-03" == body["as_of"]
    assert len(json.dumps(body, separators=(",", ":"))) < CHART_LIMIT


@pytest.mark.parametrize("symbol", LONG)
def test_days_older_than_a_year_are_weekly_for_a_year_then_monthly_and_the_last_year_daily(full_run, symbol):
    d = chart_of(full_run[0], symbol)["d"]
    older, recent = d[: -stock_panel.DAILY_DAYS], d[-stock_panel.DAILY_DAYS :]
    weekly = [x for x in older if x >= "2024-11-01"]
    monthly = older[: len(older) - len(weekly)]
    assert len(weekly) - len({stock_chart.iso_week(x) for x in weekly}) <= 1 and len(weekly) > 40  # one candle a week (the week the stretch starts in may be cut in two)
    assert len({x[:7] for x in monthly}) == len(monthly) > 150  # one candle a month
    assert 250 <= stock_panel.DAILY_DAYS <= 270 and recent[0] > "2025-10-01"  # about one year of trading days
    assert len(d) > 300  # the whole life held, not one year


def test_a_stock_recorded_for_the_recent_set_only_has_just_those_days(full_run):
    d = chart_of(full_run[0], "SBIN")["d"]
    assert d[0] == "2025-05-02" and len(d) < 394


def test_the_series_has_no_cliff_where_a_split_or_bonus_happened(full_run):
    for symbol in LONG:
        chart = chart_of(full_run[0], symbol)
        c = [x for x, d in zip(chart["c"], chart["d"]) if d >= "2024-10-01"]
        steps = [abs(b / a - 1) for a, b in zip(c, c[1:])]
        assert max(steps) < 0.5, (symbol, max(steps))  # weekly steps; a 2-for-1 split left in would be 50%. Monthly steps swing more: the content check's jump test reads the daily series before it is folded

