"""fundamentals on the Job platform (#535): the company figures worked out from the filings, prices, actions and shareholding the engine already
holds, with no outside call. Seam: the platform's `run` over the real recordings (the same store the results and prices Jobs filled), then the
table and the sections it feeds. Expected figures are read off the recorded exchange XBRL files and bhavcopies."""
import shutil

import pytest
from helpers import REAL_ENV

from stockpilot.jobs import fundamentals
from stockpilot.platform import Job, run
from stockpilot.platform.publish import ModelReader, read_table
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.report import render

DAY = "2026-12-03"


@pytest.fixture(scope="module")
def after_run(real_run, tmp_path_factory):
    """The fundamentals Job run on a copy of the store the recorded run left (so no other test sees its table): (store, report)."""
    src, _ = real_run
    root = tmp_path_factory.mktemp("fundamentals")
    shutil.copytree(src.root, root, dirs_exist_ok=True)
    store = DirReleases(root)
    [rep] = run([Job.from_module("fundamentals", fundamentals)], releases=store, env=REAL_ENV, start=DAY, end=DAY, sleep=lambda s: None)
    return store, rep


def figures(store, symbol):
    return {r["field"]: r for r in read_table(store, "fundamentals") if r["symbol"] == symbol}


def close_of(store, symbol):
    rows = read_table(store, "prices_raw")
    return next(r["close"] for r in sorted(rows, key=lambda r: r["date"], reverse=True) if r["symbol"] == symbol and r["series"] == "EQ")


def test_the_run_makes_no_outside_call_and_succeeds(after_run):
    _, rep = after_run
    assert rep.ok, rep.error
    assert rep.coverage == 1.0 and not rep.gaps


def test_a_large_company_has_market_value_pe_eps_pb_and_margins(after_run):
    store, _ = after_run
    f = figures(store, "RELIANCE")
    close = close_of(store, "RELIANCE")
    assert f["market_cap"]["number"] == pytest.approx(close * 13533e7 / 10, rel=1e-6)  # paid-up Rs 13,533 crore of Rs 10 shares: 1,353.3 crore shares
    assert f["pb"]["number"] == pytest.approx(close / (944404e7 / 1353.3e7), abs=0.01)  # owners' equity Rs 9,44,404 crore, Sep 2026 balance sheet
    eps = f["eps"]["number"]
    assert eps == pytest.approx(13.78 + 12.54 + 15.48 + 18.88, abs=0.005)  # the four quarters Dec 2025 to Sep 2026, read off the recorded filings
    assert f["pe"]["number"] == pytest.approx(close / eps, abs=0.01)
    assert 5 < f["profit_margin"]["number"] < 15
    assert 0 < f["operating_margin"]["number"] < 40
    assert f["debt_to_equity"]["number"] == pytest.approx(384952 / 944404 * 100, abs=0.1)
    assert all(r["source"] == "filings" and r["stale"] == 0 for r in f.values())


def test_a_stock_whose_isin_changed_in_a_split_still_has_four_quarters_in_a_row(after_run):
    store, _ = after_run
    f = figures(store, "KOTAKBANK")  # its quarters to Sep 2025 were filed under the old ISIN
    assert f["eps"]["number"] == pytest.approx(4.95 + 5.45 + 5.51 + 5.68, abs=0.005)
    assert f["pe"]["number"] == pytest.approx(close_of(store, "KOTAKBANK") / f["eps"]["number"], abs=0.01)
    assert "pb" not in f and "operating_margin" not in f  # a bank's quarterly file has no balance sheet and no total expenses


def test_the_52_week_range_comes_from_the_recorded_prices(after_run):
    store, _ = after_run
    f = figures(store, "TCS")
    assert 0 < f["week52_low"]["number"] < close_of(store, "TCS") * 1.001 and f["week52_high"]["number"] >= close_of(store, "TCS") * 0.999


def test_the_industry_is_the_sector_and_the_promoter_share_is_left_out_without_a_filing(after_run):
    store, _ = after_run
    f = figures(store, "INFY")
    assert f["sector"]["text"] and f["sector"]["number"] is None
    assert "insider_pct" not in f  # the shareholding Job has not run in this store


