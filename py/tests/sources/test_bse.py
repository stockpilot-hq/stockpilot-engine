"""The BSE adapter (#652): bhavcopy (the legacy zip before 2024-07-08, the UDiFF csv from it), the master read of the UDiFF file and the announcements
feed, read through the outbound call with the replay transport over the recorded bundles. Rows, the holiday stub read as Absent for every read, a refusal
as Refused, a reshaped file as Changed. No network."""
import io
import re
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from helpers import REAL

from stockpilot.platform.client import Client, Request, Response, replay_transport
from stockpilot.platform.job import Window
from stockpilot.sources import bse
from stockpilot.sources.bse import Bse
from stockpilot.sources.outcome import Absent, Changed, Refused

IST = timezone(timedelta(hours=5, minutes=30))
LATER = datetime(2026, 12, 15, 21, 0, tzinfo=IST)  # after every recorded day
STUB_DAY = date(2026, 1, 26)  # a holiday: BSE answers 200 with an HTML page


def adapter(transport=None, now=LATER):
    client = Client(transport or replay_transport(REAL), bse.POLICY, "r0", sleep=lambda s: None, source="bse")
    return Bse(client, now=lambda: now)


def tamper(change, only):
    real = replay_transport(REAL)

    def send(req: Request) -> Response:
        res = real(req)
        return change(res) if only in req.url else res

    return send


def test_the_udiff_file_gives_typed_stock_rows_tagged_with_their_exchange():
    rows = adapter().prices(date(2026, 5, 13))
    [sbin] = [r for r in rows if r["symbol"] == "SBIN"]
    assert re.fullmatch(r"INE[0-9A-Z]{8}[0-9]", sbin["isin"])
    assert (sbin["series"], sbin["open"], sbin["high"], sbin["low"], sbin["close"], sbin["prev_close"]) == ("A", 976.05, 981.55, 961.2, 970.45, 974.7)
    assert (sbin["exchange"], sbin["date"], sbin["volume"], sbin["trades"]) == ("BSE", "2026-05-13", 1455616, 42422)


def test_the_legacy_zip_gives_rows_with_no_isin_and_the_scrip_code_as_their_symbol():
    rows = adapter().prices(date(2010, 6, 1))
    hdfc = next(r for r in rows if r["symbol"] == "500180")
    assert (hdfc["isin"], hdfc["series"], hdfc["close"], hdfc["date"], hdfc["exchange"]) == (None, "A", 1857.55, "2010-06-01", "BSE")
    assert set(hdfc) == set(adapter().prices(date(2026, 5, 13))[0])


def test_the_cutover_picks_the_address_not_the_caller():
    assert bse.price_url(date(2024, 7, 8)).endswith("/BhavCopy_BSE_CM_0_0_0_20240708_F_0000.CSV")
    assert bse.price_url(date(2024, 7, 5)).endswith("/EQ050724_CSV.ZIP")


def test_a_holiday_stub_is_absent_for_the_price_read_and_the_master_read():
    a = adapter()
    assert isinstance(a.prices(STUB_DAY), Absent)
    assert isinstance(a.master_day(STUB_DAY), Absent)
    assert isinstance(a.prices(date(2024, 1, 26)), Absent)  # the legacy address answers the same stub


def test_a_stub_where_the_announcements_feed_belongs_is_absent():
    got = adapter(lambda req: Response(200, b"<html><body>maintenance</body></html>")).announcements()
    assert isinstance(got, Absent)


def test_a_weekend_a_future_day_and_a_day_before_the_first_file_are_absent_without_asking():
    seen = []
    a = adapter(lambda req: seen.append(req.url) or Response(404, b""))
    assert all(isinstance(a.prices(d), Absent) for d in (date(2026, 12, 5), date(2026, 12, 16), date(2006, 2, 28)))
    assert seen == []


def test_a_refused_file_is_refused_not_absent():
    got = adapter(lambda req: Response(503, b"")).prices(date(2026, 5, 13))
    assert isinstance(got, Refused)


def test_a_reshaped_or_unreadable_file_is_changed():
    assert isinstance(adapter(tamper(lambda r: Response(200, r.body.replace(b"ClsPric", b"Close")), "20260513")).prices(date(2026, 5, 13)), Changed)
    assert isinstance(adapter(tamper(lambda r: Response(200, b"not a zip"), "EQ010610")).prices(date(2010, 6, 1)), Changed)
    assert isinstance(adapter(tamper(lambda r: Response(200, b"hello, world\n1,2\n"), "20260513")).prices(date(2026, 5, 13)), Changed)


def test_a_row_that_closes_outside_its_day_range_is_left_out_and_counted():
    def bad(r):
        return Response(200, r.body.replace(b"970.45,970.45,974.70", b"999.00,970.45,974.70"))

    rows = adapter(tamper(bad, "20260513")).prices(date(2026, 5, 13))
    assert rows.bad == 1 and all(r["symbol"] != "SBIN" for r in rows)


