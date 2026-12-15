"""The NSE archives adapter (ADR 0030): bhavcopy (the legacy zip before 2024-07-08, the UDiFF zip from it), the delivery file, the index closes and the
master lists, on both archive hosts. It owns the addresses, the cutover, the weekend, holiday and today-before-evening rules, the HTML-instead-of-file
check and the parsing of every field, and answers typed rows or `Absent`, `Refused(reason)` or `Changed(what)`.

Two ways in, one set of rules: `NseArchives` reads through the outbound call (a `Client`), and the module's `*_items` and `*_rows` serve a Job on the
platform, whose runner fetches the files into the raw layer and parses what it kept."""
from __future__ import annotations

import csv
import io
import zipfile
from collections.abc import Callable, Iterator
from datetime import date, datetime, time, timedelta, timezone

from stockpilot.platform.client import Client, Missing
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Item, Policy, Window
from stockpilot.sources.outcome import Absent, Changed, Refused

SOURCE = "nse_archives"
COM = "https://nsearchives.nseindia.com"  # bhavcopy, delivery and the master lists
IN = "https://nsearchives.nseindia.in"  # the index closes
NEW_FORMAT_FROM = date(2024, 7, 8)  # the first day NSE publishes the UDiFF bhavcopy; every earlier day is the legacy zip
DELIVERY_FROM = date(2019, 8, 23)  # the first day sec_bhavdata_full exists (every earlier day is a 404)
FIRST_DAY = "1994-11-03"  # the exchange's first trading day: the earliest day a bhavcopy can exist
IST = timezone(timedelta(hours=5, minutes=30))
PUBLISHED_AFTER = time(19, 0)  # NSE puts a day's files out in the evening, IST: today's file is not there to ask for before it
MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")


def _html(res) -> str | None:
    return "HTML page instead of a file" if res.body[:5].lower() in (b"<!doc", b"<html") else None


POLICY = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5, reject=_html)


# addresses

def bhavcopy_url(d: date) -> str:
    if d >= NEW_FORMAT_FROM:
        return f"{COM}/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
    return f"{COM}/content/historical/EQUITIES/{d.year}/{MONTHS[d.month - 1]}/cm{d:%d}{MONTHS[d.month - 1]}{d.year}bhav.csv.zip"


def delivery_url(d: date) -> str:
    return f"{COM}/products/content/sec_bhavdata_full_{d:%d%m%Y}.csv"


def indices_url(d: date) -> str:
    return f"{IN}/content/indices/ind_close_all_{d:%d%m%Y}.csv"


EQUITY_LIST_URL = f"{COM}/content/equities/EQUITY_L.csv"
SME_LIST_URL = f"{COM}/emerge/corporates/content/SME_EQUITY_L.csv"
INDUSTRY_LIST_URL = f"{COM}/content/indices/ind_niftytotalmarket_list.csv"


# when a day's file can exist

def _now() -> datetime:
    return datetime.now(IST)


def _no_file_that_day(d: date, now: datetime) -> Absent | None:
    if d.weekday() >= 5:
        return Absent("weekend: the exchange does not trade")
    today = now.astimezone(IST)
    if d > today.date() or (d == today.date() and today.time() < PUBLISHED_AFTER):
        return Absent("not published yet: NSE puts a day's files out in the evening")
    return None


def _items(window: Window, url: Callable[[date], str], now: datetime | None, floor: date | None = None) -> Iterator[Item]:
    now = now or _now()
    for day in window.days():
        d = date.fromisoformat(day)
        if (floor and d < floor) or _no_file_that_day(d, now):
            continue
        yield Item(url(d), day)


def bhavcopy_items(window: Window, now: datetime | None = None) -> Iterator[Item]:
    """The files of a window a Job asks for: no weekends and no day not yet published."""
    return _items(window, bhavcopy_url, now)


def delivery_items(window: Window, now: datetime | None = None) -> Iterator[Item]:
    return _items(window, delivery_url, now, DELIVERY_FROM)


def indices_items(window: Window, now: datetime | None = None) -> Iterator[Item]:
    return _items(window, indices_url, now)


def equity_list_items(window: Window) -> list[Item]:
    return [Item(EQUITY_LIST_URL, window.end)]


def sme_list_items(window: Window) -> list[Item]:
    return [Item(SME_LIST_URL, window.end)]


