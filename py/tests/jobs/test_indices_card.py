"""The market card's trend line and 52-week counts (spec #510, ticket #542). Seams: the section builder `indices.build_section` and
`indices.week52_counts`, which the Job's section reads from `index_levels` and `prices_raw` once per run, never per request."""
from datetime import date, timedelta

from stockpilot.jobs import indices

END = date(2026, 12, 3)


def _levels(index, closes):
    """Index closes by days before 2026-12-03 (0 is that day)."""
    return [{"date": (END - timedelta(days=n)).isoformat(), "index": index, "close": c, "change_pct": 0.0, "pe": None, "pb": None, "div_yield": None} for n, c in closes.items()]


def _bars(isin, highs_lows, series="EQ"):
    """Price rows by days before 2026-12-03 as `{n: (high, low)}`."""
    return [{"date": (END - timedelta(days=n)).isoformat(), "isin": isin, "series": series, "high": h, "low": lo} for n, (h, lo) in highs_lows.items()]


def test_the_card_indices_carry_their_closes_of_the_last_30_days_and_the_others_none():
    levels = _levels("Nifty 50", {0: 110.0, 10: 105.5, 29: 100.0, 31: 99.0, 60: 90.0}) + _levels("Nifty Pharma", {0: 5.0, 3: 4.0})
    by_name = {i["name"]: i for i in indices.build_section(levels, [])["indices"]}
    assert by_name["Nifty 50"]["trend"] == [100.0, 105.5, 110.0]  # oldest first, ending on the day; the 31- and 60-day-old closes are out
    assert by_name["Nifty Pharma"]["trend"] == []  # only the five indices on the card are drawn


def test_week52_counts_the_stocks_whose_day_is_the_highest_or_lowest_of_the_year():
    prices = (_bars("UP", {400: (50, 40), 200: (60, 30), 0: (70, 45)})  # a year of history; today's high 70 tops it
              + _bars("DOWN", {400: (50, 40), 200: (60, 30), 0: (55, 20)})  # today's low 20 is under every low
              + _bars("MID", {400: (50, 40), 200: (90, 10), 0: (70, 45)})  # neither
              + _bars("YOUNG", {5: (10, 9), 0: (11, 10)})  # under a year of history: its day is not a 52-week anything
              + _bars("NOTEQ", {400: (50, 40), 0: (99, 1)}, series="BE"))
    assert indices.week52_counts(prices, "2026-12-03") == {"highs": 1, "lows": 1}


def test_week52_is_absent_when_no_stock_has_a_year_of_history():
    assert indices.week52_counts(_bars("YOUNG", {5: (10, 9), 0: (11, 10)}), "2026-12-03") is None
    assert indices.week52_counts([], "2026-12-03") is None


def test_the_section_carries_week52_from_the_year_of_prices_it_is_given():
    levels = _levels("Nifty 50", {0: 110.0})
    section = indices.build_section(levels, [], _bars("UP", {400: (50, 40), 200: (60, 30), 0: (70, 45)}))
    assert section["week52"] == {"highs": 1, "lows": 0}
    assert indices.build_section(levels, [])["week52"] is None


def test_the_recorded_run_draws_a_month_of_nifty_and_counts_the_52_week_extremes(real_run):
    import json

    store, _ = real_run
    sec = json.loads(store.get("model", "payload_market.json"))["sections"]["indices"]["body"]
    nifty = next(i for i in sec["indices"] if i["name"] == "Nifty 50")
    assert 18 <= len(nifty["trend"]) <= 23 and nifty["trend"][-1] == nifty["close"] == 25648.5  # about 21 trading days, ending on the 3 Dec close
    assert sec["week52"] is not None and sec["week52"]["highs"] + sec["week52"]["lows"] <= 30  # the recordings hold 30 stocks
