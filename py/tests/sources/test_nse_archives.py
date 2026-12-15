"""The NSE archives adapter (#651): bhavcopy (new and legacy), delivery, indices and the master lists, read through the outbound call
with the replay transport over the recorded bundles. Rows, a holiday read as Absent, a refusal as Refused, a reshaped file as Changed. No network."""
import io
import zipfile
from datetime import date, datetime, timedelta, timezone

import pytest
from helpers import REAL

from stockpilot.platform.client import Client, Request, Response, replay_transport
from stockpilot.platform.job import Window
from stockpilot.sources import nse_archives
from stockpilot.sources.nse_archives import NseArchives
from stockpilot.sources.outcome import Absent, Changed, Refused

IST = timezone(timedelta(hours=5, minutes=30))
LATER = datetime(2026, 12, 15, 21, 0, tzinfo=IST)  # an evening after every recorded day


def adapter(transport=None, now=LATER):
    client = Client(transport or replay_transport(REAL), nse_archives.POLICY, "r0", sleep=lambda s: None, source="nse_archives")
    return NseArchives(client, now=lambda: now)


def tamper(change, only):
    """The replay transport, except that an answer whose address holds `only` goes through `change(response)`."""
    real = replay_transport(REAL)

    def send(req: Request) -> Response:
        res = real(req)
        return change(res) if only in req.url else res

    return send


def rezip(res: Response, edit) -> Response:
    with zipfile.ZipFile(io.BytesIO(res.body)) as z:
        name = z.namelist()[0]
        text = edit(z.read(name).decode("utf-8-sig"))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr(name, text)
    return Response(res.status, out.getvalue(), res.headers)


def test_the_new_bhavcopy_gives_typed_rows_tagged_with_their_exchange():
    rows = adapter().bhavcopy(date(2026, 12, 3))
    [sbin] = [r for r in rows if r["symbol"] == "SBIN" and r["series"] == "EQ"]
    assert (sbin["open"], sbin["high"], sbin["low"], sbin["close"], sbin["prev_close"]) == (1134.0, 1137.2, 1113.0, 1116.0, 1133.5)
    assert sbin["exchange"] == "NSE" and sbin["date"] == "2026-12-03" and sbin["isin"].startswith("INE")


def test_the_legacy_bhavcopy_before_the_cutover_gives_the_same_row_shape():
    new = adapter().bhavcopy(date(2024, 7, 8))
    old = adapter().bhavcopy(date(2024, 7, 5))
    assert set(old[0]) == set(new[0]) and old[0]["date"] == "2024-07-05"


def test_the_cutover_picks_the_address_not_the_caller():
    assert nse_archives.bhavcopy_url(date(2024, 7, 8)).endswith("BhavCopy_NSE_CM_0_0_0_20240708_F_0000.csv.zip")
    assert nse_archives.bhavcopy_url(date(2024, 7, 5)).endswith("/content/historical/EQUITIES/2024/JUL/cm05JUL2024bhav.csv.zip")


def test_delivery_is_keyed_by_symbol_series_and_day():
    got = adapter().delivery(date(2026, 12, 3))
    assert got[("SBIN", "EQ", "2026-12-03")] == (4465483, 48.59)


def test_a_day_before_delivery_files_exist_is_absent_without_asking():
    seen = []
    got = adapter(lambda req: seen.append(req.url) or Response(404, b"")).delivery(date(2019, 8, 22))
    assert isinstance(got, Absent) and seen == []


def test_a_spreadsheet_where_the_delivery_csv_belongs_is_absent():
    got = adapter().delivery(date(2022, 8, 8))
    assert isinstance(got, Absent) and "spreadsheet" in got.reason


def test_a_holiday_is_absent_for_every_read():
    a = adapter()
    holiday = date(2025, 8, 15)  # Independence Day
    assert all(isinstance(got, Absent) for got in (a.bhavcopy(holiday), a.delivery(holiday), a.indices(holiday)))


def test_a_weekend_is_absent_without_asking():
    seen = []
    a = adapter(lambda req: seen.append(req.url) or Response(404, b""))
    assert all(isinstance(got, Absent) and "weekend" in got.reason for got in (a.bhavcopy(date(2026, 12, 5)), a.delivery(date(2026, 12, 6)), a.indices(date(2026, 12, 5))))
    assert seen == []


def test_today_before_the_evening_is_absent_without_asking_and_after_it_is_asked():
    seen = []
    morning = datetime(2026, 12, 15, 8, 45, tzinfo=IST)
    a = adapter(lambda req: seen.append(req.url) or Response(404, b""), now=morning)
    got = a.bhavcopy(date(2026, 12, 15))
    assert isinstance(got, Absent) and "evening" in got.reason and seen == []
    assert isinstance(a.bhavcopy(date(2026, 12, 14)), Absent) and len(seen) == 1  # yesterday is asked (the stand-in says 404)
    evening = adapter(lambda req: seen.append(req.url) or Response(404, b""), now=datetime(2026, 12, 15, 19, 30, tzinfo=IST))
    evening.bhavcopy(date(2026, 12, 15))
    assert len(seen) == 2


