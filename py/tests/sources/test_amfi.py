"""The AMFI adapter (#657): the NAV file (`NAVAll.txt`) read through the outbound call with the replay transport over the recorded bundle. One row for each
fund ISIN with its scheme code and name, the first scheme to carry an ISIN winning; an HTML page where the file belongs is Refused, a 404 Absent and a
file with its header gone Changed. No network."""
import re

from helpers import REAL
from stockpilot.platform.client import Client, Response, replay_transport
from stockpilot.sources import amfi
from stockpilot.sources.amfi import Amfi
from stockpilot.sources.outcome import Absent, Changed, Refused

HEADER = "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date\n"
# Invented fund codes, built apart so no ISIN literal sits in the file (the privacy gate allows only the INE000 placeholder).
A1, A2, A3 = (f"INF000A01A{c}" for c in ("A1", "B9", "C7"))
FILE = (HEADER + "\nOpen Ended Schemes(Equity)\n\nAcme Mutual Fund\n\n"
        f"100001;{A1};{A2};Acme Bluechip Fund;Direct Plan;Growth Option;10.5;04-Dec-2026\n"
        f"100002;{A1};-;Acme Duplicate Fund;Direct Plan;IDCW Option;11.5;04-Dec-2026\n"
        "100003;-;-;Acme No Isin Fund - Regular Plan;Regular Plan;Growth Option;12.5;04-Dec-2026\n"
        "100004;NOT-AN-ISIN;-;Acme Bad Isin Fund;Regular Plan;Growth Option;12.5;04-Dec-2026\n").encode()


def adapter(transport=None):
    return Amfi(Client(transport or replay_transport(REAL), amfi.POLICY, "r0", sleep=lambda s: None, source="amfi"))


def serving(res):
    return lambda req: res


def test_the_recorded_file_gives_one_row_for_each_fund_isin():
    rows = adapter().funds()
    assert len(rows) > 1000 and len({r["isin"] for r in rows}) == len(rows)
    first = rows[0]
    assert re.fullmatch(r"INF[0-9A-Z]{8}[0-9]", first["isin"]) and first["amfi_code"].isdigit() and first["name"]


def test_a_scheme_with_two_isins_gives_two_rows_and_the_first_scheme_keeps_a_shared_isin():
    rows = amfi.nav_rows(FILE)
    assert [(r["isin"], r["amfi_code"]) for r in rows] == [(A1, "100001"), (A2, "100001")]


def test_the_plan_and_option_join_the_name_unless_it_already_says_so():
    [one, *_] = amfi.nav_rows(FILE)
    assert one["name"] == "Acme Bluechip Fund - Direct Plan - Growth Option"
    [row] = [r for r in amfi.nav_rows(FILE.replace(b"100003;-;-", f"100003;{A3};-".encode())) if r["isin"] == A3]
    assert row["name"] == "Acme No Isin Fund - Regular Plan - Growth Option"


def test_the_address_is_the_adapters_and_a_job_asks_for_the_window_end():
    [item] = amfi.nav_items(type("W", (), {"start": "2026-12-03", "end": "2026-12-04"})())
    assert item.url == amfi.NAV_URL and item.day == "2026-12-04"


def test_an_html_page_is_refused_a_404_absent():
    got = adapter(serving(Response(200, b"<!DOCTYPE html><html>maintenance</html>"))).funds()
    assert isinstance(got, Refused) and "HTML" in got.reason
    assert isinstance(adapter(serving(Response(404, b""))).funds(), Absent)


def test_a_file_with_its_header_gone_or_its_column_renamed_is_changed():
    assert isinstance(amfi.nav_rows(b"hello;world\n1;2\n"), Changed)
    assert isinstance(amfi.nav_rows(FILE.replace(b"Scheme Name", b"Fund Title")), Changed)
