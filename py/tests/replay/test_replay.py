"""The Replay (GLOSSARY): a forecast configuration and a date range in, the measure out. Seam: `replay(inputs, config, ...)` over built tables,
a few stocks on a calendar of small round numbers; no network, no real data, never the made-up seed."""
from datetime import date, timedelta

import numpy as np
import pytest

from stockpilot.replay import EMBARGO, PURGE, Config, Inputs, Stock, Tape, fixed, replay, windows

START = date(2020, 1, 1)
DAYS = 400


def calendar(n=DAYS):
    out, d = [], START
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


CAL = calendar()


def bars(isin, closes, first=0, series="EQ", turnover=5e7, locked=()):
    """One stock's rows from `closes` (a close a day from calendar day `first`); a day in `locked` closes up 2% with high = low = close."""
    rows, prev = [], None
    for i, c in enumerate(closes):
        if i in locked:
            c = prev * 1.02
        high, low = (c, c) if i in locked else (c * 1.01, c * 0.99)
        rows.append({"isin": isin, "date": CAL[first + i], "series": series, "open": c, "high": high, "low": low, "close": c, "prev_close": prev or c, "volume": 100, "turnover": turnover})
        prev = c
    return rows


def flat(isin, n=DAYS, price=100.0, **kw):
    return bars(isin, [price] * n, **kw)


def grow(isin, daily, n=DAYS, price=100.0, **kw):
    return bars(isin, [price * (1 + daily) ** i for i in range(n)], **kw)


def stock(isin, rows, sector="", actions=()):
    return Stock(isin, rows, list(actions), sector)


def inputs(stocks, tri_daily=0.0, **kw):
    tri = {d.isoformat(): 1000.0 * (1 + tri_daily) ** i for i, d in enumerate(CAL)}
    return Inputs.of(stocks, tri, **kw)


def by_name(view):  # a score that is the stock's ISIN number: the higher the number the better
    return np.array([float(i[-2:]) for i in view.isins])


def run(stocks, tri_daily=0.0, top=2, score=by_name, **kw):
    return replay(inputs(stocks, tri_daily), fixed("test", score), first_year=2021, top=top, floor=1e7, **kw)


def test_the_top_of_known_winners_gives_the_expected_excess_and_hit_share():
    winners = [stock(f"W{i:02d}", grow(f"W{i:02d}", 0.002)) for i in (10, 11)]
    losers = [stock(f"L{i:02d}", grow(f"L{i:02d}", -0.002)) for i in (1, 2, 3)]
    # the scorer ranks by ISIN number, so the two winners (10, 11) are the top two
    m = run(winners + losers, tri_daily=0.0005)
    y = m.years[2021]
    expected = 1.002**63 - 1.0005**63
    assert y.excess63 == pytest.approx(expected, rel=1e-6)
    assert y.hit63 == 1.0


def test_top_losers_give_negative_excess_and_no_hits():
    stocks = [stock(f"W{i:02d}", grow(f"W{i:02d}", 0.002)) for i in (1, 2)] + [stock(f"L{i:02d}", grow(f"L{i:02d}", -0.002)) for i in (10, 11, 12)]
    y = run(stocks, tri_daily=0.0005).years[2021]
    assert y.excess63 < 0 and y.hit63 == 0.0


def test_a_stock_that_delists_inside_the_window_is_booked_to_its_last_price():
    n_live = 300
    dying = stock("D99", bars("D99", [100.0] * 250 + [60.0] * (n_live - 250)))  # falls 40% at day 250, then no more bars
    tape = Tape.build(inputs([dying, stock("S01", flat("S01"))]))
    col = tape.isins.index("D99")
    entry = 240
    assert tape.stock_return(col, entry, 63) == pytest.approx(0.6 - 1)  # exit day 303 is past its last bar (day 299): last price
    assert tape.stock_return(col, entry, 63) == pytest.approx(tape.stock_return(col, entry, 100))  # and it stays there


def test_a_delisted_name_stays_in_the_days_universe_until_its_last_day():
    dying = stock("D99", flat("D99", n=250))
    tape = Tape.build(inputs([dying, stock("S01", flat("S01"))]))
    col = tape.isins.index("D99")
    assert tape.traded[249, col] and not tape.traded[250, col]


def test_a_dividend_makes_total_return_exceed_price_return():
    div = {"isin": "A01", "kind": "dividend", "ex_date": CAL[100], "amount": 5.0, "share_factor": None}
    tape = Tape.build(inputs([stock("A01", flat("A01"), actions=[div]), stock("B01", flat("B01"))]))
    a, b = tape.isins.index("A01"), tape.isins.index("B01")
    assert tape.price_return(a, 90, 63) == pytest.approx(0.0)
    assert tape.stock_return(a, 90, 63) == pytest.approx(0.05)
    assert tape.stock_return(b, 90, 63) == pytest.approx(0.0)


def test_the_index_side_is_the_total_return_index():
    tape = Tape.build(inputs([stock("A01", flat("A01"))], tri_daily=0.001))
    assert tape.index_return(10, 73) == pytest.approx(1.001**63 - 1)


