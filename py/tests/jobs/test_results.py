"""results (#382, #388): each stock's quarterly results from NSE's filing indexes (the list per stock, then the XBRL file of each of its
quarters) and the price-to-earnings figure on its payload's `results` section. Seams: the platform's `run` on the recorded filings and
prices, and the section builder. Replayed from the real recordings, no network. Expected figures are read off the recorded XBRL
files (in rupees, here in crore). The first half is the recent window (the integrated filing, 30 stocks); the second is the
backfill (the old index back to 2018 and the integrated filing, the five long-history stocks)."""
import io

import pyarrow.parquet as pq
import pytest
from helpers import REAL_SYMBOLS, RESULTS_SYMBOLS
from stockpilot.jobs import master, prices_nse, results
from stockpilot.jobs.results import section, xbrl
from stockpilot.platform import Job, run
from stockpilot.platform.job import Window
from stockpilot.platform.publish import ModelReader, read_table
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.report import render

DAY = "2026-12-03"


def quarters(store, symbol):
    return sorted((r for r in read_table(store, "results") if r["symbol"] == symbol), key=lambda r: r["period_end"])


def built(store):
    [sec] = results.SECTIONS
    return sec.build(ModelReader(store))


def close_of(store, symbol):
    rows = read_table(store, "prices_raw")
    return next(r["close"] for r in sorted(rows, key=lambda r: r["date"], reverse=True) if r["symbol"] == symbol and r["series"] == "EQ")


def test_a_recorded_stock_has_the_quarters_it_filed_with_the_figures_of_its_file(real_run):
    store, reports = real_run
    assert reports["results"].ok, reports["results"].error
    tcs = [q for q in quarters(store, "TCS") if str(q["period_end"]) >= "2025-03-31"]  # the quarters of the recent window; the backfill reads older ones
    assert [str(q["period_end"]) for q in tcs] == ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]
    last = tcs[-1]
    assert (last["revenue_cr"], last["profit_cr"], last["eps"]) == (73188.0, 13934.0, 38.37)
    assert last["basis"] == "consolidated" and str(last["filed_on"]) == "2026-10-08"


def test_a_bank_files_total_income_and_its_own_profit_and_eps_tags(real_run):
    store, _ = real_run
    last = quarters(store, "HDFCBANK")[-1]
    assert (last["revenue_cr"], last["profit_cr"], last["eps"]) == (129358.69, 20700.03, 13.43)


def test_consolidated_beats_standalone_and_the_latest_revision_beats_the_original(real_run):
    store, _ = real_run
    coforge = {str(q["period_end"]): q for q in quarters(store, "COFORGE")}
    assert coforge["2026-09-30"]["xbrl"].endswith("INTEGRATED_FILING_INDAS_1751793_03112026040619_WEB.xml")  # the revision of 3 Nov, not the original of 23 Oct
    assert coforge["2026-09-30"]["version"] == "Revision"
    dixon = {str(q["period_end"]): q for q in quarters(store, "DIXON")}
    assert dixon["2025-06-30"]["basis"] == "consolidated"  # a standalone revision filed later does not win


def test_a_quarter_whose_file_is_gone_is_a_gap_not_a_made_up_figure(real_run):
    store, reports = real_run
    assert "2025-03-31" not in {str(q["period_end"]) for q in quarters(store, "LT")}
    assert any("INTEGRATED_FILING_INDAS_1477033_03072025073621_WEB.xml" in g.what for g in reports["results"].gaps)
    assert reports["results"].coverage > 0.99


def test_every_recorded_stock_has_a_quarter_with_revenue_profit_and_eps(real_run):
    store, _ = real_run
    rows = read_table(store, "results")
    for symbol in {r["symbol"] for r in rows}:
        latest = quarters(store, symbol)[-1]
        assert str(latest["period_end"]) == "2026-09-30", symbol
        assert None not in (latest["revenue_cr"], latest["profit_cr"], latest["eps"]), symbol


