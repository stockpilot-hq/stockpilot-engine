"""The master list on the Job platform, replayed from the real recordings of the source files (N8, N9, B1, F1).
Seams: the platform run (recordings in, parquet tables and `search` Parts out), and `master.transform` over the recorded
files with a prices_raw history written inline for the cases the 30 recorded stocks never show (a stock that left the lists,
an old symbol, a price the exchanges disagree on)."""
import io
import json

import pyarrow.parquet as pq
from helpers import ID, REAL, REAL_END, REAL_ENV, REAL_START

from stockpilot.jobs import master
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, replay_transport
from stockpilot.platform.job import Window
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.runner import Raw

DAY = REAL_END


def table(store, name):
    return pq.read_table(io.BytesIO(store.get("model", f"{name}.parquet"))).to_pylist()


def recorded_files():
    """The files the Job reads on the last recorded day, as the platform hands them over (a refused BSE day has none)."""
    transport, raw = replay_transport(REAL), {}
    for source in master.SOURCES:
        for item in source.items(Window(REAL_START, DAY)):
            res = transport(Request(item.url))
            if res.status == 200 and res.body[:5].lower() != b"<html":
                raw.setdefault(source.name, []).append(Raw(source.name, item.url, item.day, res.body))
    return raw


def price(isin, symbol, day, close=1.5, series="EQ"):
    return {"isin": isin, "symbol": symbol, "series": series, "date": day, "close": close}


def built(prices, before=()):
    rows = master.transform(recorded_files(), {"prices_raw": prices, "master": list(before)})
    return {r["isin"]: r for r in rows}


def test_recorded_lists_become_the_master_list(real_run):
    store, reports = real_run
    assert reports["master"].ok, reports["master"].error
    rows = table(store, "master")
    m = {r["isin"]: r for r in rows}
    assert len(rows) == len(m) == 21526 and all(m)  # every ISIN once, none dropped for a missing alias
    assert sorted((k, sum(r["kind"] == k for r in rows)) for k in ("fund", "stock")) == [("fund", 18299), ("stock", 3227)]
    sbin = m[ID["SBIN"]]
    assert (sbin["kind"], sbin["nse_symbol"], sbin["bse_code"], sbin["yahoo_ticker"], sbin["industry"]) == ("stock", "SBIN", "500112", "SBIN.NS", "Financial Services")
    assert sbin["name"] == "State Bank of India" and str(sbin["listed_on"]) == "1995-03-01" and sbin["delisted_on"] is None
    assert sum(r["series"] == "SM" for r in rows) == 475  # the NSE SME list
    fund = m[ID["PPFAS_FLEXI"]]
    assert (fund["kind"], fund["amfi_code"], fund["nse_symbol"], fund["bse_code"]) == ("fund", "122639", None, None)
    assert "Parag Parikh Flexi Cap Fund" in fund["name"]


def test_the_recorded_sources_agree_so_the_report_is_empty(real_run):
    store, reports = real_run
    assert table(store, "master_mismatches") == []
    cov = reports["master"].notes["alias_coverage"]
    assert set(cov) == {"nse_symbol", "bse_code", "industry"} and 0 < cov["industry"] < cov["nse_symbol"] <= 1


def test_a_stock_that_left_the_lists_stays_with_its_last_traded_day():
    gone = built([price(ID["SBIN"], "SBIN", DAY), price(ID["GONECO"], "GONECO", "2026-10-15")])[ID["GONECO"]]
    assert gone["nse_symbol"] == "GONECO" and str(gone["delisted_on"]) == "2026-10-15"


def test_an_old_symbol_stays_searchable_as_a_name_variant():
    ril = built([price(ID["SBIN"], "SBIN", DAY), price(ID["SBIN"], "SBINOLD", "2026-09-01")])[ID["SBIN"]]
    assert "SBINOLD" in ril["name_variants"] and ril["delisted_on"] is None


def test_a_stock_dropped_by_the_sources_later_is_marked_delisted_from_the_earlier_master():
    ghost = {**{k: None for k in master.OUTPUT.columns}, "isin": ID["GHOST"], "kind": "stock", "name": "Ghost Limited", "nse_symbol": "GHOST", "name_variants": []}
    got = built([price(ID["SBIN"], "SBIN", DAY)], before=[ghost])[ID["GHOST"]]
    assert str(got["delisted_on"]) == DAY and got["name"] == "Ghost Limited"


def test_report_lists_price_mismatches_and_symbols_without_isin():
    prices = [price(ID["SBIN"], "SBIN", DAY, close=1115.0), price(ID["FORBESCO"], "FORBESCO", DAY, close=1.0), price("", "NOISIN", "2026-08-03")]
    files = recorded_files()
    rows = master.transform(files, {"prices_raw": prices, "master": []})
    mm = {(r["kind"], r["isin"] or r["symbol"]): r for r in master._mismatches(rows, files, {"prices_raw": prices})}
    assert ("price", ID["SBIN"]) not in mm  # 1115.00 is the BSE close of the day
    assert ("no_isin", "NOISIN") in mm
    off = master._mismatches(rows, files, {"prices_raw": [price(ID["SBIN"], "SBIN", DAY, close=1170.75)]})
    assert [(m["kind"], m["nse_value"], m["bse_value"]) for m in off] == [("price", 1170.75, 1115.0)]  # 5% apart, over the 1% tolerance


def test_search_parts_hold_every_row_in_parts_under_200_kb(real_run):
    store, _ = real_run
    names = sorted(n for n in store.assets("payloads") if n.startswith("search."))
    assert len(names) == 11
    parts = [json.loads(store.get("payloads", n)) for n in names]
    assert all(len(store.get("payloads", n)) < 200_000 for n in names)
    assert sorted(p["part"] for p in parts) == list(range(11)) and {p["parts"] for p in parts} == {11}
    rows = {r[0]: r for p in parts for r in p["rows"]}
    assert rows[ID["SBIN"]] == [ID["SBIN"], "SBIN", "State Bank of India", "stock", "NSE"]
    assert rows[ID["PPFAS_FLEXI"]][3:] == ["fund", "MF"]
    assert len(rows) == len(table(store, "master"))


def test_parts_split_under_the_size_limit():
    rows = [[f"INE{i:09d}", f"SYM{i}", "A Reasonably Long Company Name Limited", "stock", "NSE"] for i in range(9000)]
    parts = master.search_parts(rows, "2026-11-20", limit=190_000)
    assert 2 <= len(parts) <= 6 and all(len(b) < 200_000 for b in parts.values())
    assert sum(len(json.loads(b)["rows"]) for b in parts.values()) == 9000


def test_second_run_with_no_source_change_writes_nothing(tmp_path):
    store = DirReleases(tmp_path / "rel")
    jobs = lambda: [Job.from_module(n, __import__(f"stockpilot.jobs.{n}", fromlist=[n])) for n in ("prices_nse", "master")]
    window = dict(releases=store, env=REAL_ENV, start="2026-11-27", end=DAY)
    run(jobs(), **window)
    puts = store.puts
    reports = run(jobs(), **window)
    assert all(r.ok and r.rows_written == 0 for r in reports) and store.puts == puts
