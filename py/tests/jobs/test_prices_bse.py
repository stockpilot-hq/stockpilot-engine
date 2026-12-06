"""prices_nse also carries BSE's daily file (#437, ADR 0024): one row per stock per day in `prices_raw`, tagged with its exchange. For a stock on
both exchanges NSE wins and BSE fills only the days (and ISINs) NSE has no row for; a BSE-only stock gets its prices from BSE alone.
NSE's SME series (SM, ST, SZ) ride in NSE's own bhavcopy, so they need no file of their own. Seam: the Job's transform and `also` over small
files in the real layouts (the NSE ones are recorded in the fixtures; NSE and BSE hosts answer 403 from the agent sandbox, so the live check
is the GitHub runners' backfill)."""
import io
import zipfile
from datetime import date
from types import SimpleNamespace

from stockpilot.jobs import prices_nse
from stockpilot.platform.job import Window

BOTH, BSE_ONLY, SME = "INE000A01011", "INE000B01012", "INE000C01013"
MASTER = [
    {"isin": BOTH, "nse_symbol": "BOTHCO", "bse_symbol": "BOTHCO", "bse_code": "500001", "kind": "stock"},
    {"isin": BSE_ONLY, "nse_symbol": None, "bse_symbol": "ONLYBSE", "bse_code": "500002", "kind": "stock"},
    {"isin": SME, "nse_symbol": "SMECO", "bse_symbol": None, "bse_code": None, "kind": "stock"},
]
NSE_HEAD = "SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,TOTALTRADES,ISIN\n"
LEGACY_HEAD = "SC_CODE,SC_NAME,SC_GROUP,SC_TYPE,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,NO_TRADES,NO_OF_SHRS,NET_TURNOV,TDCLOINDI\n"
UDIFF_HEAD = "TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd\n"


def nse(day, *lines):
    """An old-layout NSE bhavcopy for `day` (ISO), lines being (symbol, series, close, isin)."""
    d = date.fromisoformat(day)
    stamp = f"{d:%d}-{d:%b}-{d.year}".upper()
    body = NSE_HEAD + "".join(f"{s},{series},10,{c + 1},{c - 1},{c},{c},{c},100,1000,{stamp},5,{isin}\n" for s, series, c, isin in lines)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("bhav.csv", body)
    return SimpleNamespace(day=day, body=out.getvalue(), url=f"nse-{day}")


def bse_legacy(day, *lines):
    """A pre-2024 BSE zip: scrip code and group, no ISIN and no ticker; lines are (code, group, close)."""
    body = LEGACY_HEAD + "".join(f"{code},SOME NAME   ,{g} ,Q,10,{c + 1},{c - 1},{c},{c},{c},7,200,2000.00,\n" for code, g, c in lines)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("EQ.CSV", body)
    return SimpleNamespace(day=day, body=out.getvalue(), url=f"bse-{day}")


def bse_udiff(day, *lines):
    """A UDiFF BSE csv; lines are (code, isin, ticker, group, close, instrument type)."""
    body = UDIFF_HEAD + "".join(f"{day},{day},CM,BSE,{tp},{code},{isin},{tick},{g},A NAME,10,{c + 1},{c - 1},{c},{c},{c},300,3000.00,9\n" for code, isin, tick, g, c, tp in lines)
    return SimpleNamespace(day=day, body=body.encode(), url=f"bse-{day}")


def run(n2=(), b1p=(), master=MASTER):
    raw = {"n2": list(n2), "b1p": list(b1p)}
    tables = {"master": master}
    rows = prices_nse.transform(raw, tables)
    return rows, prices_nse.also(rows, raw, tables)


def by(rows, **want):
    return [r for r in rows if all(r[k] == v for k, v in want.items())]


def test_a_bse_only_stock_gets_its_prices_from_the_legacy_file_through_its_scrip_code():
    rows, _ = run(b1p=[bse_legacy("2010-06-01", ("500002", "B", 55.0))])
    [r] = rows
    assert (r["isin"], r["exchange"], r["series"], r["close"], r["volume"], r["date"]) == (BSE_ONLY, "BSE", "B", 55.0, 200, "2010-06-01")


def test_a_bse_only_stock_gets_its_prices_from_the_udiff_file_under_its_ticker():
    rows, _ = run(b1p=[bse_udiff("2025-01-02", ("500002", BSE_ONLY, "ONLYBSE", "X", 61.0, "STK"))])
    [r] = rows
    assert (r["isin"], r["symbol"], r["exchange"], r["series"], r["close"]) == (BSE_ONLY, "ONLYBSE", "BSE", "X", 61.0)


