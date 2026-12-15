"""The BSE adapter (ADR 0030): the daily bhavcopy (the legacy zip before 2024-07-08, the UDiFF csv from it), the master read of the UDiFF file and the
announcements feed. It owns the addresses, the cutover, the weekend and not-yet rules, the holiday stub (BSE answers a day with no file with status 200 and an
HTML page: `Absent` for every read), the legacy file's lack of ISINs and the parsing of every field, and answers typed rows or `Absent`, `Refused(reason)`
or `Changed(what)`.

A legacy row has no ISIN and no ticker: its scrip code stands in as the symbol and `isin` is None, and the Job places it through the master list's
`bse_code`. Two ways in, as for the NSE archives: `Bse` reads through the outbound call (a `Client`), and the module's `*_items`, `*_rows` and POLICY serve a
Job on the platform, whose runner fetches the files into the raw layer and parses what it kept."""
from __future__ import annotations

import csv
import io
import re
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from stockpilot.platform.client import Client, Missing
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Item, Policy, Window
from stockpilot.platform.price_reader import BSE_GROUPS
from stockpilot.sources.outcome import (
    Absent,
    Changed,
    Refused,
    guarded,
    html_page,
    number,
)

SOURCE = "bse"
BASE = "https://www.bseindia.com"
FILES = f"{BASE}/download/BhavCopy/Equity"
FEED_URL = f"{BASE}/data/xml/announcements.xml"
UDIFF_FROM = date(2024, 7, 8)  # the first day BSE publishes the UDiFF file; every earlier day is the legacy zip
FIRST_DAY = "2006-03-01"  # the earliest day the recordings show BSE answering with a file (earlier days are the stub page)
MASTER_DAYS = 30  # the master read takes the union of this many days: a stock that did not trade is missing from a day's file
IST = timezone(timedelta(hours=5, minutes=30))
FEED_TIME = "%d-%b-%Y %H:%M:%S"  # the feed's pubDate as recorded (an RFC 2822 date is read too)


def _stub(res) -> str | None:
    return "no BSE file that day (an HTML page)" if html_page(res) else None


POLICY = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5, absent=_stub, system="bse")
FEED_POLICY = replace(POLICY, min_interval=1.0)


# addresses

def price_url(d: date) -> str:
    return f"{FILES}/BhavCopy_BSE_CM_0_0_0_{d:%Y%m%d}_F_0000.CSV" if d >= UDIFF_FROM else f"{FILES}/EQ{d:%d%m%y}_CSV.ZIP"


def master_url(d: date) -> str:
    return f"{FILES}/BhavCopy_BSE_CM_0_0_0_{d:%Y%m%d}_F_0000.CSV"


# when a day's file can exist

def _now() -> datetime:
    return datetime.now(IST)


def _no_file_that_day(d: date, now: datetime, floor: date | None = None) -> Absent | None:
    if d.weekday() >= 5:
        return Absent("weekend: the exchange does not trade")
    if d > now.astimezone(IST).date():
        return Absent("not published yet: a day after today")
    if floor and d < floor:
        return Absent(f"no such file before {floor.isoformat()}")
    return None


def price_items(window: Window, now: datetime | None = None) -> Iterator[Item]:
    """The files of a window a Job asks for: no weekends and no day after today."""
    now = now or _now()
    for day in window.days():
        d = date.fromisoformat(day)
        if not _no_file_that_day(d, now, date.fromisoformat(FIRST_DAY)):
            yield Item(price_url(d), day)


def master_items(window: Window) -> Iterator[Item]:
    """The UDiFF files of the master read: the window's last `MASTER_DAYS` days, weekdays from the cutover on (an older file has no ISIN)."""
    end = date.fromisoformat(window.end)
    for back in range(MASTER_DAYS):
        d = end - timedelta(days=back)
        if d.weekday() < 5 and d >= UDIFF_FROM:
            yield Item(master_url(d), d.isoformat())


def feed_items(window: Window) -> list[Item]:
    return [Item(FEED_URL, window.end)]


# parsing: a file's bytes in, rows or Changed (or Absent) out

class PriceRows(list):
    """A day's price rows, and how many rows the file had that were left out for a close outside the day's range (a bad print: counted, not fatal)."""

    bad = 0


def _int(text):
    return int(float(text))


def _file(body: bytes) -> tuple[bool, csv.DictReader]:
    """(legacy, rows): the legacy zip's csv or the UDiFF csv, its headers stripped."""
    if body[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(body)) as z:
            text = z.read(z.namelist()[0]).decode("utf-8-sig", errors="replace")
        legacy = True
    else:
        text, legacy = body.decode("utf-8-sig", errors="replace"), False
    reader = csv.DictReader(io.StringIO(text))
    reader.fieldnames = [f.strip() for f in reader.fieldnames or []]
    return legacy, reader


