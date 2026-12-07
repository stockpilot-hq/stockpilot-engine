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
    assert all(len(chart[k]) == len(chart["d"]) for k in ("o", "h", "l", "c", "v", "ma50", "ma200"))
    recent = [r["date"].isoformat() for r in raw[-stock_chart.DAILY_DAYS :]]
    assert chart["d"][-len(recent) :] == recent  # every one of the last 260 trading days, one candle each


def test_old_days_are_weekly_candles_that_keep_the_week_s_range_and_volume(real_run):
    store, _ = real_run
    raw = prices_of(store, "RELIANCE")
    chart = stock_chart.chart_of(raw, daily_days=100, weekly_days=10_000)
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
    assert year * (stock_chart.DAILY_DAYS + stock_chart.WEEKLY_DAYS / 5 + 30 * 12) < 200_000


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
    assert c["ma50"][48] is None and c["ma50"][49] is not None and c["ma200"][-1] is None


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


def test_every_stock_gets_its_head_and_chart_in_its_shard_under_the_price_day(real_run):
    from stockpilot.platform import Job
    from stockpilot.platform.screens import current_screens, publish

    store, _ = real_run
    assert publish(store, Job.from_module("stock_chart", stock_chart), [], lambda: "now") == 2 * len(built(store)["head"])
    stocks = {s: e for sc in current_screens(store).values() if sc["key"].startswith("stock-") for s, e in sc["body"]["stocks"].items()}
    chart = stocks["RELIANCE"]["chart"]
    assert chart["as_of"] == DAY and chart["c"][-1] == prices_of(store, "RELIANCE")[-1]["close"]




def _priced(store, *rows):
    from stockpilot.jobs.prices_nse import OUTPUT
    from stockpilot.platform.publish import publish_table

    publish_table(store, OUTPUT, [{**row(day, close, close), "symbol": symbol, "isin": isin, "series": series, "exchange": exchange, "trades": 1, "delivery_qty": None, "delivery_pct": None}
                                  for symbol, isin, series, exchange, day, close in rows])


def test_an_etf_an_sme_stock_and_a_bse_only_stock_are_charted_with_their_exchange_and_a_fund_is_not(tmp_path):
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    days = ("2026-12-02", DAY)
    _priced(store, *[("GOLDETF", "INE000E01010", "EQ", "NSE", d, 60.0) for d in days], *[("SMECO", "INE000S01010", "SM", "NSE", d, 80.0) for d in days],
            *[("ONLYBSE", "INE000B01010", "B", "BSE", d, 40.0) for d in days], *[("AFUND", "INE000F02010", "EQ", "NSE", d, 9.0) for d in days])
    list_stocks(store, "INE000E01010", kind="etf")
    list_stocks(store, "INE000S01010", "INE000B01010", day=DAY)
    list_stocks(store, "INE000F02010", kind="fund")
    got = built(store)
    assert set(got["head"]) == set(got["chart"]) == {"GOLDETF", "SMECO", "ONLYBSE"}
    assert {s: h["exchange"] for s, h in got["head"].items()} == {"GOLDETF": "NSE", "SMECO": "NSE", "ONLYBSE": "BSE"}


def test_the_main_series_wins_a_day_over_the_sme_and_bse_groups_when_a_stock_has_both():
    c = stock_chart.chart_of([row("2026-11-02", 10.0, 10.0, series="B"), row("2026-11-02", 11.0, 10.0, series="EQ")])
    assert c["c"] == [11.0]


def action(ex, kind, share_factor=None, amount=None):
    return {"ex_date": ex, "kind": kind, "share_factor": share_factor, "amount": amount}


def test_a_listed_one_for_ten_split_shows_no_jump_even_where_the_exchange_and_the_volume_show_none():
    # 1:10 on 11-04, prev_close uncorrected and volume flat: the heuristic cannot see it, the corporate-actions table does
    days = [row("2026-11-02", 1000.0, 999.0), row("2026-11-03", 1010.0, 1000.0), row("2026-11-04", 101.0, 1010.0), row("2026-11-05", 102.0, 101.0)]
    assert stock_chart.chart_of(days)["c"] == [1000.0, 1010.0, 101.0, 102.0]  # without the action it is taken for a crash
    c = stock_chart.chart_of(days, actions=[action("2026-11-04", "split", 10.0)])
    assert c["c"] == [100.0, 101.0, 101.0, 102.0]


