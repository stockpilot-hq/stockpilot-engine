"""The NSE JSON API adapter (#653, #654): corporate announcements, corporate actions, the FII/DII flows, the results indexes, shareholding and the
ASM/GSM surveillance lists, read through the outbound call with the replay transport over the recorded bundles. Rows, a refusal as Refused, an
answer that is not JSON or not the known shape as Changed, and the free-text subject parsing (misspelt dividend amounts, split and bonus wordings).
The recordings hold no shareholding or surveillance answer (the weekly live check adds them): those two reads are covered by hand-built answers in the
shapes the Jobs parsed before the move, not by captures. No network."""
import json
from datetime import date
from pathlib import Path

import pytest
from helpers import REAL, real_transport

from stockpilot.platform.client import BROWSER_AGENT, Client, Request, Response, replay_transport
from stockpilot.platform.job import Window
from stockpilot.sources import nse_api
from stockpilot.sources.nse_api import NseApi
from stockpilot.sources.outcome import Absent, Changed, Refused

JOBS = Path(__file__).parents[2] / "stockpilot" / "jobs"
FLOWS = json.loads((Path(__file__).parents[1] / "fixtures" / "feeds" / "fiidii.json").read_text())


def adapter(transport=None):
    return NseApi(Client(transport or replay_transport(REAL), nse_api.POLICY, "r0", sleep=lambda s: None, source="nse"))


def says(body, status=200):
    return adapter(lambda req: Response(status, body if isinstance(body, bytes) else json.dumps(body).encode()))


def test_a_recorded_day_of_announcements_gives_typed_rows():
    rows = adapter().announcements(date(2026, 12, 3))
    assert len(rows) > 100
    first = rows[0]
    assert set(first) == {"seq_id", "isin", "name", "subject", "at", "text", "link"}
    assert first["at"].tzinfo is not None and first["name"] == first["name"].strip()


def test_announcements_are_asked_with_the_browser_identity_and_the_day_in_the_address():
    seen = []

    def wire(req: Request) -> Response:
        seen.append(req)
        return Response(200, b"[]")

    assert adapter(wire).announcements(date(2026, 12, 3)) == []
    assert seen[0].url == "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date=03-12-2026&to_date=03-12-2026"
    assert seen[0].headers["User-Agent"] == BROWSER_AGENT and seen[0].headers["Referer"] == nse_api.HOST + "/"


def test_a_page_that_is_not_json_is_refused_after_the_retries_and_an_error_status_too():
    assert isinstance(adapter(lambda req: Response(200, b"<html>Access Denied</html>")).announcements(date(2026, 12, 3)), Refused)
    assert isinstance(adapter(lambda req: Response(503, b"")).actions(date(2026, 1, 1), date(2026, 12, 3)), Refused)


def test_a_cut_off_body_is_asked_again():
    replies = [Response(599, b"body cut off: 4 of 900 bytes"), Response(200, json.dumps(FLOWS).encode())]
    assert adapter(lambda req: replies.pop(0)).flows().day == "2026-11-27"


@pytest.mark.parametrize("body", [{"error": "blocked"}, [1, 2], [{"an_dt": "yesterday", "desc": "x"}]])
def test_announcements_in_a_shape_the_adapter_does_not_know_are_changed(body):
    assert isinstance(says(body).announcements(date(2026, 12, 3)), Changed)


def test_the_announcement_items_are_the_last_28_days_one_file_each_and_still_fill_today():
    items = list(nse_api.announcement_items(Window("2026-01-01", "2026-12-03")))
    assert len(items) == nse_api.ANNOUNCEMENT_DAYS == 28 and items[-1].day == "2026-12-03" and items[-1].url.endswith("from_date=03-12-2026&to_date=03-12-2026")
    assert nse_api.FILLS_TODAY is True


def test_the_action_items_are_a_call_a_calendar_year_reaching_90_days_past_the_end():
    items = list(nse_api.action_items(Window("2025-06-01", "2026-12-07")))
    assert [i.day for i in items] == ["2025-12-31", "2026-12-07"] and "to_date=07-03-2027" in items[-1].url and "from_date=01-06-2025" in items[0].url


def test_the_actions_policy_stops_on_a_slow_down():
    assert nse_api.HALT_POLICY.halt == (429,) and nse_api.POLICY.halt == ()
    assert isinstance(adapter(lambda req: Response(429, b"slow")).actions(date(2026, 1, 1), date(2026, 2, 1)), Refused)