def _price_rows(body: bytes, day: str) -> PriceRows:
    out = PriceRows()
    legacy, reader = _file(body)
    if not legacy and "FinInstrmTp" not in (reader.fieldnames or []):
        raise ValueError("not a BSE price file")
    for r in reader:
        group = ((r["SC_GROUP"] if legacy else r["SctySrs"]) or "").strip()
        if group not in BSE_GROUPS or (not legacy and (r["FinInstrmTp"] or "").strip() != "STK"):
            continue
        keys = ("OPEN", "HIGH", "LOW", "CLOSE") if legacy else ("OpnPric", "HghPric", "LwPric", "ClsPric")
        o, h, lo, c = (number(r[k]) for k in keys)
        if None in (o, h, lo, c) or c <= 0:
            continue
        if not lo <= c <= h:
            out.bad += 1
            continue
        if legacy:
            code = (r["SC_CODE"] or "").strip()
            if not code:
                continue
            row = {"isin": None, "symbol": code, "date": day, "prev_close": number(r["PREVCLOSE"]), "volume": number(r["NO_OF_SHRS"], _int),
                   "turnover": number(r["NET_TURNOV"]), "trades": number(r["NO_TRADES"], int)}
        else:
            row = {"isin": (r["ISIN"] or "").strip() or None, "symbol": r["TckrSymb"].strip(), "date": r["TradDt"].strip(), "prev_close": number(r["PrvsClsgPric"]),
                   "volume": number(r["TtlTradgVol"], _int), "turnover": number(r["TtlTrfVal"]), "trades": number(r["TtlNbOfTxsExctd"], int)}
        out.append({**row, "series": group, "open": o, "high": h, "low": lo, "close": c, "delivery_qty": None, "delivery_pct": None, "exchange": "BSE"})
    return out


def price_rows(body: bytes, day: str) -> PriceRows | Absent | Changed:
    """One day's BSE file as price rows tagged `BSE`: stock groups only (not bonds, funds or government securities)."""
    if body[:5].lower() in (b"<!doc", b"<html"):
        return Absent("no BSE file that day (an HTML page)")
    return guarded("BSE bhavcopy", lambda: _price_rows(body, day))


def master_rows(body: bytes, day: str = "") -> list[dict] | Absent | Changed:
    """A day's UDiFF file as the master read wants it: each stock that has an ISIN, with its scrip code, ticker, group, name, close and day."""
    if body[:5].lower() in (b"<!doc", b"<html"):
        return Absent("no BSE file that day (an HTML page)")

    def read():
        legacy, reader = _file(body)
        if legacy:
            raise ValueError("the legacy file has no ISIN")
        return [{"code": r["FinInstrmId"], "symbol": r["TckrSymb"], "group": r["SctySrs"], "name": r["FinInstrmNm"], "close": float(r["ClsPric"]), "date": r["TradDt"],
                 "isin": r["ISIN"]} for r in reader if r["FinInstrmTp"] == "STK" and r["ISIN"]]

    return guarded("BSE master file", read)


TITLE = re.compile(r"^(?P<company>.+?)\s+-\s+(?P<code>\d{5,6})\s+-\s+(?P<subject>.+)$", re.DOTALL)
TITLE_BARE = re.compile(r"^(?P<company>.+?)\s*\((?P<code>\d{5,6})\)$", re.DOTALL)  # what the feed gives today: no subject, so nothing classifies


def _published(text: str | None) -> datetime | None:
    text = (text or "").strip()
    try:
        return parsedate_to_datetime(text).astimezone(IST)
    except (TypeError, ValueError):
        pass
    try:
        return datetime.strptime(text, FEED_TIME).replace(tzinfo=IST)
    except ValueError:
        return None


def announcement_rows(body: bytes) -> list[dict] | Absent | Changed:
    """The feed's items: company, scrip code, subject ('' when the title names none), link, description and the time it was published (IST)."""
    if body[:5].lower() in (b"<!doc", b"<html"):
        return Absent("no BSE feed (an HTML page)")
    if b"<rss" not in body[:2000].lower():
        return Changed("announcements: not an RSS feed")

    def read():
        rows = []
        for item in ET.fromstring(body).iter("item"):
            title = (item.findtext("title") or "").strip()
            m = TITLE.match(title) or TITLE_BARE.match(title)
            code = m["code"] if m else (item.findtext("scripcode") or "").strip()
            rows.append({"company": m["company"].strip() if m else title, "code": code, "subject": (m.groupdict().get("subject") or "").strip() if m else "",
                         "link": (item.findtext("link") or "").strip(), "description": item.findtext("description") or "",
                         "published_at": _published(item.findtext("pubDate"))})
        if rows and all(r["published_at"] is None for r in rows):
            return Changed("announcements: no item has a readable time")
        return rows

    try:
        return guarded("announcements", read)
    except ET.ParseError as e:
        return Changed(f"announcements: not XML ({e})")


# the adapter over the outbound call

class Bse:
    """Reads BSE through one outbound call. Every read answers rows or `Absent`, `Refused(reason)`, `Changed(what)`; a recording missing from a replay
    still raises (`ReplayMiss`): the test is wrong, not the source."""

    def __init__(self, client: Client, now: Callable[[], datetime] = _now):
        self.client, self.now = client, now

    def _read(self, url: str, parse: Callable[[bytes, str], object], day: str = ""):
        try:
            res = self.client.get(url)
        except Missing as e:
            return Absent(str(e))
        except RefusedCall as e:
            return Refused(str(e))
        return parse(res.body, day)

    def _on(self, d: date, url: Callable[[date], str], parse, floor: date | None = None):
        return _no_file_that_day(d, self.now(), floor) or self._read(url(d), parse, d.isoformat())

    def prices(self, d: date) -> PriceRows | Absent | Refused | Changed:
        return self._on(d, price_url, price_rows, date.fromisoformat(FIRST_DAY))

    def master_day(self, d: date) -> list[dict] | Absent | Refused | Changed:
        return self._on(d, master_url, master_rows, UDIFF_FROM)

    def announcements(self) -> list[dict] | Absent | Refused | Changed:
        return self._read(FEED_URL, lambda body, _: announcement_rows(body))