def test_no_fill_on_a_locked_day_the_fill_moves_to_the_next_unlocked_day():
    s = stock("A01", bars("A01", [100.0] * DAYS, locked={51, 52}))
    tape = Tape.build(inputs([s, stock("B01", flat("B01"))]))
    col = tape.isins.index("A01")
    assert tape.locked[51, col] and tape.locked[52, col] and not tape.locked[53, col]
    assert tape.fill_day(np.array([col]), 50)[0] == 53
    assert tape.fill_day(np.array([col]), 40)[0] == 41


def test_a_stock_locked_for_longer_than_the_wait_is_never_filled():
    s = stock("A01", bars("A01", [100.0] * DAYS, locked=set(range(51, 60))))
    tape = Tape.build(inputs([s, stock("B01", flat("B01"))]))
    assert tape.fill_day(np.array([tape.isins.index("A01")]), 50)[0] == -1


def test_a_stock_under_the_liquidity_floor_is_not_in_the_universe():
    stocks = [stock("W11", grow("W11", 0.002, turnover=1e3)), stock("S01", flat("S01")), stock("S02", flat("S02")), stock("S03", flat("S03"))]
    seen = []
    replay(inputs(stocks), fixed("t", lambda v: seen.append(list(np.array(v.isins)[v.live])) or by_name(v)), first_year=2021, top=2, floor=1e7)
    assert seen and all("W11" not in s for s in seen)


def test_windows_expand_with_a_purge_and_an_embargo():
    dates = [d.isoformat() for d in calendar(1200)]
    ws = windows(dates, first_year=2022)
    w = ws[0]
    assert dates[w.test_start].startswith("2022-01") and dates[w.test_end].startswith("2022-12")
    assert w.train_end == w.test_start - PURGE - EMBARGO
    assert ws[1].train_end > w.train_end  # expanding
    assert all(a.test_end < b.test_start for a, b in zip(ws, ws[1:]))


def test_a_fit_sees_only_the_days_before_the_purge():
    seen = []

    def fit(view, train_end):
        seen.append((view.t, train_end, view.close.shape[0]))
        return by_name

    stocks = [stock(f"S{i:02d}", flat(f"S{i:02d}")) for i in range(1, 5)]
    replay(inputs(stocks), Config("t", fit), first_year=2021, top=2, floor=1e7)
    assert seen and all(t == end == rows - 1 for t, end, rows in seen)


def test_a_value_filed_after_the_date_is_invisible_to_a_read_as_of_that_date():
    filings = {"fundamentals": [
        {"isin": "S01", "field": "pe", "number": 10.0, "known_from": date(2021, 1, 4)},
        {"isin": "S01", "field": "pe", "number": 99.0, "known_from": date(2021, 3, 15)},
    ]}
    stocks = [stock("S01", flat("S01")), stock("S02", flat("S02"))]
    reads = {}

    def score(view):
        reads[view.date] = {r["number"] for r in view.known("fundamentals", ("isin", "field"))}
        return by_name(view)

    replay(Inputs.of(stocks, {d.isoformat(): 1000.0 for d in CAL}, filings=filings), fixed("t", score), first_year=2021, top=1, floor=1e7)
    before = [v for d, v in reads.items() if d < "2021-03-15"]
    after = [v for d, v in reads.items() if d >= "2021-03-15"]
    assert before and after
    assert all(v <= {10.0} for v in before)
    assert all(v == {99.0} for v in after)


def test_turnover_is_the_share_of_the_top_that_changed_since_the_last_day():
    stocks = [stock(f"S{i:02d}", flat(f"S{i:02d}")) for i in range(1, 6)]
    flip = iter(range(10_000))

    def score(view):  # the best two swap places every day
        return by_name(view) * (1 if next(flip) % 2 == 0 else -1)

    y = replay(inputs(stocks), fixed("t", score), first_year=2021, top=2, floor=1e7).years[2021]
    assert y.turnover == pytest.approx(1.0)


def test_rank_ic_and_reliability_bins_follow_the_scores():
    stocks = [stock(f"S{i:02d}", grow(f"S{i:02d}", 0.0003 * i)) for i in range(1, 21)]
    y = run(stocks, top=5).years[2021]
    assert y.ic63 == pytest.approx(1.0)
    assert len(y.bins) == 10 and sum(b.n for b in y.bins) > 0
    assert y.bins[-1].hit_share >= y.bins[0].hit_share


def test_the_unclassified_share_is_reported_by_year():
    stocks = [stock("S01", flat("S01"), sector="IT"), stock("S02", flat("S02")), stock("S03", flat("S03")), stock("S04", flat("S04"), sector="IT")]
    y = run(stocks, top=1).years[2021]
    assert y.unclassified == pytest.approx(0.5)


def test_every_year_in_the_range_is_reported_and_the_last_incomplete_window_is_left_out():
    stocks = [stock(f"S{i:02d}", flat(f"S{i:02d}")) for i in range(1, 5)]
    m = run(stocks)
    assert set(m.years) == {2021}
    assert m.years[2021].days > 0


def test_results_rows_are_known_from_the_day_they_were_filed_not_the_day_the_engine_read_them():
    from stockpilot.replay.inputs import results_filings

    rows = [{"isin": "S00", "filed_on": date(2023, 5, 2), "known_from": date(2026, 12, 10)}, {"isin": "S01", "filed_on": None, "known_from": date(2026, 12, 10)}]
    got = results_filings(rows)
    assert [(r["isin"], r["known_from"]) for r in got] == [("S00", date(2023, 5, 2))]  # a row with no filed-on day cannot be placed in time: left out
