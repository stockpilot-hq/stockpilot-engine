"""A backfilled stock's payload carries its full series (#388): every day since 2006 for the five long-history recordings, days older
than two years as weekly candles, each Part under 200 KB, and a later daily run appends from the watermark."""
import json

import pytest

from stockpilot.jobs import stock_chart

LONG = ["RELIANCE", "HDFCBANK", "TCS", "INFY", "ITC"]
PART_LIMIT = 200_000
FIRST_CANDLE = {"INFY": "2011-07-01"}  # the exchange listed it as INFOSYSTCH until mid 2011: the symbol's own series starts there


def chart_part(parts, symbol):
    return parts[f"{symbol.lower()}.chart"]


def test_the_backfill_and_the_recent_window_run_without_a_replay_miss(full_run):
    _, reports, _ = full_run
    for name in ("prices_nse", "master", "stock_chart"):
        assert reports[name].ok, (name, reports[name].error)


@pytest.mark.parametrize("symbol", LONG)
def test_a_long_history_stock_carries_its_whole_series_in_one_part_under_200_kb(full_run, symbol):
    _, _, parts = full_run
    part = chart_part(parts, symbol)
    body = part["body"]
    assert body["d"][0] <= FIRST_CANDLE.get(symbol, "2006-01-13")  # the first weekly candle of the first recorded fortnight
    assert body["d"][-1] == "2026-12-03" == part["as_of"]
    assert len(json.dumps(body, separators=(",", ":"))) < PART_LIMIT


@pytest.mark.parametrize("symbol", LONG)
def test_days_older_than_two_years_are_weekly_and_the_last_two_years_daily(full_run, symbol):
    _, _, parts = full_run
    d = chart_part(parts, symbol)["body"]["d"]
    old, recent = d[: -stock_chart.DAILY_DAYS], d[-stock_chart.DAILY_DAYS :]
    assert len({stock_chart.iso_week(x) for x in old}) == len(old)  # one candle a week
    assert 480 <= stock_chart.DAILY_DAYS <= 520 and recent[0] > "2024-10-01"  # about two years of trading days
    assert len(d) > 1100  # twenty years held, not two


def test_a_stock_recorded_for_the_recent_set_only_has_just_those_days(full_run):
    _, _, parts = full_run
    d = chart_part(parts, "SBIN")["body"]["d"]
    assert d[0] == "2025-05-02" and len(d) == 394


def test_the_series_has_no_cliff_where_a_split_or_bonus_happened(full_run):
    _, _, parts = full_run
    for symbol in LONG:
        c = chart_part(parts, symbol)["body"]["c"]
        steps = [abs(b / a - 1) for a, b in zip(c, c[1:])]
        assert max(steps) < 0.5, (symbol, max(steps))  # weekly steps; a 2-for-1 split left in would be 50%
