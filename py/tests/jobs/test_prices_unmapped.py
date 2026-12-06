"""prices_nse keeps the rows it cannot give an ISIN in a side file instead of dropping them (ADR 0012: delisted names are kept), and
fails when more than 2% of a run's rows are unmapped (#435). Seam: the Job's transform and `also`, on small old-format files."""
import io
import zipfile
from types import SimpleNamespace

import pytest

from stockpilot.jobs import prices_nse

HEADER = "SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP\n"
MASTER = [{"isin": f"INE{n:03d}A01010", "nse_symbol": f"K{n}", "kind": "stock"} for n in range(100)]
KNOWN = [f"K{n}" for n in range(100)]


def bhav(symbols, day="04-JAN-1999"):
    lines = "".join(f"{s},EQ,10,11,9,10,10,10,100,1000,{day}\n" for s in symbols)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("bhav.csv", HEADER + lines)
    return SimpleNamespace(day=_iso(day), body=out.getvalue(), url="u")


def _iso(day):
    from datetime import datetime

    return datetime.strptime(day, "%d-%b-%Y").date().isoformat()


def run(symbols):
    return run_files([bhav(symbols)])


def run_files(files):
    raw = {"n2": files}
    tables = {"master": MASTER}
    rows = prices_nse.transform(raw, tables)
    return rows, prices_nse.also(rows, raw, tables)


def test_a_symbol_nobody_can_place_goes_to_the_side_file_not_the_price_table():
    rows, extra = run([*KNOWN, "GHOST"])
    assert len(rows) == 100 and all(r["symbol"] != "GHOST" for r in rows)
    [(output, side)] = extra.tables
    assert output.table == "prices_unmapped" and [(r["symbol"], r["date"]) for r in side] == [("GHOST", "1999-01-04")]
    assert extra.notes["unmapped_share"] == round(1 / 101, 4)


def test_a_run_with_more_than_two_percent_unmapped_fails_naming_the_share():
    with pytest.raises(RuntimeError, match=r"3\.0%.*unmapped"):
        run([*KNOWN[:97], "G1", "G2", "G3"])


def test_a_run_with_nothing_unmapped_writes_no_side_file():
    _, extra = run(KNOWN)
    assert extra.tables == () and extra.notes["unmapped_share"] == 0


def isin_file(day, isin):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("bhav.csv", "SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,TOTALTRADES,ISIN\n"
                   f"PART,EQ,10,11,9,10,10,10,100,1000,{day},5,{isin}\n")
    return SimpleNamespace(day=_iso(day), body=out.getvalue(), url=f"u-{day}")


def test_a_symbol_placed_on_some_days_only_sends_just_its_unplaced_days_to_the_side_file():
    # PART meant one stock on 02-JAN-2012 and another on 06-JAN-2012; its row of 03-JAN-2012 (a file with no ISIN column) is nearest the first, so placed, and its row of 04-JAN-2012 is a tie, so unplaced
    files = [bhav(KNOWN, "04-JAN-1999"), isin_file("02-JAN-2012", "INE000A01011"), bhav(["PART"], "03-JAN-2012"), bhav(["PART"], "04-JAN-2012"), isin_file("06-JAN-2012", "INE000A01012")]
    rows, extra = run_files(files)
    assert sorted((r["date"], r["isin"]) for r in rows if r["symbol"] == "PART") == [("2012-01-02", "INE000A01011"), ("2012-01-03", "INE000A01011"), ("2012-01-06", "INE000A01012")]
    [(_, side)] = extra.tables
    assert [(r["symbol"], r["date"], r["isin"]) for r in side] == [("PART", "2012-01-04", "")]
    assert extra.notes["unmapped_share"] == round(1 / 104, 4)


def old_file(header, *lines):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("bhav.csv", header + "\n" + "\n".join(lines) + "\n")
    return SimpleNamespace(day="1995-01-02", body=out.getvalue(), url="u")


def test_an_early_file_without_prev_close_or_turnover_columns_still_reads():
    f = old_file("SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,TOTTRDQTY,TIMESTAMP", "K1,EQ,10,11,9,10,100,02-JAN-1995")
    [row] = prices_nse.transform({"n2": [f]}, {"master": MASTER}) or [None]
    assert (row["symbol"], row["volume"], row["prev_close"], row["turnover"]) == ("K1", 100, None, None)


def test_a_blank_number_in_one_row_does_not_fail_the_file():
    f = old_file(HEADER.strip(), "K1,EQ,10,11,9,10,10,,100,,02-JAN-1995", "K2,EQ,,,,,10,10,100,1000,02-JAN-1995", "K3,EQ,10,11,9,10,10,10,100,1000,02-JAN-1995")
    rows = prices_nse.transform({"n2": [f]}, {"master": MASTER})
    assert [(r["symbol"], r["prev_close"], r["turnover"]) for r in rows] == [("K1", None, None), ("K3", 10.0, 1000.0)]  # K2 has no price at all: skipped, not zero


def test_checks_accept_a_row_with_no_volume():
    f = old_file("SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,TIMESTAMP", "K1,EQ,10,11,9,10,02-JAN-1995")
    rows = prices_nse.transform({"n2": [f]}, {"master": MASTER})
    assert prices_nse._volume_not_negative(rows, {}) is None and prices_nse._prices_ordered(rows, {}) is None
