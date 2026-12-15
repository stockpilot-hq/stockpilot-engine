"""The Forecast's comment tables (seam: the measures in, the Markdown out): numbers only, the Forecast against the rank on the years both have a score for."""
from stockpilot.forecast import ReliabilityBin
from stockpilot.forecast.__main__ import render_counted, render_reliability, same_years
from stockpilot.replay import Bin, Measure, YearMeasure


def year(y, ex63, ex21=0.0):
    return YearMeasure(y, 12, ex63, ex21, 0.5, 0.5, 0.0, 0.5, 0.5, [Bin(1, 0.5, 0.0)] * 10)


def test_the_years_the_forecast_has_no_family_for_are_left_out_of_the_comparison_and_named():
    rank = Measure("rank", {2010: year(2010, 0.10), 2011: year(2011, 0.02), 2012: year(2012, -0.02)})
    forecast = Measure("forecast", {2011: year(2011, 0.04), 2012: year(2012, 0.00)})
    text = same_years(rank, forecast)
    assert "Over the 2 years both have a score for" in text
    assert "mean excess at 63 days Forecast +2.0% against rank +0.0%" in text
    assert "Years with no score (no family counted): 2010." in text


def test_the_reliability_table_shows_what_was_told_what_happened_and_the_word_it_gives():
    table = [ReliabilityBin(1, 900, 0.31, 0.33), ReliabilityBin(10, 800, 0.60, 0.58), ReliabilityBin(5, 0, None, None)]
    text = render_reliability(table)
    assert "| 1 | 900 | 31% | 33% | Weak |" in text and "| 10 | 800 | 60% | 58% | Buy |" in text
    assert "| 5 | 0 | n/a | n/a | No view yet |" in text


def test_the_counted_families_are_listed_by_year():
    assert "| 2012 | none |" in render_counted({2012: ()}) and "| 2014 | near_high, momentum |" in render_counted({2014: ("near_high", "momentum")})


def test_the_challenger_is_shown_beside_the_average_by_year_with_the_switch_decision_and_what_was_held_out():
    from stockpilot.forecast.__main__ import side_by_side
    from stockpilot.forecast.challenger import decide

    avg = Measure("forecast", {y: year(y, 0.02) for y in (2019, 2020, 2021, 2022, 2023)})
    ch = Measure("lightgbm", {y: year(y, e) for y, e in ((2019, 0.09), (2020, 0.09), (2021, 0.05), (2022, 0.03), (2023, -0.01))})
    text = side_by_side(avg, ch, decide(avg, ch, holdout_from=2021), holdout_from=2021)
    assert "| 2019 | +2.0% | +9.0% |" in text and "| 2023 | +2.0% | -1.0% |" in text
    assert "Held out for the decision: 2021 to 2023" in text and "mean excess at 63 days LightGBM +2.3% against the average +2.0%" in text
    assert "ahead in 2 of 3, positive in 2. Switches the live Forecast." in text

    one_year = Measure("lightgbm", {2021: year(2021, 0.20), 2022: year(2022, 0.01), 2023: year(2023, 0.01)})  # a higher mean on one big year is no win
    assert "ahead in 1 of 3, positive in 3. Stays a shadow." in side_by_side(avg, one_year, decide(avg, one_year, holdout_from=2021), holdout_from=2021)
    wins = Measure("lightgbm", {y: year(y, 0.05) for y in (2021, 2022, 2023)})
    assert "too few years" in side_by_side(avg, wins, decide(avg, wins, holdout_from=2023), holdout_from=2023)