ACTION = {"symbol": "ALPHA", "isin": " INE000A01001 ", "exDate": "20-JAN-2007", "recDate": "21-Jan-07", "faceVal": "10", "subject": "Interim Dividend - Rs 4.50 Per Share"}


def test_actions_give_typed_rows_and_leave_out_a_meeting_with_no_ex_date():
    rows = says([ACTION, {**ACTION, "exDate": "-", "symbol": "BETA"}, {**ACTION, "symbol": ""}]).actions(date(2007, 1, 1), date(2007, 2, 1))
    assert rows == [{"symbol": "ALPHA", "isin": "INE000A01001", "ex_date": "2007-01-20", "record_date": "2007-01-21", "kind": "dividend", "subject": ACTION["subject"],
                     "amount": 4.5, "share_factor": None, "face_value": 10.0}]


def test_actions_in_a_shape_the_adapter_does_not_know_are_changed():
    assert isinstance(says({"error": "x"}).actions(date(2007, 1, 1), date(2007, 2, 1)), Changed)
    assert nse_api.action_rows(b"null") == []


def test_the_flows_give_the_trading_day_of_the_latest_rows():
    got = says(FLOWS).flows()
    assert got.day == "2026-11-27" and list(got) == FLOWS


def test_a_recorded_flows_answer_is_read_from_the_bundles():
    got = adapter().flows()
    assert isinstance(got, (list, Absent, Changed)) and (not isinstance(got, list) or got.day)


@pytest.mark.parametrize("body", [[], {"error": "blocked"}, [{"category": "x"}]])
def test_flows_that_are_empty_or_in_another_shape_are_not_rows(body):
    assert isinstance(says(body).flows(), (Absent, Changed))


@pytest.mark.parametrize("subject, cash", [
    ("Annual General Meeting/Dividend - Re 0..30 Per Share", 0.30),  # the exchange's typo: a doubled point
    ("Annual General Meeting/Dividend - Rs 62..50/- Per Share", 62.50),
    ("Annual General Meeting/Dividend Rs. - 2.80/- Per Share", 2.80),  # a dash between the rupee sign and the number
    ("Interim Dividend - Rs 4.50 Per Share", 4.50),
])
def test_a_misspelt_dividend_amount_is_read_not_a_crash(subject, cash):
    assert nse_api.read_subject(subject) == ("dividend", cash, None)


@pytest.mark.parametrize("subject, factor", [
    ("Face Value Split (Sub-Division) - From Rs 2/- Per Share To Re 1/- Per Share", 2.0),
    ("Face Value Split From Rs 10 To Re 1", 10.0),  # the new face value is "Re 1", not "Rs"
    ("Fv Split Rs.10 To Rs.2", 5.0),  # no "From"
    ("Agm/Fv Split Rs10 To Rs2", 5.0),
    ("Fv Split Rs.10/- To Rs.2/Rd Revised", 5.0),
    ("Fv Split Rs.10/- To Re.1/", 10.0),
    (" Fv Splt Frm Rs 10 To Rs 2", 5.0),  # the exchange's abbreviations
    (" Interim Div - Rs 6/- Per Share + Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share ", 10.0),  # the split, not the 6, is the ratio
])
def test_a_face_value_split_in_any_of_the_exchanges_wordings_gives_its_share_factor(subject, factor):
    assert nse_api.read_subject(subject)[::2] == ("split", factor)


def test_a_bonus_and_split_in_one_subject_multiply():
    assert nse_api.read_subject(" Bonus 1:1/Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share") == ("split", None, 20.0)
    assert nse_api.read_subject("Annual General Meeting/Bonus 2:1/Face Value Split From Rs.10/- To Re.1/-") == ("split", None, 30.0)


@pytest.mark.parametrize("subject", [" Bonus 1:1/Dividend- Rs 7 Per Share", "Annual General Meeting / Final Dividend - Rs 7/- Per Share / Bonus 1 : 1"])
def test_a_bonus_that_comes_with_a_dividend_is_a_bonus_the_price_moves_by_the_bonus(subject):
    assert nse_api.read_subject(subject) == ("bonus", None, 2.0)


def test_a_split_with_no_face_values_stays_a_split_without_a_factor():
    assert nse_api.read_subject("Div/Entitlement In Alpha Ltd/Sub-Division Of Equity Shares") == ("split", None, None)


@pytest.mark.parametrize("subject, kind", [("Buy Back Of Shares", "buyback"), ("Rights Issue", "rights"), ("Scheme Of Demerger", "demerger"), ("Agm", "other"), (None, "other")])
def test_the_other_kinds_are_named_and_a_subject_with_nothing_to_read_is_other(subject, kind):
    assert nse_api.read_subject(subject)[0] == kind