def test_the_section_lists_the_quarters_newest_first_with_the_rise_on_a_year_earlier(real_run):
    store, _ = real_run
    body = built(store)["TCS"]
    assert body["as_of"] == DAY and body["symbol"] == "TCS"
    assert [q["period_end"] for q in body["quarters"]][:7] == ["2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31", "2025-09-30", "2025-06-30", "2025-03-31"]
    first = body["quarters"][0]
    assert (first["revenue_cr"], first["profit_cr"], first["eps"]) == (73188.0, 13934.0, 38.37)
    assert first["revenue_yoy"] == pytest.approx(11.2, abs=0.05)  # 73188 against 65799 in the quarter a year earlier
    assert first["profit_yoy"] == pytest.approx(14.9, abs=0.05)  # 13934 against 12131


def test_the_valuation_is_the_close_over_the_last_four_quarters_of_earnings_per_share(real_run):
    store, _ = real_run
    body = built(store)["TCS"]
    v = body["valuation"]
    assert v["eps_ttm"] == pytest.approx(142.64)  # 29.45 + 37.92 + 36.9 + 38.37
    assert v["price"] == close_of(store, "TCS") and v["price_on"] == DAY
    assert v["pe"] == pytest.approx(v["price"] / 142.64, abs=0.05)
    assert v["through"] == "2026-09-30"


def test_the_section_says_it_in_plain_english_and_in_bengali(real_run):
    store, _ = real_run
    sentences = {s["key"]: s for s in built(store)["TCS"]["sentences"]}
    assert set(sentences) == {"revenue", "profit", "pe"}
    assert "up 11%" in sentences["revenue"]["en"] and "Sep 2026" in sentences["revenue"]["en"]
    assert "times" in sentences["pe"]["en"]
    assert all(s["en"] and s["bn"] and s["en"] != s["bn"] for s in sentences.values())


def test_a_quarter_a_year_back_that_was_never_recorded_leaves_that_rise_out(real_run):
    store, _ = real_run
    lt = {q["period_end"]: q for q in built(store)["LT"]["quarters"]}
    assert lt["2026-03-31"]["revenue_yoy"] is None and lt["2026-06-30"]["revenue_yoy"] is not None


def test_only_stocks_with_a_filing_and_a_price_get_a_section(real_run):
    store, _ = real_run
    filed = {r["symbol"] for r in read_table(store, "results")}
    assert set(built(store)) == filed and len(filed) == 30
    assert section.build([], close=100.0, price_on=DAY, as_of=DAY, symbol="NOFILING") is None


def row(period, eps, revenue=100.0, profit=10.0, basis="consolidated"):
    return {"symbol": "ACME", "period_end": period, "basis": basis, "filed_on": period, "version": "Original", "revenue_cr": revenue,
            "profit_cr": profit, "eps": eps, "xbrl": "x"}


def test_a_loss_over_the_year_has_no_price_to_earnings_and_says_so():
    rows = [row(p, e) for p, e in (("2025-12-31", -1.0), ("2026-03-31", 0.5), ("2026-06-30", -2.0), ("2026-09-30", 0.25))]
    body = section.build(rows, close=100.0, price_on=DAY, as_of=DAY, symbol="ACME")
    assert body["valuation"] is None
    assert [s["key"] for s in body["sentences"]][-1] == "loss"


def test_fewer_than_four_quarters_in_a_row_have_no_price_to_earnings():
    gap = [row(p, 5.0) for p in ("2025-12-31", "2026-06-30", "2026-09-30")]  # the March quarter is missing
    assert section.build(gap, close=100.0, price_on=DAY, as_of=DAY, symbol="ACME")["valuation"] is None
    assert section.build(gap[1:], close=100.0, price_on=DAY, as_of=DAY, symbol="ACME")["valuation"] is None


def test_the_valuation_never_mixes_consolidated_and_standalone_quarters():
    rows = [row("2025-12-31", 5.0, basis="standalone"), row("2026-03-31", 5.0), row("2026-06-30", 5.0), row("2026-09-30", 5.0)]
    assert section.build(rows, close=100.0, price_on=DAY, as_of=DAY, symbol="ACME")["valuation"] is None


