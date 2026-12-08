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

    from stockpilot.jobs import events, indices, master, prices_nse, rank, stock_call, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tempfile.mkdtemp())
    mods = dict(prices_nse=prices_nse, master=master, indices=indices, events=events, stock_chart=stock_chart, stock_call=stock_call,
                rank=rank, stock_list=stock_list)
    reports = {r.name: r for r in run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END,
                                      symbols=REAL_SYMBOLS)}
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
    from stockpilot.platform.screens import current_screens

    store, bodies = built
    screens = current_screens(store)
    assert screens["today"]["body"]["sections"]["stocks"] == bodies["today"]
    assert {"stocks", "events", "indices"} <= set(screens["today"]["body"]["sections"])
    assert screens["watchlist"]["body"]["sections"] == {"stocks": bodies["watchlist"]}


def test_a_row_names_what_moved_since_the_call_before_today_s(tmp_path):
    """R29: the word changed or the chance moved 5 points: the row says since when, from what; a steady stock has none."""
    from datetime import date

    from helpers import list_stocks

    from stockpilot.jobs import prices_nse
    from stockpilot.platform import calls_history
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    days = ("2026-12-02", "2026-12-03")
    prices = [{**{c: 1.0 for c in prices_nse.OUTPUT.columns}, "isin": f"INE00{n}", "symbol": s, "series": "EQ", "exchange": "NSE", "date": date.fromisoformat(d), "volume": 1, "trades": 1}
              for n, s in enumerate(("MOVED", "SAME", "WORD"), 1) for d in days]
    publish_table(store, prices_nse.OUTPUT, prices)
    list_stocks(store, "INE001", "INE002", "INE003")
    spec = {"MOVED": ("INE001", ("Hold", 0.50), ("Hold", 0.58)), "SAME": ("INE002", ("Hold", 0.50), ("Hold", 0.52)), "WORD": ("INE003", ("Hold", 0.50), ("Buy", 0.51))}
    for sym, (isin, before, now) in spec.items():
        for d, (verdict, chance) in zip(days, (before, now)):
            publish_table(store, calls_history.CALLS, [calls_history.row(date=d, isin=isin, symbol=sym, exchange="NSE", kind="forecast", horizon_days=63, verdict=verdict, chance=chance, sell_at_once_at=1.0)])
    got = rows_of(stock_list.build([], ModelReader(store)))
    assert got["MOVED"]["change"] == {"since": "2026-12-02", "from_verdict": "Hold", "from_chance": 0.5}
    assert got["WORD"]["change"]["from_verdict"] == "Hold" and got["SAME"]["change"] is None


def test_a_row_carries_the_models_dated_read_and_the_two_views_mark(tmp_path):
    """#459: a stock the model has read shows its word and day beside the mechanical call; the mark is set when the two disagree."""
    from datetime import date

    from helpers import list_stocks
    from test_two_views import read

    from stockpilot.jobs import model_read, prices_nse
    from stockpilot.platform import calls_history
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    prices = [{**{c: 1.0 for c in prices_nse.OUTPUT.columns}, "isin": f"INE00{n}", "symbol": s, "series": "EQ", "exchange": "NSE", "date": date.fromisoformat(DAY),
               "volume": 1, "trades": 1} for n, s in enumerate(("DIFF", "SAME", "UNREAD"), 1)]
    publish_table(store, prices_nse.OUTPUT, prices)
    list_stocks(store, "INE001", "INE002", "INE003")
    for sym, isin in (("DIFF", "INE001"), ("SAME", "INE002"), ("UNREAD", "INE003")):
        publish_table(store, calls_history.CALLS, [calls_history.row(date=DAY, isin=isin, symbol=sym, exchange="NSE", kind="forecast", horizon_days=63,
                                                                      verdict="Weak", chance=0.3, sell_at_once_at=1.0)])
    publish_table(store, model_read.OUTPUT, [read("INE001", DAY, call="buy", chance=65), read("INE002", DAY, call="avoid", chance=30)])
    got = rows_of(stock_list.build([], ModelReader(store)))
    assert got["DIFF"]["model_view"] == {"on": DAY, "call": "buy", "chance_pct": 65, "two_views": True}
    assert got["SAME"]["model_view"] == {"on": DAY, "call": "avoid", "chance_pct": 30, "two_views": False}
    assert got["UNREAD"]["model_view"] is None


def test_a_row_carries_the_levels_that_change_its_view_from_the_same_forecast(built):
    """The browser compares live prices with these (#450). The recorded window is too short for any view, so the forecast rows are read
    as a Buy with levels 5% above and 10% below the close; a stock with no view has no levels."""
    store, bodies = built
    close = {r["isin"]: r["price"] for r in bodies["today"]["stocks"]}

    class Viewed(ModelReader):
        def rows(self, table, columns=None, since=None, as_of=None):
            rows = super().rows(table, columns, since, as_of)
            if table == "calls":
                for r in rows:
                    if r["kind"] == "forecast":
                        r.update(verdict="Buy", chance=0.6, up_at=round(close[r["isin"]] * 1.05, 2), down_at=round(close[r["isin"]] * 0.9, 2))
            return rows

    section = next(s for s in stock_list.SECTIONS if s.key == "today")
    for row in section.build([], Viewed(store))["stocks"]:
        assert (row["up_at"], row["down_at"]) == (round(close[row["isin"]] * 1.05, 2), round(close[row["isin"]] * 0.9, 2))
    for row in bodies["today"]["stocks"]:
        assert (row["up_at"], row["down_at"]) == (None, None)


def test_a_day_that_first_said_no_view_yet_shows_the_real_call_on_the_lists_and_shards_after_a_rerun(monkeypatch, tmp_path):
    """#541: the 7 Dec calls file was first written while the index held one day. The rerun's real calls replace those rows, so a list row, its
    stock shard and the pane's call history say one word; and a real call is never replaced by a later run."""
    from helpers import REAL_END, REAL_ENV, REAL_START

    from stockpilot.jobs import events, indices, master, prices_nse, rank, stock_call, stock_chart
    from stockpilot.jobs.stock_call import method
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases
    from stockpilot.platform.screens import stock_screens

    store = DirReleases(tmp_path)
    mods = dict(prices_nse=prices_nse, master=master, indices=indices, events=events, stock_chart=stock_chart, stock_call=stock_call, rank=rank, stock_list=stock_list)

    def go():
        reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END)
        assert all(r.ok for r in reports), [r.error for r in reports if not r.ok]
        return rows_of(stock_list.build([], ModelReader(store)))

    assert {r["verdict"] for r in go().values()} == {"No view yet"}  # the day's file is first written with no view
    monkeypatch.setattr(stock_call, "SETTINGS", method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0)))
    real = go()
    assert "No view yet" not in {r["verdict"] for r in real.values()}
    shards = {s: e for screen in stock_screens(store).values() for s, e in screen["body"]["stocks"].items()}
    for symbol, row in real.items():
        assert shards[symbol]["call"]["verdict"] == row["verdict"]
        assert shards[symbol]["calls"][0]["verdict"] == row["verdict"]  # the pane's "What changed" reads this history
    monkeypatch.undo()  # a later run that holds no view again
    assert {s: r["verdict"] for s, r in go().items()} == {s: r["verdict"] for s, r in real.items()}