@pytest.mark.parametrize("job", ["events/exchange.py", "corporate_actions/__init__.py", "feeds/__init__.py", "results/__init__.py", "shareholding/__init__.py", "surveillance/__init__.py"])
def test_no_nse_api_job_names_the_host_the_policy_or_a_field_of_the_answer(job):
    text = (JOBS / job).read_text()
    for word in ("nseindia", "NSE_POLICY", "nse_policy", "sm_isin", "an_dt", "exDate", "recDate", "fiidiiTradeReact", "qe_Date", "toDate", "broadCastDate", "creation_Date",
                 "pr_and_prgrp", "public_val", "submissionDate", "reportASM", "reportGSM", "asmSurvIndicator", "gsmStage", "totalCount"):
        assert word not in text, f"{job} names {word}"


def test_the_shared_nse_policy_module_is_gone():
    assert not (JOBS.parent / "sources" / "nse_policy.py").exists()
    assert not [p for p in JOBS.rglob("*.py") if "nse_policy" in p.read_text()]


# ---- the results indexes, shareholding and surveillance (#654) ----

def counting(inner):
    asked = []

    def wire(req):
        asked.append(req.url)
        return inner(req)

    return wire, asked


def test_the_old_results_index_gives_one_filing_a_stock_and_quarter_consolidated_first():
    rows = adapter(real_transport()).quarterly_results(date(2025, 1, 1), date(2025, 1, 31))
    assert {"TCS", "INFY"} <= {r["symbol"] for r in rows}
    assert len({(r["symbol"], r["period_end"]) for r in rows}) == len(rows)
    [tcs] = [r for r in rows if r["symbol"] == "TCS" and r["period_end"] == "2024-12-31"]
    assert set(tcs) == {"symbol", "period_end", "filed_on", "xbrl", "basis", "version", "audited"}
    assert (tcs["filed_on"], tcs["basis"], tcs["audited"]) == ("2025-01-09", "consolidated", "Audited")
    assert tcs["xbrl"].endswith("INDAS_117182_1341298_09012025093940.xml")


def test_the_old_index_is_asked_for_the_whole_market_by_date_range():
    wire, asked = counting(lambda req: Response(200, b"[]"))
    assert adapter(wire).quarterly_results(date(2025, 1, 1), date(2025, 1, 31)) == []
    assert asked == ["https://www.nseindia.in/api/corporates-financial-results?index=equities&period=Quarterly&from_date=01-01-2025&to_date=31-01-2025"]


def test_the_integrated_filing_is_asked_for_the_whole_market_and_follows_the_pages():
    rows = [{"symbol": f"S{i}", "type": "Integrated Filing- Financial", "qe_Date": "30-SEP-2026", "creation_Date": "01-Nov-2026 10:00:00", "xbrl": f"https://x.test/{i}.xml",
             "consolidated": "Consolidated", "type_Sub": "New"} for i in range(45)]

    def wire(req):
        page = int(req.url.rpartition("page=")[2]) if "page=" in req.url else 1
        return Response(200, json.dumps({"data": rows[(page - 1) * 20:page * 20], "totalCount": 45}).encode())

    wire, asked = counting(wire)
    got = adapter(wire).integrated_filings(date(2026, 11, 1), date(2026, 11, 7))
    assert {r["symbol"] for r in got} == {f"S{i}" for i in range(45)}
    assert asked[0] == "https://www.nseindia.in/api/integrated-filing-results?index=equities&from_date=01-11-2026&to_date=07-11-2026&period_ended=all"
    assert asked[1:] == [asked[0] + "&page=2", asked[0] + "&page=3"] and not any("symbol=" in u for u in asked)


def test_a_filing_with_no_file_is_not_a_result():
    body = json.dumps({"data": [
        {"symbol": "AAA", "type": "Integrated Filing- Financial", "qe_Date": "30-SEP-2026", "creation_Date": "01-Nov-2026 10:00:00", "xbrl": "https://x.test/a.xml", "consolidated": "Consolidated", "type_Sub": "New"},
        {"symbol": "BBB", "type": "Integrated Filing- Financial", "qe_Date": "30-SEP-2026", "creation_Date": "01-Nov-2026 10:00:00", "xbrl": "https://x.test/-"},
        {"symbol": "CCC", "type": "Integrated Filing- Governance", "qe_Date": "30-SEP-2026", "creation_Date": "01-Nov-2026 10:00:00", "xbrl": "https://x.test/c.xml"}], "totalCount": 3}).encode()
    assert [r["symbol"] for r in nse_api.result_filings("integrated", [body])] == ["AAA"]