def test_every_recorded_stock_with_a_filing_has_a_value_and_a_pe(after_run):
    store, _ = after_run
    with_results = {r["symbol"] for r in read_table(store, "results")}
    have = {s: figures(store, s) for s in with_results}
    for s, f in have.items():
        assert "market_cap" in f and "eps" in f, s
    assert sum("pe" in f for f in have.values()) >= len(with_results) - 3  # a few lost money or split inside the year


def test_the_numbers_and_facts_sections_carry_the_value_and_the_range(after_run):
    store, _ = after_run
    numbers, facts, _ = fundamentals.SECTIONS
    cap = numbers.build(ModelReader(store))["RELIANCE"]
    assert cap["market_cap_cr"] == pytest.approx(close_of(store, "RELIANCE") * 1353.3, rel=1e-3)  # crore shares x price, in crore
    assert cap["week52"]["high"] >= cap["week52"]["low"] > 0 and not cap["stale"]
    assert facts.build(ModelReader(store))["RELIANCE"]["sector"]


def test_the_numbers_section_carries_the_ratios_the_grid_shows(after_run):
    store, _ = after_run
    numbers, _, _ = fundamentals.SECTIONS
    f = figures(store, "RELIANCE")
    n = numbers.build(ModelReader(store))["RELIANCE"]
    assert n["pb"] == pytest.approx(f["pb"]["number"])
    assert n["profit_margin_pct"] == pytest.approx(f["profit_margin"]["number"])
    assert n["operating_margin_pct"] == pytest.approx(f["operating_margin"]["number"])
    assert n["debt_to_equity"] == pytest.approx(f["debt_to_equity"]["number"] / 100, abs=0.005)  # a ratio: under 1 is comfortable
    assert n["book_value"] == pytest.approx(944404e7 / 1353.3e7, abs=0.01)  # the same filing the P/B test reads
    assert n["dividend_yield_pct"] == (f["dividend_yield"]["number"] if "dividend_yield" in f else None)
    assert n["filings_as_of"] <= n["as_of"]  # the filing figures stand for the day of the filing, the price ones for the price day


def test_the_run_summary_prints_the_share_of_listed_stocks_with_each_figure(after_run):
    _, rep = after_run
    text = render([rep])
    assert "share_with_figure:" in text
    for name in ("market_cap", "pe", "eps", "pb", "profit_margin", "week52_low", "sector"):
        assert f"{name} " in text
    assert "market_cap 100%" not in text or rep.notes["stocks"]  # shares are percentages of the listed stocks
    assert rep.notes["stocks"].endswith("listed")


def test_a_stock_that_lost_the_ability_to_have_a_figure_loses_the_row_instead_of_keeping_a_stale_one(after_run, tmp_path):
    store, _ = after_run
    again = DirReleases(tmp_path / "again")
    shutil.copytree(store.root, again.root, dirs_exist_ok=True)
    from stockpilot.platform.publish import publish_table

    stale = {"isin": "ZZ0000000000", "symbol": "GONE", "field": "pe", "number": 9.0, "text": None, "source": "filings", "as_of": __import__("datetime").date(2026, 1, 1), "stale": 0}
    publish_table(again, fundamentals.OUTPUT, [stale], known_from=DAY)
    run([Job.from_module("fundamentals", fundamentals)], releases=again, env=REAL_ENV, start=DAY, end=DAY, sleep=lambda s: None)
    assert "GONE" not in {r["symbol"] for r in read_table(again, "fundamentals")}


