"""The company figures worked out from what the engine already holds (#535): the filed quarters (`results`), the closes and highs and lows
(`prices_raw`), the splits and dividends (`corporate_actions`), the promoter holding (`shareholding`) and the master list's industry. The seam is
`figures.compute`: the rows of one stock in, a figure -> (number, text, as-of day) map out. Expected numbers are worked by hand from the inputs."""
from datetime import date, timedelta

import pytest

from stockpilot.jobs.fundamentals import figures

TODAY = date(2026, 12, 3)


def quarter(period, eps=5.0, revenue=1000.0, profit=100.0, basis="consolidated", filed=None, **extra):
    end = date.fromisoformat(period)
    return {"period_end": end, "basis": basis, "filed_on": filed or end + timedelta(days=30), "revenue_cr": revenue, "profit_cr": profit, "eps": eps,
            "paid_up_cr": None, "face_value": None, "equity_cr": None, "borrowings_cr": None, "expenses_cr": None, "finance_costs_cr": None, **extra}


PERIODS = ("2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30")


def company(**newest):
    """Four quarters in a row; the newest carries the share capital (1,000 crore of Rs 10: 100 crore shares), a balance sheet and costs."""
    rows = [quarter(p) for p in PERIODS[:-1]]
    rows.append(quarter(PERIODS[-1], paid_up_cr=1000.0, face_value=10.0, equity_cr=5000.0, borrowings_cr=2000.0, expenses_cr=800.0, finance_costs_cr=50.0, **newest))
    return rows


def days(n=300, close=200.0, high=210.0, low=190.0):
    return [{"date": TODAY - timedelta(days=n - 1 - i), "close": close, "high": high, "low": low} for i in range(n)]


def go(quarters=None, day_rows=None, factors=None, splits=(), dividends=(), promoter=None, sector=None):
    day_rows = day_rows if day_rows is not None else days()
    return figures.compute(quarters if quarters is not None else company(), day_rows, factors or [1.0] * len(day_rows), list(splits), list(dividends), promoter, sector)


def number(out, name):
    return out[name][0]


def test_the_value_is_the_close_times_the_shares_the_paid_up_capital_and_face_value_give():
    out = go()
    assert number(out, "market_cap") == 200.0 * 100e7  # Rs 200 on 100 crore shares: Rs 20,000 crore, kept in rupees


def test_earnings_per_share_is_four_quarters_added_and_pe_is_the_close_over_it():
    out = go()
    assert number(out, "eps") == 20.0  # 4 x 5.0
    assert number(out, "pe") == 10.0  # 200 / 20


def test_book_value_per_share_is_equity_over_shares_and_pb_the_close_over_it():
    assert number(go(), "pb") == 4.0  # equity 5,000 crore / 100 crore shares = Rs 50 a share; 200 / 50


def test_book_value_per_share_stands_without_a_close_and_is_left_out_after_a_later_split():
    assert number(go(), "book_value") == 50.0  # 5,000 crore over 100 crore shares
    assert number(go(day_rows=[]), "book_value") == 50.0
    assert "book_value" not in go(splits=[date(2026, 11, 1)])  # the shares counted are not today's


def test_debt_to_equity_is_borrowings_over_equity_in_percent():
    assert number(go(), "debt_to_equity") == 40.0  # 2,000 / 5,000


def test_the_profit_margin_is_the_four_quarters_profit_over_their_revenue_in_percent():
    assert number(go(), "profit_margin") == 10.0  # 400 / 4,000


def test_the_operating_margin_is_revenue_less_expenses_before_finance_costs_over_revenue():
    rows = [quarter(p, expenses_cr=800.0, finance_costs_cr=50.0) for p in PERIODS]
    rows[-1] |= {"paid_up_cr": 1000.0, "face_value": 10.0}
    assert number(go(rows), "operating_margin") == pytest.approx(25.0)  # (4,000 - 3,200 + 200) / 4,000


def test_a_figure_a_filing_does_not_give_stays_out_rather_than_being_guessed():
    out = go([quarter(p) for p in PERIODS])  # no share capital, balance sheet or costs in any quarter
    assert {"market_cap", "pb", "debt_to_equity", "operating_margin"}.isdisjoint(out)
    assert number(out, "eps") == 20.0 and number(out, "pe") == 10.0 and number(out, "profit_margin") == 10.0