def test_the_newest_filing_of_a_basis_wins_and_consolidated_beats_standalone_across_answers():
    def r(symbol, basis, created, xbrl):
        return {"symbol": symbol, "type": "Integrated Filing- Financial", "qe_Date": "30-JUN-2026", "creation_Date": created, "xbrl": xbrl, "consolidated": basis, "type_Sub": "New"}

    first = json.dumps({"data": [r("AAA", "Consolidated", "01-Aug-2026 10:00:00", "https://x.test/old.xml")]}).encode()
    second = json.dumps({"data": [r("AAA", "Consolidated", "09-Aug-2026 10:00:00", "https://x.test/new.xml"), r("AAA", "Standalone", "20-Aug-2026 10:00:00", "https://x.test/alone.xml")]}).encode()
    [pick] = nse_api.result_filings("integrated", [first, second])
    assert pick["xbrl"].endswith("new.xml") and pick["basis"] == "consolidated" and pick["filed_on"] == "2026-08-09"


@pytest.mark.parametrize("index, body", [("old", b"<html>"), ("old", b'{"a": 1}'), ("old", b"[1]"), ("integrated", b'{"data": 5}'), ("integrated", b'["x"]'), ("integrated", b"nope")])
def test_a_results_answer_in_a_shape_the_adapter_does_not_know_is_changed(index, body):
    assert isinstance(nse_api.result_filings(index, [body]), Changed)


def test_an_empty_results_answer_is_no_filings_not_a_change():
    assert nse_api.result_filings("old", [b"[]", b"null"]) == [] and nse_api.result_filings("integrated", [b'{"data": []}']) == []


def test_the_results_files_are_asked_with_the_browser_headers_and_a_pace_of_ten_a_second():
    assert nse_api.FILE_POLICY.min_interval == 0.1 and nse_api.FILE_POLICY.headers == nse_api.POLICY.headers
    assert nse_api.FILE_POLICY.reject(Response(200, b"<html>denied</html>")) is None and nse_api.FILE_POLICY.reject(Response(200, b"plain")) is not None


def test_the_results_items_are_a_month_of_the_old_index_and_a_week_of_the_integrated_one():
    old = list(nse_api.result_items(Window("2024-12-03", "2026-12-03")))
    assert len(old) == 51 and old[0].url.endswith("from_date=05-10-2020&to_date=31-10-2020") and old[-1].url.endswith("from_date=01-12-2024&to_date=31-12-2024")
    week = list(nse_api.filing_items(Window("2026-11-28", "2026-12-12")))
    assert [(i.url.split("from_date=")[1].split("&period")[0], i.day) for i in week] == [("28-11-2026&to_date=04-12-2026", "2026-12-04"), ("05-12-2026&to_date=11-12-2026", "2026-12-11"), ("12-12-2026&to_date=12-12-2026", "2026-12-12")]
    assert not any("symbol=" in i.url for i in week)
    assert [i.day for i in nse_api.filing_items(Window("2012-01-01", "2025-01-03"))] == ["2025-01-03"]  # never before the integrated filing begins
    assert nse_api.RESULTS_FIRST_DAY == "2012-01-01" and nse_api.OLD_INDEX_LAST_DAY == "2024-12-31" and nse_api.INTEGRATED_FIRST_DAY == "2025-01-01"


def test_the_pages_after_the_first_are_asked_only_when_the_answer_says_it_holds_more():
    class Raw:
        def __init__(self, url, body):
            self.url, self.body = url, body

    more = Raw("https://h.test/if?a=1", json.dumps({"data": [{}] * 20, "totalCount": 50}).encode())
    whole = Raw("https://h.test/if?a=2", json.dumps({"data": [{}] * 20, "totalCount": 20}).encode())
    junk = Raw("https://h.test/if?a=3", b"nope")
    items = list(nse_api.filing_page_items({"if": [more, whole, junk]}, Window("2026-01-01", "2026-12-03")))
    assert [i.url for i in items] == ["https://h.test/if?a=1&page=2", "https://h.test/if?a=1&page=3"] and {i.day for i in items} == {"2026-12-03"}


# shareholding: hand-built answers in the shape the Job parsed (the recordings hold none)

def holding(symbol="AAA", date="30-SEP-2026", promoter="52.5", public="47.5", filed="15-OCT-2026", **more):
    return {"symbol": symbol, "name": f"{symbol} Ltd", "date": date, "pr_and_prgrp": promoter, "public_val": public, "employeeTrusts": "0", "submissionDate": filed, "revisedData": None, **more}


