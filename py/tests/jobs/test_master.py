"""The master list on the Job platform, replayed from the real recordings of the source files (N8, N9, B1, F1).
Seams: the platform run (recordings in, parquet tables and the `search` screen out), and `master.transform` over the recorded
files with a prices_raw history written inline for the cases the 30 recorded stocks never show (a stock that left the lists,
an old symbol, a price the exchanges disagree on)."""
import io
import json
from datetime import date

import pyarrow as pa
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


def arrow(prices):
    """prices_raw rows as the Arrow table the Job is handed (the six columns it reads)."""
    cols = master.ARROW_READS["prices_raw"]
    return pa.table({c: pa.array([date.fromisoformat(r[c]) if c == "date" else r.get(c, "NSE" if c == "exchange" else None) for r in prices], pa.date32() if c == "date" else None) for c in cols}) if prices else pa.table({c: [] for c in cols})


def built(prices, before=()):
    rows = master.transform(recorded_files(), {"prices_raw": arrow(prices), "master": list(before)})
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
    rows = master.transform(files, {"prices_raw": arrow(prices), "master": []})
    mm = {(r["kind"], r["isin"] or r["symbol"]): r for r in master._mismatches(rows, files, {"prices_raw": arrow(prices)})}
    assert ("price", ID["SBIN"]) not in mm  # 1115.00 is the BSE close of the day
    assert ("no_isin", "NOISIN") in mm
    off = master._mismatches(rows, files, {"prices_raw": arrow([price(ID["SBIN"], "SBIN", DAY, close=1170.75)])})
    assert [(m["kind"], m["nse_value"], m["bse_value"]) for m in off] == [("price", 1170.75, 1115.0)]  # 5% apart, over the 1% tolerance


def test_the_search_screen_holds_every_master_row_with_its_kind_and_board(real_run):
    from helpers import screen

    store, _ = real_run
    body = screen(store, "search")["body"]["sections"]["rows"]
    rows = {r[0]: r for r in body["rows"]}
    assert rows[ID["SBIN"]] == [ID["SBIN"], "SBIN", "State Bank of India", "stock", "main"]
    assert rows[ID["PPFAS_FLEXI"]][3:] == ["fund", ""]
    assert len(rows) == len(table(store, "master")) and body["as_of"]
    master_rows = table(store, "master")
    assert sum(r["board"] == "sme" and r["series"] == "SM" for r in master_rows) == 475  # the NSE SME list; the other sme rows are BSE's own SME groups
    assert {b: sum(r["board"] == b and r["kind"] == "stock" for r in master_rows) for b in ("main", "sme", "bse")} == {"main": 2644, "sme": 583, "bse": 0}
    assert not store.assets("payloads")  # the old payload copy of the search files is gone


def bse_file(day, *lines):
    """A UDiFF BSE file (lines: code, isin, ticker, group, name) as the platform hands it to `master`."""
    head = "TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,ClsPric\n"
    body = head + "".join(f"{day},{day},CM,BSE,STK,{c},{i},{t},{g},,,,,{n},10.0\n" for c, i, t, g, n in lines)
    return Raw("b1", "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_%s_F_0000.CSV" % day.replace("-", ""), day, body.encode())


def built_with_bse(*lines, prices=()):
    files = recorded_files()
    files.setdefault("b1", []).append(bse_file(DAY, *lines))
    return {r["isin"]: r for r in master.transform(files, {"prices_raw": arrow(list(prices) or [price(ID["SBIN"], "SBIN", DAY)]), "master": []})}


def test_a_listed_stock_carries_its_board_main_on_nse_and_sme_on_the_sme_list():
    rows = built([price(ID["SBIN"], "SBIN", DAY)])
    assert (rows[ID["SBIN"]]["kind"], rows[ID["SBIN"]]["board"]) == ("stock", "main")
    smes = [r for r in rows.values() if r["series"] == "SM"]
    assert len(smes) == 475 and {r["board"] for r in smes} == {"sme"} and {r["kind"] for r in smes} == {"stock"}


