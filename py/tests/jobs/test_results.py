"""results (#388): every quarterly result of every stock on the master list, from NSE's results index and the integrated-filing
index, read out of each filing's XBRL file. Replayed from the real recordings (the five long-history stocks: every quarter
since 2018 from the old index, the newest eight quarters from the integrated filing); no network."""
import io

import pyarrow.parquet as pq
import pytest
from helpers import REAL_ENV

from stockpilot.jobs import results
from stockpilot.platform import Job, run
from stockpilot.platform.job import Window
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.report import render

SYMBOLS = ["HDFCBANK", "INFY", "ITC", "RELIANCE", "TCS"]
START, END = "2024-12-03", "2026-12-03"


@pytest.fixture(scope="module")
def run_results(tmp_path_factory):
    store = DirReleases(tmp_path_factory.mktemp("results"))
    [rep] = run([Job.from_module("results", results)], releases=store, env=REAL_ENV, start=START, end=END, symbols=SYMBOLS, sleep=lambda s: None)
    rows = pq.read_table(io.BytesIO(store.get("model", "results.parquet"))).to_pylist()
    return store, rep, {(r["symbol"], r["period_end"].isoformat()): r for r in rows}, rows


def test_every_quarter_the_indexes_name_becomes_one_row_per_stock_and_period(run_results):
    _, rep, by, rows = run_results
    assert rep.ok, rep.error
    assert len(rows) == rep.rows_written == len(by)  # one row per stock and period
    for symbol in SYMBOLS:
        periods = sorted(p for s, p in by if s == symbol)
        assert periods[0] <= "2019-03-31" and periods[-1] == "2026-09-30", symbol  # the old index reaches back, the integrated filing to the newest quarter
    assert rep.coverage == 1.0


def test_an_old_index_bank_filing_reads_income_profit_and_eps_in_crore(run_results):
    _, _, by, _ = run_results
    q = by[("HDFCBANK", "2019-06-30")]
    assert (q["revenue_cr"], q["profit_cr"], q["pbt_cr"], q["eps"]) == (34324.45, 5690.8, 8834.83, 20.8)
    assert q["basis"] == "consolidated" and q["filed_on"].isoformat() == "2019-09-09"  # the index's broadcast day of that filing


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
    assert set(rep.earliest) == {"x1", "if", "if_pages", "xbrl"} and rep.earliest["xbrl"] <= "2019-06-30"
    assert "earliest day:" in render([rep])


def test_the_xbrl_files_land_in_releases_split_by_year_and_part(run_results):
    store, _, _, _ = run_results
    tags = sorted(p.name for p in store.root.iterdir() if p.name.startswith("raw-xbrl-"))
    assert tags and all(len(t.split("-")) == 4 for t in tags)  # raw-xbrl-<year>-<part>
    assert all(len(store.assets(t)) <= 900 for t in tags)


def test_a_filing_with_no_quarter_context_is_skipped_not_a_failure():
    assert results.read_quarter(b"<xbrl></xbrl>", "2025-06-30") is None
    assert results.read_quarter(b"not xml", "2025-06-30") is None


def test_the_index_urls_carry_the_stock_and_the_window():
    [x1] = results.SOURCES[0].items(Window(START, END), ["M&M"])
    assert x1.url == "https://www.nseindia.in/api/corporates-financial-results?index=equities&symbol=M%26M&period=Quarterly"
    [if1] = results.SOURCES[1].items(Window(START, END), ["TCS"])
    assert if1.url == ("https://www.nseindia.in/api/integrated-filing-results?index=equities&symbol=TCS"
                       "&from_date=03-12-2024&to_date=03-12-2026&period_ended=all")