def test_an_html_page_where_a_file_belongs_is_refused_after_the_retries():
    seen = []

    def page(res):
        seen.append(1)
        return Response(200, b"<!DOCTYPE html><html>maintenance</html>")

    got = adapter(tamper(page, "20261203")).bhavcopy(date(2026, 12, 3))
    assert isinstance(got, Refused) and "HTML" in got.reason and len(seen) == nse_archives.POLICY.retries


def test_an_http_refusal_is_refused_with_its_status():
    got = adapter(tamper(lambda res: Response(403, b"denied"), "20261203")).bhavcopy(date(2026, 12, 3))
    assert isinstance(got, Refused) and "403" in got.reason


def test_a_reshaped_bhavcopy_is_changed_and_names_what():
    reshaped = tamper(lambda res: rezip(res, lambda t: t.replace("TckrSymb", "Ticker")), "20261203")
    got = adapter(reshaped).bhavcopy(date(2026, 12, 3))
    assert isinstance(got, Changed) and "TckrSymb" in got.what


def test_a_reshaped_legacy_bhavcopy_and_delivery_and_indices_are_changed():
    assert isinstance(adapter(tamper(lambda r: Response(200, b"not a zip"), "05JUL2024")).bhavcopy(date(2024, 7, 5)), Changed)
    assert isinstance(adapter(tamper(lambda r: Response(200, r.body.replace(b"DELIV_QTY", b"DELIVERED")), "sec_bhavdata")).delivery(date(2026, 12, 3)), Changed)
    assert isinstance(adapter(tamper(lambda r: Response(200, r.body.replace(b"Closing Index Value", b"Close")), "ind_close_all")).indices(date(2026, 12, 3)), Changed)


def test_the_indices_file_is_read_from_the_dot_in_host():
    rows = adapter().indices(date(2026, 12, 3))
    nifty = next(r for r in rows if r["index"] == "Nifty 50")
    assert nifty["date"] == "2026-12-03" and nifty["close"] > 0 and nifty["low"] <= nifty["close"] <= nifty["high"]
    assert ".nseindia.in/" in nse_archives.indices_url(date(2026, 12, 3))


def test_the_master_lists_give_listed_stocks_and_industries():
    a = adapter()
    main, sme, industry = a.equity_list(), a.sme_list(), a.industry_list()
    sbin = next(r for r in main if r["symbol"] == "SBIN")
    assert sbin["board"] == "main" and sbin["isin"].startswith("INE") and sbin["listed_on"] is not None
    assert sme and all(r["board"] == "sme" for r in sme)
    assert industry[sbin["isin"]]


def test_a_reshaped_master_list_is_changed():
    got = adapter(tamper(lambda r: Response(200, r.body.replace(b"ISIN NUMBER", b"ISIN")), "EQUITY_L")).equity_list()
    assert isinstance(got, Changed) and "ISIN NUMBER" in got.what


def test_the_items_a_job_asks_for_skip_weekends_and_days_before_a_file_exists():
    window = Window("2024-07-04", "2024-07-09")
    urls = {i.day: i.url for i in nse_archives.bhavcopy_items(window)}
    assert sorted(urls) == ["2024-07-04", "2024-07-05", "2024-07-08", "2024-07-09"]
    assert "historical" in urls["2024-07-05"] and "BhavCopy_NSE" in urls["2024-07-08"]
    assert [i.day for i in nse_archives.delivery_items(Window("2019-08-21", "2019-08-23"))] == ["2019-08-23"]
    assert [i.day for i in nse_archives.indices_items(Window("2026-12-03", "2026-12-07"))] == ["2026-12-03", "2026-12-04", "2026-12-07"]


def test_a_job_does_not_ask_for_today_before_the_evening():
    morning = datetime(2026, 12, 15, 8, 45, tzinfo=IST)
    assert [i.day for i in nse_archives.bhavcopy_items(Window("2026-12-14", "2026-12-15"), now=morning)] == ["2026-12-14"]
    assert [i.day for i in nse_archives.bhavcopy_items(Window("2026-12-14", "2026-12-15"), now=LATER)] == ["2026-12-14", "2026-12-15"]


@pytest.mark.parametrize("job", ["prices_nse", "master", "indices"])
def test_no_job_names_an_nse_archive_host_or_cutover(job):
    from pathlib import Path

    text = (Path(__file__).parents[2] / "stockpilot" / "jobs" / job / "__init__.py").read_text()
    for word in ("nseindia", "NEW_FORMAT_FROM =", "DELIVERY_FROM =", "2019, 8, 23", "2019-08-23", "1994-11-03", "/content/", "sec_bhavdata"):
        assert word not in text, f"{job} names {word}"