def test_a_stock_only_BSE_lists_is_a_bse_stock_and_a_stock_on_its_sme_groups_is_an_sme_stock():
    rows = built_with_bse(("590001", ID["GONECO"], "ONLYBSE", "B", "Only On Bse Limited"), ("590002", ID["GHOST"], "BSESME", "MT", "Bse Sme Limited"))
    only, sme = rows[ID["GONECO"]], rows[ID["GHOST"]]
    assert (only["kind"], only["board"], only["nse_symbol"], only["bse_symbol"], only["bse_code"], only["yahoo_ticker"]) == ("stock", "bse", None, "ONLYBSE", "590001", "590001.BO")
    assert (sme["kind"], sme["board"]) == ("stock", "sme")


def test_a_fund_the_exchange_prices_is_an_etf_keeping_its_scheme_name_and_a_fund_it_does_not_is_a_fund():
    rows = built([price(ID["SBIN"], "SBIN", DAY), price(ID["PPFAS_FLEXI"], "FLEXIETF", DAY)])
    etf, fund = rows[ID["PPFAS_FLEXI"]], rows[ID["AXIS_CHILDREN"]]
    assert (etf["kind"], etf["board"], etf["nse_symbol"], etf["yahoo_ticker"], etf["amfi_code"]) == ("etf", "main", "FLEXIETF", "FLEXIETF.NS", "122639")
    assert "Parag Parikh Flexi Cap Fund" in etf["name"]
    assert (fund["kind"], fund["board"]) == ("fund", "")


def test_an_etf_nobody_trades_any_more_stays_an_etf_marked_delisted():
    rows = built([price(ID["SBIN"], "SBIN", DAY), price(ID["PPFAS_FLEXI"], "FLEXIETF", "2026-10-15")])
    assert (rows[ID["PPFAS_FLEXI"]]["kind"], str(rows[ID["PPFAS_FLEXI"]]["delisted_on"])) == ("etf", "2026-10-15")


def test_search_rows_name_the_kind_and_the_board_and_stocks_come_before_funds():
    rows = built([price(ID["SBIN"], "SBIN", DAY), price(ID["PPFAS_FLEXI"], "FLEXIETF", DAY)])
    found = {r[0]: r for r in master.search_rows(list(rows.values()))}
    assert found[ID["SBIN"]] == [ID["SBIN"], "SBIN", "State Bank of India", "stock", "main"]
    assert found[ID["PPFAS_FLEXI"]][1:2] == ["FLEXIETF"] and found[ID["PPFAS_FLEXI"]][3:] == ["etf", "main"]
    assert found[ID["AXIS_CHILDREN"]][3:] == ["fund", ""]


def test_second_run_with_no_source_change_writes_nothing(tmp_path):
    store = DirReleases(tmp_path / "rel")
    jobs = lambda: [Job.from_module(n, __import__(f"stockpilot.jobs.{n}", fromlist=[n])) for n in ("prices_nse", "master")]
    window = dict(releases=store, env=REAL_ENV, start="2026-11-27", end=DAY)
    run(jobs(), **window)
    puts = store.puts
    reports = run(jobs(), **window)
    assert all(r.ok and r.rows_written == 0 for r in reports) and store.puts == puts


def test_the_runner_hands_master_the_long_table_as_a_six_column_arrow_table_never_python_rows(tmp_path, monkeypatch):
    # prices_raw holds tens of millions of rows after the backfill: the Job declares it as ARROW_READS, not READS (Python dicts)
    assert "prices_raw" not in master.READS
    got = {}
    real = master.transform
    monkeypatch.setattr(master, "transform", lambda raw, tables: got.setdefault("t", tables["prices_raw"]) is not None and real(raw, tables))
    jobs = [Job.from_module(n, __import__(f"stockpilot.jobs.{n}", fromlist=[n])) for n in ("prices_nse", "master")]
    run(jobs, releases=DirReleases(tmp_path / "rel"), env=REAL_ENV, start="2026-11-27", end=DAY)
    assert isinstance(got["t"], pa.Table) and got["t"].num_rows > 100 and set(got["t"].column_names) == {"isin", "symbol", "series", "date", "close", "exchange"}
