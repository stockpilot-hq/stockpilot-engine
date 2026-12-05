"""corporate_actions (#388): every dividend, bonus, split and buy-back of every stock on the master list, over the whole run window.
Replayed from the real recording of NSE's corporate-actions answers (two years, seven stocks); no network."""
import io
import json

import pyarrow.parquet as pq
from helpers import REAL, REAL_ENV

from stockpilot.jobs import corporate_actions
from stockpilot.platform import Job, run
from stockpilot.platform.job import Window
from stockpilot.platform.releases import DirReleases

START, END = "2024-12-03", "2026-12-03"  # the window the recorder asked for


def recorded_symbols():
    entries = json.loads((REAL / "MANIFEST.json").read_text())["entries"]
    return sorted({e["key"] for e in entries if e["group"] == "x4" and e.get("path")})


def run_it(tmp_path, **kw):
    store = DirReleases(tmp_path / "rel")
    [rep] = run([Job.from_module("corporate_actions", corporate_actions)], releases=store, env=REAL_ENV, start=START, end=END,
                symbols=recorded_symbols(), sleep=lambda s: None, **kw)
    return store, rep


def table(store):
    return pq.read_table(io.BytesIO(store.get("model", "corporate_actions.parquet"))).to_pylist()


def test_the_recorded_answers_become_one_row_per_action_with_its_kind_and_numbers(tmp_path):
    store, rep = run_it(tmp_path)
    assert rep.ok, rep.error
    rows = table(store)
    assert len(rows) == rep.rows_written == 25 and rep.coverage == 1.0
    by = {(r["symbol"], r["ex_date"].isoformat()): r for r in rows}
    assert by[("HDFCBANK", "2025-06-27")]["kind"] == "dividend" and by[("HDFCBANK", "2025-06-27")]["amount"] == 22.0
    assert by[("HDFCBANK", "2025-07-25")]["kind"] == "dividend" and by[("HDFCBANK", "2025-07-25")]["amount"] == 5.0
    bonus = by[("HDFCBANK", "2025-08-26")]
    assert (bonus["kind"], bonus["share_factor"], bonus["amount"]) == ("bonus", 2.0, None)  # 1:1, one new share for each held
    assert bonus["record_date"].isoformat() == "2025-08-27"


def test_two_dividends_in_one_subject_add_up_and_a_buy_back_is_named():
    both = corporate_actions.read_subject("Interim Dividend - Rs 5 Per Share Special Dividend - Rs 5 Per Share")
    assert both == ("dividend", 10.0, None)
    assert corporate_actions.read_subject("Interim Dividend Rs 2.5 Per Share/ Special Dividend Rs 1 Per Share") == ("dividend", 3.5, None)
    assert corporate_actions.read_subject("Buy Back") == ("buyback", None, None)
    assert corporate_actions.read_subject("Bonus 3:2") == ("bonus", None, 2.5)
    assert corporate_actions.read_subject("Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share") == ("split", None, 5.0)
    assert corporate_actions.read_subject("Rights 1:4 @ Premium Rs 100") == ("rights", None, None)
    assert corporate_actions.read_subject("Annual General Meeting") == ("other", None, None)


def test_the_whole_period_is_one_request_a_stock_and_the_url_carries_the_window():
    [item] = corporate_actions.SOURCES[0].items(Window("2006-01-02", END), ["M&M"])
    assert item.url == ("https://www.nseindia.in/api/corporates-corporateActions?index=equities&symbol=M%26M"
                        "&from_date=02-01-2006&to_date=03-12-2026")


def test_a_second_run_writes_nothing(tmp_path):
    store, _ = run_it(tmp_path)
    puts = store.puts
    [rep] = run([Job.from_module("corporate_actions", corporate_actions)], releases=store, env=REAL_ENV, start=START, end=END,
                symbols=recorded_symbols(), sleep=lambda s: None)
    assert rep.ok and rep.rows_written == 0 and store.puts == puts