def test_big_money_is_grouped_the_indian_way():
    body = section.build([row("2026-09-30", 5.0, revenue=332861.0, profit=12.0)], close=100.0, price_on=DAY, as_of=DAY, symbol="ACME")
    says = {s["key"]: s["en"] for s in body["sentences"]}
    assert "₹3,32,861 crore" in says["revenue"] and "₹12 crore" in says["profit"]


# ---- the backfill (#388) ----

SYMBOLS = RESULTS_SYMBOLS
START, END = "2024-12-03", "2026-12-03"


@pytest.fixture(scope="module")
def run_results(real_run, real_run_asked):
    """The recorded run's results after its backfill: (store, the backfill's report, rows by stock and quarter end, rows)."""
    store, reports = real_run
    rows = pq.read_table(io.BytesIO(store.get("model", "results.parquet"))).to_pylist()
    rep = reports["results_backfill"]
    return store, rep, {(r["symbol"], r["period_end"].isoformat()): r for r in rows}, rows


def test_every_quarter_the_indexes_name_becomes_one_row_per_stock_and_period(run_results):
    _, rep, by, rows = run_results
    assert rep.ok, rep.error
    assert len(rows) == len(by) and rep.rows_written > 0  # one row per stock and period
    for symbol in SYMBOLS:
        periods = sorted(p for s, p in by if s == symbol)
        assert periods[0] <= "2020-12-31" and periods[-1] == "2026-09-30", symbol  # the old index reaches back six years, the integrated filing to the newest quarter
    assert rep.coverage == 1.0


def test_an_old_index_bank_filing_reads_income_profit_and_eps_in_crore(run_results):
    _, _, by, _ = run_results
    q = by[("HDFCBANK", "2021-06-30")]
    assert (q["revenue_cr"], q["profit_cr"], q["pbt_cr"], q["eps"]) == (38933.63, 7940.28, 10641.91, 14.4)  # read off the recorded filing
    assert q["basis"] == "consolidated" and q["filed_on"].isoformat() == "2021-07-19"  # the index's broadcast day of that filing


def test_a_quarter_filed_with_the_annual_figures_reads_the_quarter_not_the_year(run_results):
    _, _, by, _ = run_results
    q = by[("TCS", "2024-03-31")]
    assert (q["revenue_cr"], q["profit_cr"], q["pbt_cr"], q["eps"]) == (61237.0, 12502.0, 16849.0, 34.37)


def test_an_integrated_filing_reads_the_same_way(run_results):
    _, _, by, _ = run_results
    [(_, q)] = [(k, v) for k, v in by.items() if k[0] == "TCS" and k[1] == "2026-09-30"]
    assert q["revenue_cr"] > 0 and q["profit_cr"] > 0 and q["basis"] in ("consolidated", "standalone")


def test_the_report_names_the_earliest_quarter_each_source_gave(run_results):
    _, rep, _, _ = run_results
    assert set(rep.earliest) == {"x1", "if", "if_pages", "xbrl"} and rep.earliest["xbrl"] <= "2020-12-31"
    assert "earliest day:" in render([rep])


def test_the_xbrl_files_land_in_one_release_a_year_as_bundles(run_results):
    store, _, _, _ = run_results
    tags = sorted(p.name for p in store.root.iterdir() if p.name.startswith("raw-xbrl-"))
    assert tags and all(len(t.split("-")) == 3 for t in tags)  # raw-xbrl-<year>
    assert all(len(store.assets(t)) % 2 == 0 for t in tags)  # each run's files are one bundle and its index (the backfill reads quarters the recent run's window began after)


def test_a_filing_with_no_quarter_context_is_skipped_not_a_failure():
    assert xbrl.read_quarter(b"<xbrl></xbrl>", "2025-06-30") is None
    assert xbrl.read_quarter(b"not xml", "2025-06-30") is None