def industry_list_items(window: Window) -> list[Item]:
    return [Item(INDUSTRY_LIST_URL, window.end)]


# parsing: a file's bytes in, rows or Changed (or Absent) out

def _num(text, cast=float):
    text = (text or "").strip()
    return None if text in ("", "-") else cast(text)


def _int(text):
    return int(float(text))


def _guarded(what: str, read: Callable[[], object]):
    """Run a parse; a column that is gone, a value that is not a number or a file that is not a zip is `Changed`, naming the file kind."""
    try:
        return read()
    except KeyError as e:
        return Changed(f"{what}: no column {e.args[0]!r}")
    except (ValueError, TypeError, IndexError) as e:
        return Changed(f"{what}: unreadable value ({e})")
    except zipfile.BadZipFile:
        return Changed(f"{what}: not a zip file")
    except UnicodeDecodeError as e:
        return Changed(f"{what}: not text ({e})")


def _csv_in_zip(body: bytes):
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8-sig", errors="replace")  # a few old files hold a stray byte in a name
    return csv.DictReader(io.StringIO(text))


def _day(text: str) -> str:
    """`23-Aug-2019`, or `13-Jul-20` in some delivery files."""
    text = text.strip()
    return datetime.strptime(text, "%d-%b-%y" if len(text.rsplit("-", 1)[-1]) == 2 else "%d-%b-%Y").date().isoformat()


def _legacy_rows(body: bytes):
    """The legacy bhavcopy: SYMBOL,SERIES,OPEN,...,TIMESTAMP, and from about 2010 TOTALTRADES and ISIN (earlier files have neither). The earliest
    files lack columns or leave numbers blank: every number but the four prices is then None, and a row with no price is skipped."""
    rows = []
    for r in _csv_in_zip(body):
        if not (r["SYMBOL"] or "").strip():
            continue
        ohlc = [_num(r.get(c)) for c in ("OPEN", "HIGH", "LOW", "CLOSE")]
        if None in ohlc:
            continue
        rows.append({"isin": (r.get("ISIN") or "").strip() or None, "symbol": r["SYMBOL"].strip(), "series": (r.get("SERIES") or "").strip(),
                     "date": _day(r["TIMESTAMP"]), "open": ohlc[0], "high": ohlc[1], "low": ohlc[2], "close": ohlc[3],
                     "prev_close": _num(r.get("PREVCLOSE")), "volume": _num(r.get("TOTTRDQTY"), _int), "turnover": _num(r.get("TOTTRDVAL")),
                     "trades": _num(r.get("TOTALTRADES"), int), "exchange": "NSE"})
    return rows


def _udiff_rows(body: bytes):
    return [{"isin": r["ISIN"].strip(), "symbol": r["TckrSymb"].strip(), "series": r["SctySrs"].strip(), "date": r["TradDt"].strip(),
             "open": float(r["OpnPric"]), "high": float(r["HghPric"]), "low": float(r["LwPric"]), "close": float(r["ClsPric"]),
             "prev_close": _num(r["PrvsClsgPric"]), "volume": _int(r["TtlTradgVol"]), "turnover": float(r["TtlTrfVal"]),
             "trades": _num(r["TtlNbOfTxsExctd"], int), "exchange": "NSE"} for r in _csv_in_zip(body)]


def bhavcopy_rows(body: bytes, day: str) -> list[dict] | Changed:
    """One day's bhavcopy as price rows tagged `NSE` (no delivery columns: that is the delivery file's)."""
    new = date.fromisoformat(day) >= NEW_FORMAT_FROM
    return _guarded("bhavcopy", lambda: (_udiff_rows if new else _legacy_rows)(body))


def delivery_rows(body: bytes, day: str = "") -> dict | Absent | Changed:
    """{(symbol, series, day): (delivery quantity, delivery share)}. A spreadsheet where the csv belongs (8 Aug 2022) is a day with no delivery, not a failure."""
    if not body.lstrip().startswith(b"SYMBOL"):
        if body[:2] == b"PK":
            return Absent("a spreadsheet where the delivery csv belongs")
        return Changed("delivery: the file does not start with a SYMBOL header")

    def read():
        out = {}
        for r in csv.DictReader(io.StringIO(body.decode("utf-8-sig", errors="replace")), skipinitialspace=True):
            r = {k.strip(): v for k, v in r.items()}
            out[(r["SYMBOL"].strip(), r["SERIES"].strip(), _day(r["DATE1"]))] = (_num(r["DELIV_QTY"], int), _num(r["DELIV_PER"]))
        return out

    return _guarded("delivery", read)