def test_a_split_the_exchange_already_corrected_is_not_adjusted_twice():
    days = [row("2026-11-02", 200.0, 199.0), row("2026-11-03", 202.0, 200.0), row("2026-11-04", 101.0, 101.0), row("2026-11-05", 102.0, 101.0)]
    assert stock_chart.chart_of(days, actions=[action("2026-11-04", "split", 2.0)])["c"] == [100.0, 101.0, 101.0, 102.0]


def test_an_ex_date_on_a_day_with_no_price_applies_from_the_next_priced_day():
    days = [row("2026-11-02", 1000.0, 999.0), row("2026-11-04", 100.0, 1000.0), row("2026-11-05", 101.0, 100.0)]
    assert stock_chart.chart_of(days, actions=[action("2026-11-03", "bonus", 10.0)])["c"] == [100.0, 100.0, 101.0]


def test_a_stock_with_a_dividend_gets_a_with_dividend_series_ending_on_the_real_close():
    days = [row("2026-11-02", 100.0, 100.0), row("2026-11-03", 100.0, 100.0), row("2026-11-04", 95.0, 100.0), row("2026-11-05", 95.0, 95.0)]
    c = stock_chart.chart_of(days, actions=[action("2026-11-04", "dividend", amount=5.0)])
    assert c["c"] == [100.0, 100.0, 95.0, 95.0]  # adjusted for splits only: the dividend is a real drop
    assert c["tr"] == [95.0, 95.0, 95.0, 95.0]  # holding through the Rs 5 dividend earned nothing net


def test_a_stock_without_dividends_has_no_with_dividend_series():
    days = [row("2026-11-02", 100.0, 100.0), row("2026-11-03", 101.0, 100.0)]
    assert "tr" not in stock_chart.chart_of(days)
    assert "tr" not in stock_chart.chart_of(days, actions=[action("2026-11-03", "bonus", 2.0)])


def test_the_with_dividend_series_follows_the_weekly_fold_of_old_days():
    days = [f"2026-11-{d:02d}" for d in range(2, 7)]
    c = stock_chart.chart_of([row(d, 100.0, 100.0) for d in days], actions=[action("2026-11-04", "dividend", amount=1.0)], daily_days=2)
    assert len(c["tr"]) == len(c["d"]) == 3


def test_one_action_listed_twice_adjusts_once():
    # the exchange can list a split under two subjects, or under a stock's old and new ISIN: same day, kind and size is one event
    twice = {"INE000A01010": [action("2026-11-04", "split", 10.0)], "INE000A01011": [action("2026-11-04", "split", 10.0), action("2026-11-04", "dividend", amount=1.0)]}
    got = stock_chart.actions_of([{"isin": "INE000A01010"}, {"isin": "INE000A01011"}], twice)
    assert [(a["kind"], a["share_factor"], a["amount"]) for a in got] == [("split", 10.0, None), ("dividend", None, 1.0)]


def test_a_stock_whose_isin_changed_finds_its_actions_under_the_old_isin_by_symbol():
    # the stock's rows hold only its new ISIN (its old one's NSE rows end the day before, too far from its first BSE row to be one history),
    # but the exchange listed the face-value split and bonus under the old ISIN and the same symbol
    old = {"INE000A01010": [{**action("2026-11-04", "split", 2.0), "symbol": "ABC"}, {**action("2026-11-04", "bonus", 2.0), "symbol": "ABC"}]}
    index = stock_chart.ActionIndex(old, {"ABC": old["INE000A01010"]})
    got = stock_chart.actions_of([{"isin": "INE000A01099", "symbol": "ABC"}], index)
    assert [(a["kind"], a["share_factor"]) for a in got] == [("split", 2.0), ("bonus", 2.0)]
    assert stock_chart.actions_of([{"isin": "INE000A01099", "symbol": "XYZ"}], index) == []


def test_actions_found_by_isin_and_by_symbol_count_once(tmp_path):
    from datetime import date

    from stockpilot.jobs import corporate_actions
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    r = {"symbol": "ABC", "isin": "INE000A01010", "ex_date": date(2026, 11, 4), "record_date": None, "kind": "split", "subject": "Split Rs 10 to Rs 1",
         "amount": None, "share_factor": 10.0, "face_value": 10.0, "source": "nse"}
    publish_table(store, corporate_actions.OUTPUT, [r], known_from="2026-11-01")
    index = stock_chart.actions_by_isin(ModelReader(store))
    assert len(stock_chart.actions_of([{"isin": "INE000A01010", "symbol": "ABC"}], index)) == 1
    assert len(stock_chart.actions_of([{"isin": "INE000A01010", "symbol": "ABC"}, {"isin": "INE000A01099", "symbol": "ABC"}], index)) == 1
    assert len(stock_chart.actions_of([{"isin": "INE000A01099", "symbol": "ABC"}], index)) == 1


