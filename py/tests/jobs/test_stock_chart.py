"""stock_chart: each stock's `head` and `chart` sections of the stock payload, built from `prices_raw` and the master list.
Seams: the platform's `run` on the recorded prices, and the section builders. No network."""
import io
import json

import pyarrow.parquet as pq
from helpers import list_stocks

from stockpilot.jobs import stock_chart
from stockpilot.platform.publish import ModelReader, read_table

DAY = "2026-12-03"


def prices_of(store, symbol):
    rows = read_table(store, "prices_raw")
    return sorted((r for r in rows if r["symbol"] == symbol and r["series"] == "EQ"), key=lambda r: r["date"])


def built(store):
    return {sec.section: sec.build(ModelReader(store)) for sec in stock_chart.SECTIONS}


def test_the_chart_of_a_recorded_stock_ends_on_the_last_real_close(real_run):
    store, reports = real_run
    assert reports["stock_chart"].ok, reports["stock_chart"].error
    raw = prices_of(store, "RELIANCE")
    chart = built(store)["chart"]["RELIANCE"]
    assert chart["as_of"] == DAY and chart["d"][-1] == DAY
    assert chart["c"][-1] == raw[-1]["close"]  # the latest candle is the real price
    assert chart["d"] == sorted(chart["d"]) and len(set(chart["d"])) == len(chart["d"])
    assert all(len(chart[k]) == len(chart["d"]) for k in ("o", "h", "l", "c", "v", "ma2", "ma10"))
    recent = [r["date"].isoformat() for r in raw[-stock_chart.DAILY_DAYS :]]
    assert chart["d"][-len(recent) :] == recent  # every one of the last 500 trading days, one candle each


def test_old_days_are_weekly_candles_that_keep_the_week_s_range_and_volume(real_run):
    store, _ = real_run
    raw = prices_of(store, "RELIANCE")
    chart = stock_chart.chart_of(raw, daily_days=100)
    old = chart["d"][:-100]
    assert old and len({stock_chart.iso_week(d) for d in old}) == len(old), "one candle per week before the daily stretch"
    assert chart["d"][-100:] == [r["date"].isoformat() for r in raw[-100:]]
    first_week = [r for r in raw if stock_chart.iso_week(r["date"].isoformat()) == stock_chart.iso_week(old[0])]
    assert chart["v"][0] == sum(r["volume"] for r in first_week)
    assert chart["h"][0] >= max(chart["o"][0], chart["c"][0]) >= min(chart["o"][0], chart["c"][0]) >= chart["l"][0]
    assert len(chart["d"]) < len(raw)


def test_a_chart_with_every_recorded_day_fits_a_part_with_room_for_twenty_years(real_run):
    store, _ = real_run
    chart = built(store)["chart"]["RELIANCE"]
    year = len(json.dumps(chart, separators=(",", ":"))) / len(chart["d"]) * 1.0
    assert year * (stock_chart.DAILY_DAYS + 20 * 52) < 200_000


def test_the_head_names_the_stock_and_gives_its_last_two_closes(real_run):
    store, _ = real_run
    raw = prices_of(store, "TCS")
    head = built(store)["head"]["TCS"]
    assert head["name"] and head["isin"] == raw[-1]["isin"] and head["exchange"] == "NSE"
    assert (head["as_of"], head["close"], head["prev_close"]) == (DAY, raw[-1]["close"], raw[-1]["prev_close"])


def test_the_head_carries_the_day_s_delivery_share_from_the_exchange_s_file(real_run):
    store, _ = real_run
    heads = built(store)["head"]
    for symbol in ("RELIANCE", "TCS"):
        last = prices_of(store, symbol)[-1]
        assert last["delivery_pct"] is not None and 0 < last["delivery_pct"] <= 100
        assert heads[symbol]["delivery_pct"] == last["delivery_pct"]


def test_a_day_with_no_delivery_figure_gives_none_never_zero():
    day = {**row("2026-12-03", 10.0, 10.0), "delivery_pct": None}
    assert stock_chart.head_of([day], {"INE000A01010": "Abc Ltd"}, "ABC")["delivery_pct"] is None


def test_every_recorded_stock_has_both_sections(real_run):
    store, _ = real_run
    sections = built(store)
    assert {"RELIANCE", "HDFCBANK", "TCS", "INFY", "APOLLOHOSP"} <= set(sections["head"])
    assert set(sections["head"]) == set(sections["chart"])


def row(day, close, prev, series="EQ"):
    return {"date": day, "symbol": "ABC", "series": series, "isin": "INE000A01010", "open": close, "high": close, "low": close, "close": close,
            "prev_close": prev, "volume": 10, "turnover": 1.0}