def test_nse_wins_for_a_stock_on_both_exchanges_and_bse_fills_only_the_days_nse_has_no_row_for():
    n2 = [nse("2012-03-01", ("BOTHCO", "EQ", 100.0, BOTH))]
    b1p = [bse_legacy("2012-03-01", ("500001", "A", 101.0)), bse_legacy("2012-03-02", ("500001", "A", 102.0))]
    rows, _ = run(n2, b1p)
    assert [(r["date"], r["exchange"], r["close"]) for r in sorted(by(rows, isin=BOTH), key=lambda r: r["date"])] == [("2012-03-01", "NSE", 100.0), ("2012-03-02", "BSE", 102.0)]


def test_bse_fills_the_years_before_a_stock_reached_nse():
    n2 = [nse("2012-03-05", ("BOTHCO", "EQ", 100.0, BOTH))]
    rows, _ = run(n2, [bse_legacy("2007-01-03", ("500001", "A", 40.0))])
    assert sorted((r["date"], r["exchange"]) for r in by(rows, isin=BOTH)) == [("2007-01-03", "BSE"), ("2012-03-05", "NSE")]


def test_an_sme_stock_keeps_its_sme_series_from_nse_s_own_file():
    rows, _ = run([nse("2024-01-02", ("SMECO", "SM", 80.0, SME))])
    [r] = rows
    assert (r["isin"], r["series"], r["exchange"]) == (SME, "SM", "NSE")


def test_a_bse_file_row_with_nothing_but_a_non_stock_type_is_left_out():
    rows, _ = run(b1p=[bse_udiff("2025-01-02", ("500002", BSE_ONLY, "ONLYBSE", "X", 61.0, "STK"), ("700001", "INE000Z01019", "SGB", "F", 9.0, "STK"), ("700002", "IN0000000012", "GSEC", "A", 9.0, "GS"))])
    assert [r["symbol"] for r in rows] == ["ONLYBSE"]


def test_a_bse_row_that_closes_outside_its_day_range_is_dropped_and_counted_never_a_failed_run():
    bad = bse_udiff("2025-01-02", ("500002", BSE_ONLY, "ONLYBSE", "X", 61.0, "STK")).body.decode().replace(",62.0,60.0,61.0,", ",62.0,60.0,99.0,")
    rows, extra = run(b1p=[SimpleNamespace(day="2025-01-02", body=bad.encode(), url="bse")])
    assert rows == [] and extra.notes["bse_bad_rows"] == 1


def test_a_scrip_code_no_master_row_holds_goes_to_the_side_file_and_does_not_fail_the_run():
    rows, extra = run(b1p=[bse_legacy("2010-06-01", ("500002", "B", 55.0), ("599999", "B", 5.0))])
    assert [r["isin"] for r in rows] == [BSE_ONLY]
    [(output, side)] = extra.tables
    assert output.table == "prices_unmapped" and [(r["symbol"], r["exchange"], r["isin"]) for r in side] == [("599999", "BSE", "")]
    assert extra.notes["unmapped_share"] == 0  # the 2% rule is about NSE stock rows; BSE's delisted codes are expected


def test_a_bse_stub_page_is_no_file_so_the_run_goes_past_a_holiday():
    stub = SimpleNamespace(body=b"<html><body>not found</body></html>" + b" " * 40, status=200)
    assert prices_nse.BSE_POLICY.absent(stub)
    assert not prices_nse.BSE_POLICY.absent(SimpleNamespace(body=b"PK\x03\x04...", status=200))


def test_the_bse_urls_are_the_legacy_zip_before_the_udiff_switch_and_the_udiff_csv_after():
    urls = {i.day: i.url for i in {s.name: s for s in prices_nse.SOURCES}["b1p"].items(Window("2024-07-04", "2024-07-09"))}
    assert urls["2024-07-05"].endswith("/EQ050724_CSV.ZIP")
    assert urls["2024-07-08"].endswith("/BhavCopy_BSE_CM_0_0_0_20240708_F_0000.CSV")
    assert {s.name: s for s in prices_nse.SOURCES}["b1p"].first_day == "2006-03-01"


def test_a_dual_listed_stock_is_kept_once_per_day_even_when_two_bse_files_name_it():
    rows, _ = run(b1p=[bse_legacy("2012-03-02", ("500001", "A", 102.0), ("500001", "A", 103.0))])
    assert len(by(rows, isin=BOTH)) == 1


def test_a_stock_whose_isin_changed_is_not_priced_twice_on_a_day_nse_has_it_under_the_old_isin():
    # a face-value split gave the stock a new ISIN; NSE's file of that day still carries the old one, BSE's legacy file is placed through the master list's current one
    n2 = [nse("2012-03-01", ("BOTHCO", "EQ", 100.0, "INE000A01000"))]
    rows, _ = run(n2, [bse_legacy("2012-03-01", ("500001", "A", 101.0)), bse_legacy("2012-03-02", ("500001", "A", 102.0))])
    assert sorted((r["date"], r["exchange"], r["isin"]) for r in rows) == [("2012-03-01", "NSE", "INE000A01000"), ("2012-03-02", "BSE", BOTH)]