def test_a_shareholding_filing_is_a_typed_row_with_its_quarter_shares_and_filing_day():
    [row] = nse_api.holding_rows(json.dumps({"data": [holding(symbol=" aaa ")]}).encode())
    assert row == {"symbol": "AAA", "date": date(2026, 9, 30), "promoter_pct": 52.5, "public_pct": 47.5, "filed_on": date(2026, 10, 15)}


def test_a_shareholding_answer_may_be_a_bare_list_and_unreadable_rows_are_left_out():
    rows = nse_api.holding_rows(json.dumps([holding(), holding("BBB", date="never"), holding("CCC", promoter="140"), {"symbol": 5}, "x", holding("DDD", public="-", filed="")]).encode())
    assert [(r["symbol"], r["public_pct"], r["filed_on"]) for r in rows] == [("AAA", 47.5, date(2026, 10, 15)), ("DDD", None, None)]


def test_shareholding_is_asked_a_year_at_a_time_through_the_adapter():
    wire, asked = counting(lambda req: Response(200, json.dumps({"data": [holding()]}).encode()))
    [row] = adapter(wire).holdings(date(2025, 12, 8), date(2026, 12, 7))
    assert row["symbol"] == "AAA"
    assert asked == ["https://www.nseindia.in/api/corporate-share-holdings-master?index=equities&from_date=08-12-2025&to_date=07-12-2026"]


def test_the_shareholding_items_are_three_windows_of_a_year_ending_on_the_run_day():
    items = list(nse_api.holding_items(Window("2026-12-07", "2026-12-07")))
    assert [i.url.split("?")[1] for i in items] == ["index=equities&from_date=09-12-2023&to_date=07-12-2024", "index=equities&from_date=08-12-2024&to_date=07-12-2025",
                                                   "index=equities&from_date=08-12-2025&to_date=07-12-2026"]
    assert len(items) == 3 and {i.day for i in items} == {"2026-12-07"} and items[-1].url.endswith("to_date=07-12-2026")


@pytest.mark.parametrize("body", [b"<html>", b"5", b'"x"', b'{"data": 5}'])
def test_a_shareholding_answer_in_an_unknown_shape_is_changed(body):
    assert isinstance(nse_api.holding_rows(body), Changed)


# surveillance: hand-built ASM and GSM answers (the recordings hold none)

ASM = {"longterm": {"data": [{"srNo": 1, "symbol": "AAA", "asmSurvIndicator": "LT ASM Stage I"}, {"srNo": 2, "symbol": "BBB", "asmSurvIndicator": "LT ASM Stage II"}]},
       "shortterm": {"data": [{"srNo": 1, "symbol": "AAA", "asmSurvIndicator": "ST ASM Stage I"}, {"srNo": 2, "symbol": " ccc ", "asmSurvIndicator": ""}]}}
GSM = {"data": [{"srNo": 1, "symbol": "DDD", "companyName": "Delta Ltd", "survIndicator": "VI"}, {"symbol": "EEE", "gsmStage": "II"}]}


def test_the_asm_list_reads_every_stock_in_both_terms_with_its_stage_and_the_gsm_list_reads_flat():
    assert nse_api.surveillance_rows(json.dumps(ASM).encode()) == [("AAA", "LT ASM Stage I"), ("BBB", "LT ASM Stage II"), ("AAA", "ST ASM Stage I"), ("CCC", "")]
    assert nse_api.surveillance_rows(json.dumps(GSM).encode()) == [("DDD", "VI"), ("EEE", "II")]


def test_each_list_is_asked_at_its_own_address_with_the_slow_down_stop():
    wire, asked = counting(lambda req: Response(200, json.dumps(ASM).encode()))
    api = adapter(wire)
    assert [s for s, _ in api.asm()][:2] == ["AAA", "BBB"] and api.gsm()
    assert asked == ["https://www.nseindia.in/api/reportASM", "https://www.nseindia.in/api/reportGSM"]
    assert [i.url for i in nse_api.asm_items(Window("2026-12-04", "2026-12-04"))] == asked[:1] and nse_api.HALT_POLICY.halt == (429,)


def test_a_surveillance_answer_that_is_not_json_is_changed_and_an_empty_one_names_nobody():
    assert isinstance(nse_api.surveillance_rows(b"<html>"), Changed)
    assert nse_api.surveillance_rows(b'{"data": []}') == [] and nse_api.surveillance_rows(b"null") == []