def test_the_old_index_is_asked_by_date_range_for_the_whole_market_not_once_a_stock():
    urls = [i.url for i in results.SOURCES[0].items(Window(START, END), ["M&M", "TCS"])]
    assert urls[0] == ("https://www.nseindia.in/api/corporates-financial-results?index=equities&period=Quarterly"
                       "&from_date=05-10-2020&to_date=31-10-2020")  # six years and a bit back from the run's end, month by month
    assert urls[-1].endswith("from_date=01-12-2024&to_date=31-12-2024")  # and no further than the index goes
    assert len(urls) == 51 and not any("symbol=" in u for u in urls)  # 51 calls for every stock, against one a stock
    assert results.SOURCES[0].held  # a batched run asks them once, not once a batch


def test_the_integrated_filing_index_is_asked_for_the_whole_market_a_week_at_a_time_not_once_a_stock():
    urls = [i.url for i in results.SOURCES[1].items(Window(START, END), ["TCS"])]
    assert "from_date=01-01-2025&to_date=07-01-2025" in urls[0] and urls[-1].endswith("to_date=03-12-2026&period_ended=all")  # from the day the integrated filing begins
    assert not any("symbol=" in u for u in urls) and len(urls) == 101
    assert results.SOURCES[1].held and results.SOURCES[1].fills_today  # a batched run asks them once; today's filings keep arriving, so the next run asks the day again


def test_a_run_asks_the_old_index_once_a_month_in_all_and_never_by_stock(real_run_asked):
    x1 = [u for u in real_run_asked if "corporates-financial-results" in u]
    assert len(x1) == len(results.SOURCES[0].items(Window(START, END), SYMBOLS)) and not any("symbol=" in u for u in x1)


def test_the_xbrl_files_fetched_are_those_of_the_stocks_asked_for(run_results, real_run_asked):
    _, _, by, _ = run_results
    assert {s for s, _ in by} <= set(REAL_SYMBOLS)  # the range answers hold 30 stocks; only the stocks asked for have their files read
    assert len([u for u in real_run_asked if "corporate/xbrl" in u]) <= len(by) + 5


# ---- the figures a company's value is worked out from (#535): share count, book value, debt and costs, read off the same filing ----

RELIANCE_XBRL = "https://nsearchives.nseindia.in/corporate/xbrl/INTEGRATED_FILING_INDAS_1750537_30102026093254_WEB.xml"  # the consolidated filing of the Sep 2026 quarter
RELIANCE_Q1_XBRL = "https://nsearchives.nseindia.in/corporate/xbrl/INTEGRATED_FILING_INDAS_1695741_17072026075004_WEB.xml"  # the Jun 2026 quarter: no balance sheet


def recorded(url):
    from helpers import REAL
    from stockpilot.platform.client import Request, replay_transport

    return replay_transport(REAL)(Request(url)).body


def test_a_filing_gives_share_capital_face_value_book_value_debt_and_costs_in_crore():
    q = xbrl.read_quarter(recorded(RELIANCE_XBRL), "2026-09-30")
    assert (q["paid_up_cr"], q["face_value"]) == (13533.0, 10.0)  # 1,353.3 crore shares of Rs 10
    assert q["equity_cr"] == 944404.0  # equity of the owners of the parent, not the minorities' share
    assert q["borrowings_cr"] == 384952.0  # long-term and short-term borrowings added
    assert (q["expenses_cr"], q["finance_costs_cr"]) == (300041.0, 8481.0)


def test_a_quarter_filed_without_a_balance_sheet_has_the_share_capital_and_no_book_value():
    q = xbrl.read_quarter(recorded(RELIANCE_Q1_XBRL), "2026-06-30")
    assert (q["paid_up_cr"], q["face_value"]) == (13533.0, 10.0)
    assert q["equity_cr"] is None and q["borrowings_cr"] is None  # absent is None, never zero


def test_the_results_table_keeps_those_figures_for_every_quarter(real_run):
    store, _ = real_run
    last = quarters(store, "RELIANCE")[-1]
    assert str(last["period_end"]) == "2026-09-30"
    assert (last["paid_up_cr"], last["face_value"], last["equity_cr"], last["borrowings_cr"]) == (13533.0, 10.0, 944404.0, 384952.0)
    june = {str(q["period_end"]): q for q in quarters(store, "RELIANCE")}["2026-06-30"]
    assert june["paid_up_cr"] == 13533.0 and june["equity_cr"] is None
