"""prices_nse over twenty years (#388): the old bhavcopy before 2024-07-08, the UDiFF one from then on, delivery from the day the
exchange first published it. Replayed from the real long-history recordings (five stocks); no network."""
import io
from datetime import date

import pyarrow.parquet as pq
from stockpilot.platform.publish import read_table

from stockpilot.jobs import prices_nse
from stockpilot.platform.job import Window
from stockpilot.platform.report import render


def prices(store):
    return read_table(store, "prices_raw")


def test_both_bhavcopy_formats_parse_over_twenty_years_on_the_long_recordings(long_run):
    store, rep = long_run
    assert rep.ok, rep.error
    rows = prices(store)
    days = sorted({r["date"].isoformat() for r in rows if r["date"].isoformat() <= "2025-05-01"})  # the backfill's days; the recent window sits on top
    assert days[0] == "2006-01-02" and days[-1] == "2025-04-30"
    assert {r["symbol"] for r in rows} >= {"RELIANCE", "HDFCBANK", "TCS", "INFY", "ITC"}
    assert any(r["date"].isoformat() < "2024-07-08" for r in rows) and any(r["date"].isoformat() >= "2024-07-08" for r in rows)
    assert all(set(r) == set(rows[0]) for r in rows)  # one schema for both formats
    assert len({(r["date"], r["symbol"], r["series"]) for r in rows}) == len(rows)


def test_an_old_format_row_reads_as_published(long_run):
    store, _ = long_run
    [hdfc] = [r for r in prices(store) if r["symbol"] == "HDFCBANK" and r["date"].isoformat() == "2006-01-02"]
    assert (hdfc["open"], hdfc["high"], hdfc["low"], hdfc["close"], hdfc["prev_close"]) == (708.75, 719.95, 707.0, 713.45, 708.75)
    assert (hdfc["volume"], hdfc["turnover"], hdfc["series"]) == (268552, 191731436.85, "EQ")
    assert hdfc["isin"].startswith("INE") and hdfc["trades"] is None  # the 2006 file has neither column: the ISIN comes from the master list's symbol history
    assert hdfc["delivery_qty"] is None and hdfc["delivery_pct"] is None  # no delivery file that early


def test_an_old_format_row_of_2011_carries_the_isin_and_trade_count(long_run):
    store, _ = long_run
    [itc] = [r for r in prices(store) if r["symbol"] == "ITC" and r["date"].isoformat() == "2011-06-22"]
    assert itc["isin"].startswith("INE") and itc["trades"] == 48043 and itc["close"] == 185.2


def test_delivery_joins_from_the_first_day_the_exchange_published_it(long_run):
    store, rep = long_run
    rows = prices(store)
    [hdfc] = [r for r in rows if r["symbol"] == "HDFCBANK" and r["date"].isoformat() == "2019-08-23"]
    assert hdfc["delivery_qty"] == 3284413
    assert sum(1 for r in rows if r["delivery_pct"] is not None and r["date"].isoformat() < "2019-08-23") <= 5  # the file of 23 Aug 2019 carries one older day
    assert not any(g.source == "n1" and g.day < "2019-08-23" for g in rep.gaps)  # earlier delivery files are never asked for


def test_the_format_switch_is_keyed_by_date():
    urls = {i.day: i.url for i in prices_nse.n2_urls(Window("2024-07-04", "2024-07-09"))}
    assert urls["2024-07-05"].endswith("/content/historical/EQUITIES/2024/JUL/cm05JUL2024bhav.csv.zip")
    assert urls["2024-07-08"].endswith("/content/cm/BhavCopy_NSE_CM_0_0_0_20240708_F_0000.csv.zip")
    assert prices_nse.NEW_FORMAT_FROM == date(2024, 7, 8)


def test_the_run_report_names_earliest_day_per_source_and_the_gaps_as_ranges(long_run):
    _, rep = long_run
    assert rep.earliest == {"n2": "2006-01-02", "n1": "2019-08-23", "b1p": "2006-03-01"}  # BSE's legacy zips answer from March 2006
    text = render([rep])
    assert "earliest day: n2 2006-01-02, n1 2019-08-23, b1p 2006-03-01" in text
    assert "gaps n2:" in text and ".." in text


def test_a_later_daily_run_appends_from_the_watermark(tmp_path, with_master):
    from helpers import REAL_ENV

    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases
    store = DirReleases(tmp_path / "rel")
    with_master(store)
    job = Job.from_module("prices_nse", prices_nse)
    run([job], releases=store, env=REAL_ENV, start="2006-01-02", end="2006-01-06")
    from stockpilot.platform.raw_store import RawStore
    first = RawStore(store).names("raw-n2-2006")
    days_before = {r["date"].isoformat() for r in prices(store)}
    [rep] = run([job], releases=store, env=REAL_ENV, end="2006-01-13")  # no `from`: the day after the watermark
    assert rep.ok, rep.error
    added = RawStore(store).names("raw-n2-2006") - first
    assert added and all(name[:10] > "2006-01-06" for name in added)  # only the days after the watermark were fetched
    assert {r["date"].isoformat() for r in prices(store)} > days_before