def test_the_corporate_actions_table_is_read_by_isin_and_empty_before_its_first_run(tmp_path):
    from datetime import date

    from stockpilot.jobs import corporate_actions
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    assert stock_chart.actions_by_isin(ModelReader(store)) == {}
    r = {"symbol": "ABC", "isin": "INE000A01010", "ex_date": date(2026, 11, 4), "record_date": None, "kind": "split", "subject": "Split Rs 10 to Rs 1",
         "amount": None, "share_factor": 10.0, "face_value": 10.0, "source": "nse"}
    publish_table(store, corporate_actions.OUTPUT, [r], known_from="2026-11-01")
    [a] = stock_chart.actions_by_isin(ModelReader(store))["INE000A01010"]
    assert (a["kind"], a["share_factor"], str(a["ex_date"])) == ("split", 10.0, "2026-11-04")


def test_the_averages_are_the_fifty_and_two_hundred_day_ones_of_the_adjusted_close():
    days = [row(f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", 100.0 + i, 100.0 + i - 1) for i in range(210)]
    c = stock_chart.chart_of(days)
    assert c["ma50"][49] == round(sum(100.0 + i for i in range(50)) / 50, 2)
    assert c["ma200"][199] == round(sum(100.0 + i for i in range(200)) / 200, 2) and c["ma200"][198] is None
    assert "ma2" not in c and "ma10" not in c


def test_the_nifty_and_the_sector_index_ride_the_chart_filled_forward_over_a_day_without_an_index_close():
    days = [row("2026-11-02", 100.0, 100.0), row("2026-11-03", 101.0, 100.0), row("2026-11-04", 102.0, 101.0)]
    nifty = {"2026-11-03": 24000.0, "2026-11-04": 24100.0}
    sector = {"2026-11-02": 50.0, "2026-11-04": 52.0}
    c = stock_chart.chart_of(days, nifty=nifty, sector=sector)
    assert c["nf"] == [None, 24000.0, 24100.0]  # nothing before the index's first close
    assert c["sx"] == [50.0, 50.0, 52.0]
    assert "nf" not in stock_chart.chart_of(days) and "sx" not in stock_chart.chart_of(days, nifty=nifty)


def test_old_weekly_candles_carry_the_index_close_of_the_week_s_last_day():
    days = [f"2026-10-{d:02d}" for d in (5, 6, 7, 8, 9, 12, 13, 14, 15, 16)]
    nifty = {d: 24000.0 + i for i, d in enumerate(days)}
    c = stock_chart.chart_of([row(d, 100.0, 100.0) for d in days], daily_days=2, nifty=nifty)
    assert c["nf"] == [24004.0, 24007.0, 24008.0, 24009.0]


def test_a_stock_is_matched_to_its_sector_index_by_the_master_list_s_industry_and_an_unmatched_one_has_none():
    assert stock_chart.sector_index_of("Financial Services") == "Nifty Financial Services"
    assert stock_chart.sector_index_of("Information Technology") == "Nifty IT"
    assert stock_chart.sector_index_of("Diversified") is None and stock_chart.sector_index_of(None) is None


def test_the_industries_of_the_recorded_master_list_find_their_sector_index(real_run):
    store, _ = real_run
    industries = {r["industry"] for r in read_table(store, "master") if r["industry"]}
    assert industries & set(stock_chart.SECTOR_INDEX), "no recorded industry is one the chart knows"
    assert {i for i in industries if i in stock_chart.SECTOR_INDEX} >= {"Financial Services", "Information Technology"} & industries


def test_the_chart_reads_only_the_nifty_and_the_sector_indices_from_the_index_levels_table(real_run):
    store, _ = real_run
    got = stock_chart.index_closes(ModelReader(store))
    assert "Nifty 50" in got and set(got) <= {"Nifty 50", *stock_chart.SECTOR_INDEX.values()}


def test_twenty_years_with_the_index_columns_still_fit_a_part():
    days = [row(f"{2007 + i // 250}-{1 + i % 250 // 21:02d}-{1 + i % 21:02d}", 1000.0 + i * 0.37, 1000.0 + (i - 1) * 0.37) for i in range(20 * 250)]
    nifty = {str(r["date"]): 20000.0 + i for i, r in enumerate(days)}
    c = stock_chart.chart_of(days, nifty=nifty, sector=nifty)
    assert len(json.dumps(c, separators=(",", ":"))) < 200_000
