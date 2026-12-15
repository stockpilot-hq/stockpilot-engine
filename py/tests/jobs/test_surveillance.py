"""surveillance (#455): the exchange's ASM and GSM lists, fetched every morning through the source port into the `surveillance` model table,
each stock placed by ISIN through the master list. Seam: the platform's `run` over answers in the shape the source map records for X7
(`/api/reportASM`, `/api/reportGSM`). The recordings hold no real answer of either list, so these shapes are the source map's description, not a
capture: the first real run is the proof. No network."""
import io
import json

import pyarrow.parquet as pq

from stockpilot.jobs import master, surveillance
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.publish import publish_table
from stockpilot.platform.releases import DirReleases
from stockpilot.sources import nse_api

DAY = "2026-12-04"
ASM = {"longterm": {"data": [{"srNo": 1, "symbol": "AAA", "companyName": "Alpha Ltd", "asmSurvIndicator": "LT ASM Stage I"},
                             {"srNo": 2, "symbol": "BBB", "companyName": "Beta Ltd", "asmSurvIndicator": "LT ASM Stage II"}]},
       "shortterm": {"data": [{"srNo": 1, "symbol": "AAA", "companyName": "Alpha Ltd", "asmSurvIndicator": "ST ASM Stage I"},
                              {"srNo": 2, "symbol": "CCC", "companyName": "Gamma Ltd", "asmSurvIndicator": "ST ASM Stage I"}]}}
GSM = {"data": [{"srNo": 1, "symbol": "DDD", "companyName": "Delta Ltd", "survIndicator": "VI"}]}
ISIN = {s: f"INE00{n}A01010" for n, s in enumerate(("AAA", "BBB", "CCC", "DDD", "ABC"), 1)}  # EEE is on no list of the master


def stocked(tmp_path):
    """A store holding a master list of the stocks the lists name (a run reads it to place each symbol)."""
    store = DirReleases(tmp_path / "rel")
    rows = [{**{c: None for c in master.OUTPUT.columns}, "isin": isin, "kind": "stock", "name": s, "nse_symbol": s, "name_variants": [], "symbol_spans": []}
            for s, isin in ISIN.items()]
    publish_table(store, master.OUTPUT, rows, known_from="2026-12-01")
    return store


def replay(tmp_path, asm=ASM, gsm=GSM):
    answers = {nse_api.ASM_URL: json.dumps(asm).encode(), nse_api.GSM_URL: json.dumps(gsm).encode()}
    rec = record_into(tmp_path / "rec", lambda r: Response(200, answers[r.url]))
    for url in answers:
        rec(Request(url))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def go(store, env):
    return run([Job.from_module("surveillance", surveillance)], releases=store, env=env, start=DAY, end=DAY)


def table(store):
    return pq.read_table(io.BytesIO(store.get("model", "surveillance.parquet"))).to_pylist()


def test_each_list_is_fetched_and_every_stock_on_it_is_a_row_by_isin_with_its_stage(tmp_path):
    store = stocked(tmp_path)
    [rep] = go(store, replay(tmp_path))
    assert rep.ok, rep.error
    rows = {(r["date"].isoformat(), r["isin"], r["list"]): (r["symbol"], r["stage"]) for r in table(store)}
    assert rows == {(DAY, ISIN["AAA"], "asm"): ("AAA", "ST ASM Stage I"), (DAY, ISIN["BBB"], "asm"): ("BBB", "LT ASM Stage II"),
                    (DAY, ISIN["CCC"], "asm"): ("CCC", "ST ASM Stage I"), (DAY, ISIN["DDD"], "gsm"): ("DDD", "VI")}  # AAA is on both ASM terms: one row, the short term's stage


def test_a_symbol_no_stock_answers_to_is_counted_not_keyed_by_symbol(tmp_path):
    store = stocked(tmp_path)
    asm = {"longterm": {"data": [{"symbol": "AAA", "asmSurvIndicator": "LT ASM Stage I"}, {"symbol": "EEE", "asmSurvIndicator": "LT ASM Stage I"}]}}
    [rep] = go(store, replay(tmp_path, asm=asm, gsm={"data": []}))
    assert rep.ok, rep.error
    assert [r["symbol"] for r in table(store)] == ["AAA"] and rep.notes["unplaced"] == 1


def test_a_run_whose_answers_hold_no_stock_fails_so_a_changed_shape_is_loud(tmp_path):
    store = stocked(tmp_path)
    [rep] = go(store, replay(tmp_path, asm={"longterm": {"data": []}, "shortterm": {"data": []}}, gsm={"data": []}))
    assert not rep.ok and "surveillance" in rep.error.lower()


def test_a_stock_is_named_by_its_symbol_in_upper_case_whatever_the_list_wrote(tmp_path):
    store = stocked(tmp_path)
    [rep] = go(store, replay(tmp_path, asm={"longterm": {"data": [{"symbol": " abc ", "asmSurvIndicator": "LT ASM Stage I"}]}}, gsm={"data": []}))
    assert rep.ok, rep.error
    assert [r["symbol"] for r in table(store)] == ["ABC"]


def test_the_job_reads_the_two_lists_and_the_master_and_waits_for_nothing():
    assert [s.name for s in surveillance.SOURCES] == ["x7_asm", "x7_gsm"]
    assert surveillance.AFTER == () and surveillance.READS == ("master",) and surveillance.OUTPUT.table == "surveillance"


def test_the_stage_is_read_from_whichever_field_the_list_uses():
    assert nse_api.surveillance_rows(b'{"data": [{"symbol": "X", "gsmStage": "II"}]}') == [("X", "II")]
    assert nse_api.surveillance_rows(b'{"data": [{"symbol": "X"}]}') == [("X", "")]
