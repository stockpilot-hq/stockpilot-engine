"""stock_list: the one public list of stocks that the Today and Watchlist screens share (spec #394, ticket #410): every stock with a price,
its last two closes, delivery share, sector, month of closes, momentum rank and latest call. Owner data never enters it: the client picks
the held and watched stocks out of it. Seam: the platform's `run` on the real recordings (30 stocks, to 3 Dec 2026). No network."""
import tempfile

import pytest

from stockpilot.jobs import stock_list
from stockpilot.platform.publish import ModelReader, read_table

DAY = "2026-12-03"


@pytest.fixture(scope="module")
def built():
    from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS

    from stockpilot.jobs import announcements, indices, master, prices_nse, rank, stock_call, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    class Sink:
        def publish(self, key, envelope):
            pass

        def publish_stock(self, as_of, parts):
            pass

    store = DirReleases(tempfile.mkdtemp())
    mods = dict(prices_nse=prices_nse, master=master, indices=indices, announcements=announcements, stock_chart=stock_chart, stock_call=stock_call,
                rank=rank, stock_list=stock_list)
    reports = {r.name: r for r in run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END,
                                      payload_sink=Sink(), symbols=REAL_SYMBOLS)}
    assert all(r.ok for r in reports.values()), {n: r.error for n, r in reports.items() if not r.ok}
    return store, {s.key: s.build([], ModelReader(store)) for s in stock_list.SECTIONS}


def rows_of(body):
    return {r["symbol"]: r for r in body["stocks"]}


def test_both_screens_get_the_same_list(built):
    _, bodies = built
    assert set(bodies) == {"today", "watchlist"} and bodies["today"] == bodies["watchlist"]


def test_every_priced_stock_is_listed_with_its_last_two_closes_and_the_day(built):
    store, bodies = built
    body = bodies["today"]
    assert body["as_of"] == DAY and len(body["stocks"]) == 30
    raw = {r["symbol"]: r for r in read_table(store, "prices_raw") if r["series"] == "EQ" and r["date"].isoformat() == DAY}
    for symbol, row in rows_of(body).items():
        assert row["price"] == raw[symbol]["close"] and row["price_on"] == DAY and row["isin"] == raw[symbol]["isin"]
        assert row["name"] and row["prev_close"] == raw[symbol]["prev_close"]


def test_a_row_carries_the_latest_call_and_rank_from_the_calls_history(built):
    store, bodies = built
    calls = [r for r in read_table(store, "calls") if r["date"].isoformat() == DAY]
    forecast = {r["symbol"]: r for r in calls if r["kind"] == "forecast"}
    ranked = {r["symbol"]: r for r in calls if r["kind"] == "rank"}
    assert forecast and ranked
    for symbol, row in rows_of(bodies["today"]).items():
        assert row["verdict"] == forecast[symbol]["verdict"] and row["chance"] == forecast[symbol]["chance"]
        assert row["stop_at"] == forecast[symbol]["sell_at_once_at"] and row["call_on"] == DAY
        assert row["rank"] == (ranked[symbol]["rank"] if symbol in ranked else None)


def test_a_row_has_a_month_of_closes_ending_on_the_price(built):
    _, bodies = built
    for row in bodies["today"]["stocks"]:
        assert 20 <= len(row["spark"]) <= stock_list.SPARK_DAYS and row["spark"][-1] == row["price"]


def test_the_list_holds_no_owner_data(built):
    _, bodies = built
    assert set(bodies["today"]) == {"as_of", "stocks"}
    assert not {"held", "quantity", "watched", "starred"} & set(bodies["today"]["stocks"][0])


def test_the_run_publishes_a_today_and_a_watchlist_screen_and_the_today_screen_has_filings_and_indices(built):
    from stockpilot.platform.publish import current_screens

    store, bodies = built
    screens = current_screens(store)
    assert screens["today"]["body"]["sections"]["stocks"] == bodies["today"]
    assert {"stocks", "events", "indices"} <= set(screens["today"]["body"]["sections"])
    assert screens["watchlist"]["body"]["sections"] == {"stocks": bodies["watchlist"]}