def test_a_company_that_lost_money_over_the_year_has_eps_and_no_pe():
    out = go([quarter(p, eps=-1.0, profit=-10.0) for p in PERIODS])
    assert number(out, "eps") == -4.0 and "pe" not in out
    assert number(out, "profit_margin") == pytest.approx(-1.0)


def test_fewer_than_four_quarters_in_a_row_give_no_trailing_figures_but_the_value_still_stands():
    rows = company()
    gap = [rows[0], rows[2], rows[3]]  # the March quarter is missing
    out = go(gap)
    assert {"eps", "pe", "profit_margin", "operating_margin"}.isdisjoint(out)
    assert number(out, "market_cap") == 200.0 * 100e7


def test_quarters_on_two_bases_are_never_mixed():
    rows = company()
    rows[0] = quarter(PERIODS[0], basis="standalone")
    assert "eps" not in go(rows)


def test_a_split_inside_the_four_quarters_withholds_eps_and_pe_but_the_value_and_book_value_stand():
    out = go(splits=[date(2026, 5, 1)])  # earnings per share is on two share counts; the newest filing and the close are on the new one
    assert {"eps", "pe"}.isdisjoint(out)
    assert number(out, "market_cap") == 200.0 * 100e7 and number(out, "pb") == 4.0
    assert number(out, "profit_margin") == 10.0 and number(out, "debt_to_equity") == 40.0 and "week52_low" in out


def test_a_split_after_the_newest_filing_withholds_every_per_share_figure():
    out = go(splits=[date(2026, 11, 20)])  # the close is on the new share count, the filings on the old
    assert {"eps", "pe", "pb", "market_cap"}.isdisjoint(out)
    assert number(out, "profit_margin") == 10.0 and number(out, "debt_to_equity") == 40.0 and "week52_low" in out


def test_a_split_before_the_oldest_quarter_changes_nothing():
    assert number(go(splits=[date(2025, 6, 1)]), "pe") == 10.0


def test_the_52_week_range_is_the_adjusted_high_and_low_of_the_last_year():
    day_rows = days(400)
    day_rows[-200]["high"], day_rows[-100]["low"] = 300.0, 150.0
    day_rows[0]["high"] = 999.0  # more than a year back
    out = go(day_rows=day_rows)
    assert (number(out, "week52_high"), number(out, "week52_low")) == (300.0, 150.0)


def test_the_52_week_range_follows_the_split_adjustment_factor():
    day_rows = days(300)
    out = go(day_rows=day_rows, factors=[0.5] * 300)  # every price in the window halved to today's share count
    assert (number(out, "week52_high"), number(out, "week52_low")) == (105.0, 95.0)


def test_the_range_needs_a_month_of_prices():
    assert "week52_low" not in go(day_rows=days(10))


def test_the_trailing_dividend_is_the_cash_per_share_of_the_last_year():
    out = go(dividends=[(date(2026, 8, 1), 3.0), (date(2026, 2, 1), 2.5), (date(2025, 6, 1), 9.0)])
    assert number(out, "dividend") == 5.5  # the June 2025 one is more than a year old


def test_the_dividend_yield_is_the_trailing_dividend_over_the_close_in_percent():
    out = go(dividends=[(date(2026, 8, 1), 3.0), (date(2026, 2, 1), 2.5)])
    assert number(out, "dividend_yield") == 2.75  # 5.5 / 200
    assert "dividend_yield" not in go()
    assert "dividend_yield" not in go(dividends=[(date(2026, 8, 1), 3.0)], splits=[date(2026, 3, 1)])  # a split in the year: the shares differ


def test_promoter_holding_is_the_insider_share_and_the_industry_is_the_sector():
    out = go(promoter=(50.3, date(2026, 10, 20)), sector="Oil Gas & Consumable Fuels")
    assert number(out, "insider_pct") == 50.3 and out["insider_pct"][2] == date(2026, 10, 20)
    assert out["sector"][1] == "Oil Gas & Consumable Fuels"


def test_each_figure_says_the_day_it_stands_for():
    out = go()
    assert out["market_cap"][2] == TODAY and out["pe"][2] == TODAY  # priced on the last close
    assert out["profit_margin"][2] == date(2026, 10, 30)  # the day the newest quarter was filed


def test_a_stock_with_nothing_to_work_from_has_no_figures():
    assert go(quarters=[], day_rows=[]) == {}