def test_only_stock_rows_in_a_stock_group_are_kept():
    body = (b"TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,PrvsClsgPric,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd\n"
            b"2026-05-13,2026-05-13,CM,BSE,STK,1,INE000A01011,ONE,A,N,1,2,1,2,1,5,10.0,3\n"
            b"2026-05-13,2026-05-13,CM,BSE,GS,2,IN0000000012,GSEC,A,N,1,2,1,2,1,5,10.0,3\n"
            b"2026-05-13,2026-05-13,CM,BSE,STK,3,INE000Z01019,SGB,F,N,1,2,1,2,1,5,10.0,3\n")
    assert [r["symbol"] for r in bse.price_rows(body, "2026-05-13")] == ["ONE"]


def test_the_master_read_gives_each_stock_with_its_scrip_code_group_and_isin():
    rows = adapter().master_day(date(2026, 5, 13))
    sbin = next(r for r in rows if r["symbol"] == "SBIN")
    assert (sbin["code"], sbin["isin"], sbin["group"], sbin["name"], sbin["close"], sbin["date"]) == ("500112", sbin["isin"], "A", "STATE BANK OF INDIA", 970.45, "2026-05-13")
    assert all(r["isin"] for r in rows)


def test_a_master_read_of_a_reshaped_file_is_changed():
    got = adapter(tamper(lambda r: Response(200, r.body.replace(b"FinInstrmId", b"Id")), "20260513")).master_day(date(2026, 5, 13))
    assert isinstance(got, Changed) and "FinInstrmId" in got.what


def test_the_announcements_feed_gives_one_row_per_item_with_its_scrip_code():
    rows = adapter().announcements()
    assert len(rows) == 11165
    first = rows[0]
    assert (first["company"], first["code"], first["subject"]) == ("Rose Merc Ltd", "512115", "")
    assert first["link"].endswith(".pdf") and first["published_at"].isoformat() == "2026-12-04T23:19:51+05:30"


def test_a_title_that_names_its_subject_is_split_and_a_feed_that_is_not_rss_is_changed():
    feed = (b'<rss><channel><item><title>Acme Ltd - 500001 - Outcome of Board Meeting</title><link>http://x/1</link>'
            b"<description>d</description><pubDate>Fri, 04 Dec 2026 10:00:00 +0530</pubDate></item></channel></rss>")
    [row] = bse.announcement_rows(feed)
    assert (row["company"], row["code"], row["subject"], row["published_at"].hour) == ("Acme Ltd", "500001", "Outcome of Board Meeting", 10)
    assert isinstance(bse.announcement_rows(b"<?xml version='1.0'?><feed></feed>"), Changed)
    assert isinstance(bse.announcement_rows(b"<html>login</html>"), Absent)


def test_the_items_a_job_asks_for_skip_weekends_and_days_before_the_first_file():
    urls = {i.day: i.url for i in bse.price_items(Window("2024-07-04", "2024-07-09"))}
    assert sorted(urls) == ["2024-07-04", "2024-07-05", "2024-07-08", "2024-07-09"]
    assert urls["2024-07-05"].endswith("EQ050724_CSV.ZIP") and urls["2024-07-08"].endswith("20240708_F_0000.CSV")


def test_the_master_items_are_the_last_thirty_days_of_udiff_files():
    items = list(bse.master_items(Window("2026-11-01", "2026-12-03")))
    assert items[0].day == "2026-12-03" and all(date.fromisoformat(i.day).weekday() < 5 for i in items)
    assert items[-1].day >= "2026-11-03" and all("BhavCopy_BSE_CM" in i.url for i in items)


def test_the_stub_page_is_absent_through_the_policy_for_a_job_on_the_platform():
    stub = SimpleNamespace(body=b"<html><body>not found</body></html>" + b" " * 40, status=200)
    assert bse.POLICY.absent(stub) and bse.FEED_POLICY.absent(stub)
    assert not bse.POLICY.absent(SimpleNamespace(body=b"PK\x03\x04...", status=200))


@pytest.mark.parametrize("job", ["prices_nse/__init__.py", "master/__init__.py", "events/exchange.py"])
def test_no_job_names_a_bse_host_or_cutover(job):
    text = (Path(__file__).parents[2] / "stockpilot" / "jobs" / job).read_text()
    for word in ("bseindia", "BSE_URL", "UDIFF_FROM", "2006-03-01", "BhavCopy_BSE", "announcements.xml"):
        assert word not in text, f"{job} names {word}"


def test_a_zip_with_the_legacy_columns_missing_is_changed():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("EQ.CSV", "SC_CODE,SC_NAME\n500001,X\n")
    assert isinstance(bse.price_rows(out.getvalue(), "2010-06-01"), Changed)