def indices_rows(body: bytes, day: str = "") -> list[dict] | Changed:
    def read():
        rows = []
        for r in csv.DictReader(io.StringIO(body.decode("utf-8-sig"))):
            r = {k.strip(): v for k, v in r.items()}
            rows.append({"date": datetime.strptime(r["Index Date"].strip(), "%d-%m-%Y").date().isoformat(), "index": r["Index Name"].strip(),  # noqa: DTZ007 - a calendar day
                         "open": _num(r["Open Index Value"]), "high": _num(r["High Index Value"]), "low": _num(r["Low Index Value"]),
                         "close": _num(r["Closing Index Value"]), "change_pct": _num(r["Change(%)"]), "volume": _num(r["Volume"], _int),
                         "turnover": _num(r["Turnover (Rs. Cr.)"]), "pe": _num(r["P/E"]), "pb": _num(r["P/B"]), "div_yield": _num(r["Div Yield"])})
        return rows

    return _guarded("indices", read)


def _list_day(text: str) -> date | None:
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime(text.title(), fmt).date()  # noqa: DTZ007
        except ValueError:
            continue
    return None


def _list_csv(body: bytes) -> list[dict]:
    reader = csv.reader(io.StringIO(body.decode("utf-8-sig")))
    header = [h.strip() for h in next(reader)]
    return [{h: (v or "").strip() for h, v in zip(header, row, strict=False)} for row in reader if row]


def equity_list_rows(body: bytes) -> list[dict] | Changed:
    """The main board's listed stocks: symbol, name, isin, series, listed_on, board."""
    return _guarded("EQUITY_L", lambda: [{"symbol": r["SYMBOL"], "name": r["NAME OF COMPANY"], "isin": r["ISIN NUMBER"], "series": r.get("SERIES", ""),
                                          "listed_on": _list_day(r["DATE OF LISTING"]), "board": "main"} for r in _list_csv(body)])


def sme_list_rows(body: bytes) -> list[dict] | Changed:
    """The SME board's listed stocks, in the same shape."""
    return _guarded("SME_EQUITY_L", lambda: [{"symbol": r["SYMBOL"], "name": r["NAME_OF_COMPANY"], "isin": r["ISIN_NUMBER"], "series": r.get("SERIES", ""),
                                              "listed_on": _list_day(r["DATE_OF_LISTING"]), "board": "sme"} for r in _list_csv(body)])


def industry_list_rows(body: bytes) -> dict[str, str] | Changed:
    """{ISIN: industry} from the Nifty Total Market list."""
    return _guarded("ind_niftytotalmarket_list", lambda: {r["ISIN Code"]: r["Industry"] for r in _list_csv(body) if r.get("ISIN Code")})


# the adapter over the outbound call

class NseArchives:
    """Reads the archives through one outbound call. Every read answers rows or `Absent`, `Refused(reason)`, `Changed(what)`; a recording missing from a
    replay still raises (`ReplayMiss`): the test is wrong, not the source."""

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
        if floor and d < floor:
            return Absent(f"no such file before {floor.isoformat()}")
        return _no_file_that_day(d, self.now()) or self._read(url(d), parse, d.isoformat())

    def bhavcopy(self, d: date) -> list[dict] | Absent | Refused | Changed:
        return self._on(d, bhavcopy_url, bhavcopy_rows)

    def delivery(self, d: date) -> dict | Absent | Refused | Changed:
        return self._on(d, delivery_url, delivery_rows, DELIVERY_FROM)

    def indices(self, d: date) -> list[dict] | Absent | Refused | Changed:
        return self._on(d, indices_url, indices_rows)

    def equity_list(self) -> list[dict] | Absent | Refused | Changed:
        return self._read(EQUITY_LIST_URL, lambda body, _: equity_list_rows(body))

    def sme_list(self) -> list[dict] | Absent | Refused | Changed:
        return self._read(SME_LIST_URL, lambda body, _: sme_list_rows(body))

    def industry_list(self) -> dict[str, str] | Absent | Refused | Changed:
        return self._read(INDUSTRY_LIST_URL, lambda body, _: industry_list_rows(body))