def test_an_etf_has_no_company_figures_but_its_range_and_says_what_it_is(after_run, tmp_path):
    """The recordings hold no ETF, so one recorded stock is listed as an ETF on a copy of the store: its prices and filings are real."""
    from stockpilot.jobs import master
    from stockpilot.platform.publish import publish_table

    store, _ = after_run
    fund = DirReleases(tmp_path / "fund")
    shutil.copytree(store.root, fund.root, dirs_exist_ok=True)
    row = next(r for r in read_table(fund, "master") if r["nse_symbol"] == "INFY")
    publish_table(fund, master.OUTPUT, [{**row, "kind": "etf"}], known_from="2026-12-04")
    [rep] = run([Job.from_module("fundamentals", fundamentals)], releases=fund, env=REAL_ENV, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok, rep.error
    f = figures(fund, "INFY")
    assert f["kind"]["text"] == "etf"
    assert "week52_high" in f and f["week52_low"]["number"] > 0
    assert {"market_cap", "pe", "eps", "pb", "profit_margin", "sector"}.isdisjoint(f)  # it has filings in the store, and they are not used
    facts = fundamentals.SECTIONS[1].build(ModelReader(fund))["INFY"]
    assert facts["kind"] == "etf" and facts["sector"] is None and facts["insiders_pct"] is None
    assert "INFY" in fundamentals.SECTIONS[0].build(ModelReader(fund))  # its range still shows
    assert rep.notes["stocks"] == f"{len([1 for r in read_table(store, 'master') if r['kind'] == 'stock' and r['nse_symbol'] and r['delisted_on'] is None]) - 1} listed"


def test_a_company_says_it_is_one(after_run):
    store, _ = after_run
    assert figures(store, "TCS")["kind"]["text"] == "stock"
    assert fundamentals.SECTIONS[1].build(ModelReader(store))["TCS"]["kind"] == "stock"


def test_the_summary_shares_count_stocks_only_not_etfs(after_run):
    store, rep = after_run
    listed = sum(1 for r in read_table(store, "master") if r["kind"] == "stock" and r["nse_symbol"] and r["delisted_on"] is None)
    assert rep.notes["stocks"] == f"{listed} listed"


def test_a_figure_the_filings_could_not_give_is_taken_from_yahoos_quote_and_one_they_gave_is_kept():
    from datetime import date

    quote = {"day": date(2026, 12, 3), "market_cap": 4.2e9, "pe": 18.0, "eps": -0.5, "pb": 2.2}
    got = {"week52_high": (9.0, None, date(2026, 12, 3))}
    assert fundamentals.fill_from_yahoo(got, quote) == {"market_cap", "pe", "eps", "pb"}
    assert got["pe"] == (18.0, None, date(2026, 12, 3)) and got["eps"][0] == -0.5 and got["week52_high"][0] == 9.0
    filed = {"pe": (30.0, None, date(2026, 11, 1))}
    assert fundamentals.fill_from_yahoo(filed, quote) == {"market_cap", "eps", "pb"} and filed["pe"][0] == 30.0
    assert fundamentals.fill_from_yahoo({}, None) == set() and fundamentals.fill_from_yahoo({}, {"day": date(2026, 12, 3), "pe": None}) == set()


def test_the_numbers_section_carries_pe_and_eps_whoever_gave_them():
    from datetime import date

    day = date(2026, 12, 3)
    fields = {n: {"number": v, "text": None, "as_of": day, "stale": 0} for n, v in (("market_cap", 4.2e9), ("pe", 18.0), ("eps", -0.5), ("pb", 2.2))}
    body = fundamentals.numbers_of(fields, "ANAWIL")
    assert body["market_cap_cr"] == 420.0 and body["pe"] == 18.0 and body["eps"] == -0.5 and body["pb"] == 2.2


def test_a_stock_with_filings_keeps_its_own_figures_whatever_the_quotes_table_says(after_run, tmp_path):
    from datetime import date

    from stockpilot.jobs import quotes
    from stockpilot.platform.publish import publish_table

    store, _ = after_run
    tcs = next(r for r in read_table(store, "master") if r["nse_symbol"] == "TCS")
    copy = DirReleases(tmp_path / "yq")
    shutil.copytree(store.root, copy.root, dirs_exist_ok=True)
    row = {"symbol": "TCS", "isin": tcs["isin"], "close": 100.0, "prev_close": 99.0, "day": date(2026, 12, 3), "at": "2026-12-03T15:00:00+05:30",
           "market_cap": 1.0, "pe": 1.0, "eps": 1.0, "pb": 1.0}
    publish_table(copy, quotes.OUTPUT, [row], known_from=DAY)
    [rep] = run([Job.from_module("fundamentals", fundamentals)], releases=copy, env=REAL_ENV, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok, rep.error
    t = figures(copy, "TCS")
    assert {t[n]["source"] for n in ("market_cap", "pe", "eps", "pb") if n in t} == {"filings"}
    assert t["pe"]["number"] != 1.0 and t["market_cap"]["number"] != 1.0
