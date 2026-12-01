"""The master list on the Job platform, replayed from recorded source files (N8, N9, B1, F1) and a prices_raw history.
Seams: the platform run (recordings in, parquet tables and `search` Parts out) and nothing inside the Job."""
import io
import json
from pathlib import Path

import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import master, prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.publish import publish_table
from stockpilot.platform.releases import DirReleases

FIX = Path(__file__).parent.parent / "fixtures" / "master"
DAY = "2026-11-20"
N = "https://nsearchives.nseindia.com"


def served(req: Request) -> Response:
    bse = "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{}_F_0000.CSV"
    files = {f"{N}/content/equities/EQUITY_L.csv": "EQUITY_L.csv",
             f"{N}/emerge/corporates/content/SME_EQUITY_L.csv": "SME_EQUITY_L.csv",
             f"{N}/content/indices/ind_niftytotalmarket_list.csv": "ind_niftytotalmarket_list.csv",
             "https://portal.amfiindia.com/spages/NAVAll.txt": "NAVAll.txt",
             bse.format("20261120"): "BhavCopy_BSE_CM_0_0_0_20261120_F_0000.CSV"}
    f = files.get(req.url)
    return Response(200, (FIX / f).read_bytes()) if f else Response(200, b"<html>no file for that day</html>")


@pytest.fixture
def replay(tmp_path):
    """Record every URL the Job asks for, once, from the served fixtures; the run then answers from the recordings."""
    rec = record_into(tmp_path / "rec", served)
    for s in master.SOURCES:
        for item in s.items(master.Window(DAY, DAY)):
            rec(Request(item.url))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def prices_history(store):
    """prices_raw as an earlier prices_nse run left it: one real day (N2 fixture) plus rows built for this test."""
    from stockpilot.platform.runner import Raw
    fix = Path(__file__).parent.parent / "fixtures" / "prices_nse" / "BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip"
    rows = list(prices_nse._n2_rows(Raw("n2", "u", DAY, fix.read_bytes())))
    base = {"open": 1.0, "high": 2.0, "low": 1.0, "close": 1.5, "prev_close": 1.5, "volume": 1, "turnover": 1.0, "trades": 1, "delivery_qty": None, "delivery_pct": None}
    built = [
        {**base, "isin": "INE062A01020", "symbol": "SBIN", "series": "EQ", "date": DAY, "close": 1165.0, "high": 1170.0, "low": 1100.0},  # BSE says 1164.95
        {**base, "isin": "INE518A01013", "symbol": "FORBESCO", "series": "EQ", "date": DAY, "close": 330.0, "high": 335.0},  # BSE says 314.20: a mismatch
        {**base, "isin": "INE000X01010", "symbol": "GONECO", "series": "EQ", "date": "2026-10-15"},  # traded once, then left the lists
        {**base, "isin": "INE002A01018", "symbol": "RILOLD", "series": "EQ", "date": "2026-09-01"},  # RELIANCE under an older symbol
        {**base, "isin": "", "symbol": "NOISIN", "series": "EQ", "date": "2026-08-03"},  # an older row with no ISIN
    ]
    publish_table(store, prices_nse.OUTPUT, rows + built)


def table(store, name):
    return pq.read_table(io.BytesIO(store.get("model", f"{name}.parquet"))).to_pylist()


def go(tmp_path, replay, store=None):
    store = store or DirReleases(tmp_path / "rel")
    prices_history(store)
    [rep] = run([Job.from_module("master", master)], releases=store, env=replay, start=DAY, end=DAY, sleep=lambda s: None)
    return store, rep


def test_recorded_lists_become_the_master_list(tmp_path, replay):
    store, rep = go(tmp_path, replay)
    assert rep.ok, rep.error
    m = {r["isin"]: r for r in table(store, "master")}
    sbin = m["INE062A01020"]
    assert (sbin["kind"], sbin["nse_symbol"], sbin["bse_code"], sbin["yahoo_ticker"], sbin["industry"]) == ("stock", "SBIN", "500112", "SBIN.NS", "Financial Services")
    assert sbin["name"] == "State Bank of India" and str(sbin["listed_on"]) == "1995-03-01" and sbin["delisted_on"] is None
    assert m["INE450S01011"]["series"] == "SM" and m["INE450S01011"]["nse_symbol"] == "MHHL"  # SME
    forbes = m["INE518A01013"]
    assert forbes["nse_symbol"] is None and forbes["bse_code"] == "502865" and forbes["yahoo_ticker"] == "502865.BO"  # BSE only
    fund = m["INF879O01027"]
    assert (fund["kind"], fund["amfi_code"], fund["nse_symbol"], fund["bse_code"]) == ("fund", "122639", None, None)
    assert "Parag Parikh Flexi Cap Fund" in fund["name"]


