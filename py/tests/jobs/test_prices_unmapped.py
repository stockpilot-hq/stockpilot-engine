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


def bhav(symbols):
    lines = "".join(f"{s},EQ,10,11,9,10,10,10,100,1000,04-JAN-1999\n" for s in symbols)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("bhav.csv", HEADER + lines)
    return SimpleNamespace(day="1999-01-04", body=out.getvalue(), url="u")


def run(symbols):
    raw = {"n2": [bhav(symbols)]}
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