def test_a_split_leaves_no_cliff_and_the_latest_candle_stays_real():
    # a 1:2 split on the third day: the exchange's own prev_close is already corrected there
    c = stock_chart.chart_of([row("2026-11-02", 200.0, 199.0), row("2026-11-03", 202.0, 200.0), row("2026-11-04", 101.0, 101.0), row("2026-11-05", 102.0, 101.0)])
    assert c["c"] == [100.0, 101.0, 101.0, 102.0]


def test_a_split_the_exchange_did_not_correct_still_leaves_no_cliff():
    # 1:5 on the third day, but prev_close is yesterday's raw close, and the day's volume jumps about fivefold
    days = [row("2026-11-02", 500.0, 499.0), row("2026-11-03", 505.0, 500.0), {**row("2026-11-04", 101.0, 505.0), "volume": 50}, row("2026-11-05", 102.0, 101.0)]
    assert [d["volume"] for d in days] == [10, 10, 50, 10]
    c = stock_chart.chart_of(days)
    assert c["c"] == [100.0, 101.0, 101.0, 102.0]


def test_a_real_crash_on_ordinary_volume_is_not_taken_for_a_split():
    c = stock_chart.chart_of([row("2026-11-02", 500.0, 499.0), row("2026-11-03", 100.0, 500.0), row("2026-11-04", 101.0, 100.0)])
    assert c["c"] == [500.0, 100.0, 101.0]


def test_the_recorded_five_for_one_split_the_exchange_left_uncorrected_leaves_no_cliff(real_run):
    store, _ = real_run
    raw = prices_of(store, "KOTAKBANK")
    drop = min(b["close"] / b["prev_close"] for b in raw)
    assert drop < 0.25, "the recording still holds the exchange's uncorrected 14 Jan 2026 previous close"
    chart = built(store)["chart"]["KOTAKBANK"]
    steps = [b / a for a, b in zip(chart["c"], chart["c"][1:])]
    assert 0.9 < min(steps) and max(steps) < 1.1, "no day moves more than 10% in the adjusted chart"
    assert chart["c"][-1] == raw[-1]["close"]


def test_a_day_with_a_main_and_a_trade_for_trade_row_counts_once_and_the_main_one_wins():
    c = stock_chart.chart_of([row("2026-11-02", 10.0, 10.0), row("2026-11-02", 11.0, 10.0, series="BE"), row("2026-11-03", 12.0, 10.0, series="BE")])
    assert c["d"] == ["2026-11-02", "2026-11-03"] and c["c"][-1] == 12.0 and c["o"][0] == 10.0 * c["c"][0] / 10.0


def test_a_moving_average_starts_only_when_its_window_is_full():
    days = [f"2026-{m:02d}-{d:02d}" for m in (1, 2, 3, 4) for d in range(1, 29)]
    c = stock_chart.chart_of([row(d, 100.0 + i, 100.0 + i - 1) for i, d in enumerate(days)])
    assert c["ma2"][40] is None and c["ma2"][41] is not None and c["ma10"][-1] is None


def test_a_stock_that_stopped_trading_long_before_the_newest_day_has_no_payload(tmp_path):
    from stockpilot.jobs.prices_nse import OUTPUT
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    def r(symbol, day):
        return {**row(day, 50.0, 49.0), "symbol": symbol, "isin": f"INE{symbol}", "trades": 1, "delivery_qty": None, "delivery_pct": None}

    store = DirReleases(tmp_path)
    publish_table(store, OUTPUT, [r("LIVE", "2026-10-01"), r("LIVE", "2026-12-03"), r("GONE", "2026-10-01")])
    list_stocks(store, "INELIVE", "INEGONE")
    assert set(built(store)["head"]) == {"LIVE"} == set(built(store)["chart"])


def test_the_sink_gets_one_part_per_stock_and_section_under_the_price_day(real_run):
    from stockpilot.platform import Job
    from stockpilot.platform.publish import publish_stock_sections

    store, _ = real_run

    class Sink:
        def publish_stock(self, as_of, parts):
            self.as_of, self.parts = as_of, parts

    sink = Sink()
    sent = publish_stock_sections(store, Job.from_module("stock_chart", stock_chart), sink)
    assert sink.as_of == DAY and sent == len(sink.parts) == 2 * len(built(store)["head"])
    env = sink.parts["reliance.chart"]
    assert (env["key"], env["symbol"], env["section"], env["as_of"]) == ("stock", "RELIANCE", "chart", DAY) and len(env["hash"]) == 64
    assert env["body"]["c"][-1] == prices_of(store, "RELIANCE")[-1]["close"]


def test_a_part_is_named_from_the_symbol_and_the_section():
    assert stock_chart.part_name("RELIANCE", "chart") == "reliance.chart"
    assert stock_chart.part_name("M&M", "head") == "m-and-m.head"
    assert stock_chart.part_name("BAJAJ-AUTO", "head") == "bajaj-auto.head"