def test_every_isin_is_unique_and_nothing_is_dropped_for_a_missing_alias(tmp_path, replay):
    store, _ = go(tmp_path, replay)
    isins = [r["isin"] for r in table(store, "master")]
    assert len(isins) == len(set(isins)) and all(isins)


def test_a_stock_that_left_the_lists_stays_with_its_last_traded_day(tmp_path, replay):
    store, _ = go(tmp_path, replay)
    gone = {r["isin"]: r for r in table(store, "master")}["INE000X01010"]
    assert gone["nse_symbol"] == "GONECO" and str(gone["delisted_on"]) == "2026-10-15"


def test_an_old_symbol_stays_searchable_as_a_name_variant(tmp_path, replay):
    store, _ = go(tmp_path, replay)
    ril = {r["isin"]: r for r in table(store, "master")}["INE002A01018"]
    assert "RILOLD" in ril["name_variants"] and ril["delisted_on"] is None


def test_a_stock_dropped_by_the_sources_later_is_marked_delisted_from_the_earlier_master(tmp_path, replay):
    store, _ = go(tmp_path, replay)
    old = table(store, "master")
    store.put("model", "master.parquet", master_with_extra_row(old))
    go(tmp_path, replay, store)
    ghost = {r["isin"]: r for r in table(store, "master")}["INE999Z01019"]
    assert ghost["delisted_on"] is not None and ghost["name"] == "Ghost Limited"


def master_with_extra_row(rows):
    from stockpilot.platform.publish import to_parquet
    ghost = {**{k: None for k in master.OUTPUT.columns}, "isin": "INE999Z01019", "kind": "stock", "name": "Ghost Limited", "nse_symbol": "GHOST", "name_variants": []}
    return to_parquet(rows + [ghost], master.OUTPUT)


def test_report_lists_price_mismatches_and_symbols_without_isin(tmp_path, replay):
    store, rep = go(tmp_path, replay)
    mm = {(r["kind"], r["isin"] or r["symbol"]): r for r in table(store, "master_mismatches")}
    forbes = mm[("price", "INE518A01013")]
    assert forbes["nse_value"] == 330.0 and forbes["bse_value"] == 314.2
    assert ("price", "INE062A01020") not in mm  # 1165.00 against 1164.95 is within 1%
    assert ("no_isin", "NOISIN") in mm
    cov = rep.notes["alias_coverage"]
    assert set(cov) == {"nse_symbol", "bse_code", "industry"} and 0 < cov["industry"] < cov["nse_symbol"] <= 1


def test_search_parts_hold_every_row_in_parts_under_200_kb(tmp_path, replay):
    store, _ = go(tmp_path, replay)
    names = sorted(n for n in store.assets("payloads") if n.startswith("search."))
    assert names == ["search.0.json"]
    part = json.loads(store.get("payloads", "search.0.json"))
    assert part["part"] == 0 and part["parts"] == 1
    rows = {r[0]: r for r in part["rows"]}
    assert rows["INE062A01020"] == ["INE062A01020", "SBIN", "State Bank of India", "stock", "NSE"]
    assert rows["INE518A01013"][1:] == ["FORBESCO", "FORBES & COMPANY LTD.", "stock", "BSE"]
    assert rows["INF879O01027"][3:] == ["fund", "MF"]
    assert len(part["rows"]) == len(table(store, "master"))


def test_parts_split_under_the_size_limit():
    rows = [[f"INE{i:09d}", f"SYM{i}", "A Reasonably Long Company Name Limited", "stock", "NSE"] for i in range(9000)]
    parts = master.search_parts(rows, "2026-11-20", limit=190_000)
    assert 2 <= len(parts) <= 6 and all(len(b) < 200_000 for b in parts.values())
    assert sum(len(json.loads(b)["rows"]) for b in parts.values()) == 9000


def test_second_run_with_no_source_change_writes_nothing(tmp_path, replay):
    store, _ = go(tmp_path, replay)
    puts = store.puts
    [rep] = run([Job.from_module("master", master)], releases=store, env=replay, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok and rep.rows_written == 0 and store.puts == puts
