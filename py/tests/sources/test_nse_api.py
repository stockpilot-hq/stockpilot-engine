"""The NSE JSON API adapter (#653): corporate announcements, corporate actions and the FII/DII flows, read through the outbound call with the replay
transport over the recorded bundles. Rows, a refusal as Refused, an answer that is not JSON or not the known shape as Changed, and the free-text
subject parsing (misspelt dividend amounts, split and bonus wordings). No network."""
import json
from datetime import date
from pathlib import Path

import pytest
from helpers import REAL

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


@pytest.mark.parametrize("job", ["events/exchange.py", "corporate_actions/__init__.py", "feeds/__init__.py"])
def test_no_nse_api_job_names_the_host_the_policy_or_a_field_of_the_answer(job):
    text = (JOBS / job).read_text()
    for word in ("nseindia", "NSE_POLICY", "nse_policy", "sm_isin", "an_dt", "exDate", "recDate", "fiidiiTradeReact"):
        assert word not in text, f"{job} names {word}"


def test_the_shared_nse_policy_module_is_gone():
    assert not (JOBS.parent / "sources" / "nse_policy.py").exists()
    assert not [p for p in JOBS.rglob("*.py") if "nse_policy" in p.read_text()]
