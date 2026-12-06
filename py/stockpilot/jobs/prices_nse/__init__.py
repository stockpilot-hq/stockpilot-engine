"""prices_nse: NSE daily bhavcopy (source N2) plus delivery (N1) -> model table `prices_raw`, for every day back to the earliest file.
N2 is the UDiFF zip from 2024-07-08 (NEW_FORMAT_FROM) and the old bhavcopy zip before it; both give the same rows. N1, the full
bhavcopy with delivery, exists from 2019-08-23 (DELIVERY_FROM): earlier rows have no delivery (None, never a zero).
A Job on the platform (ADR 0018): it declares SOURCES, transform and OUTPUT and nothing else."""
import csv
import io
import zipfile
from datetime import date, datetime

from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Item, Output, Policy, Source, Window

ARCHIVES = "https://nsearchives.nseindia.com"
NEW_FORMAT_FROM = date(2024, 7, 8)  # the first day NSE publishes the UDiFF bhavcopy; every earlier day is the old format
DELIVERY_FROM = date(2019, 8, 23)  # the first day sec_bhavdata_full exists (every earlier day recorded as a 404)
FIRST_DAY = "1994-11-03"  # the exchange's first trading day: a first run with no `from` asks back to here; the report names the earliest file that answered
MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
BAD_ROW_SHARE = 0.001  # old files carry a few bad prints; the run fails only when more than this share of rows breaks an order check
UNMAPPED_MAX_SHARE = 0.02  # a run fails when more than this share of its rows has no ISIN (#435)
STOCK_SERIES = ("EQ", "BE")  # rolling and trade-for-trade segments, best first; SME, bonds and gold bonds are other things
POLICY = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5,
                reject=lambda r: "HTML page instead of a file" if r.body[:5].lower() in (b"<!doc", b"<html") else None)


def _weekdays(window: Window) -> list[date]:
    return [date.fromisoformat(d) for d in window.days() if date.fromisoformat(d).weekday() < 5]


def n2_url(d: date) -> str:
    if d >= NEW_FORMAT_FROM:
        return f"{ARCHIVES}/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
    return f"{ARCHIVES}/content/historical/EQUITIES/{d.year}/{MONTHS[d.month - 1]}/cm{d:%d}{MONTHS[d.month - 1]}{d.year}bhav.csv.zip"


def n2_urls(window: Window):
    for d in _weekdays(window):
        yield Item(n2_url(d), d.isoformat())


def n1_urls(window: Window):
    for d in _weekdays(window):
        if d < DELIVERY_FROM:
            continue
        yield Item(f"{ARCHIVES}/products/content/sec_bhavdata_full_{d:%d%m%Y}.csv", d.isoformat())


SOURCES = [Source("n2", n2_urls, POLICY, first_day=FIRST_DAY), Source("n1", n1_urls, POLICY, first_day=DELIVERY_FROM.isoformat())]

COLUMNS = {"isin": "string", "symbol": "string", "series": "string", "date": "date", "open": "float64", "high": "float64",
           "low": "float64", "close": "float64", "prev_close": "float64", "volume": "int64", "turnover": "float64",
           "trades": "int64", "delivery_qty": "int64", "delivery_pct": "float64"}


def _num(text, cast):
    text = (text or "").strip()
    return None if text in ("", "-") else cast(text)


def _csv_in_zip(raw):
    with zipfile.ZipFile(io.BytesIO(raw.body)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8-sig", errors="replace")  # a few old files hold a stray byte in a name
    return csv.DictReader(io.StringIO(text))


def _old_rows(raw):
    """The old bhavcopy: SYMBOL,SERIES,OPEN,...,TIMESTAMP, and from about 2010 TOTALTRADES and ISIN (earlier files have neither). The
    earliest files lack columns or leave numbers blank: every number but the four prices is then None, and a row with no price is skipped."""
    for r in _csv_in_zip(raw):
        if not (r.get("SYMBOL") or "").strip():
            continue
        ohlc = [_num(r.get(c), float) for c in ("OPEN", "HIGH", "LOW", "CLOSE")]
        if None in ohlc:
            continue
        volume = _num(r.get("TOTTRDQTY"), lambda t: int(float(t)))
        yield {"isin": (r.get("ISIN") or "").strip() or None, "symbol": r["SYMBOL"].strip(), "series": (r.get("SERIES") or "").strip(),
               "date": _day(r["TIMESTAMP"]), "open": ohlc[0], "high": ohlc[1], "low": ohlc[2], "close": ohlc[3],
               "prev_close": _num(r.get("PREVCLOSE"), float), "volume": volume, "turnover": _num(r.get("TOTTRDVAL"), float),
               "trades": _num(r.get("TOTALTRADES"), int)}


def _n2_rows(raw):
    if date.fromisoformat(raw.day) < NEW_FORMAT_FROM:
        yield from _old_rows(raw)
        return
    for r in _csv_in_zip(raw):
        yield {"isin": r["ISIN"].strip(), "symbol": r["TckrSymb"].strip(), "series": r["SctySrs"].strip(), "date": r["TradDt"].strip(),
               "open": float(r["OpnPric"]), "high": float(r["HghPric"]), "low": float(r["LwPric"]), "close": float(r["ClsPric"]),
               "prev_close": _num(r["PrvsClsgPric"], float), "volume": int(float(r["TtlTradgVol"])), "turnover": float(r["TtlTrfVal"]),
               "trades": _num(r["TtlNbOfTxsExctd"], int)}


def _day(text):
    """`23-Aug-2019`, or `13-Jul-20` in some delivery files."""
    text = text.strip()
    return datetime.strptime(text, "%d-%b-%y" if len(text.rsplit("-", 1)[-1]) == 2 else "%d-%b-%Y").date().isoformat()


def _delivery(raw):
    out = {}
    if not raw.body.lstrip().startswith(b"SYMBOL"):
        return out  # a day the exchange put a spreadsheet where the csv belongs (8 Aug 2022): no delivery that day, never a failed run
    for r in csv.DictReader(io.StringIO(raw.body.decode("utf-8-sig", errors="replace")), skipinitialspace=True):
        r = {k.strip(): v for k, v in r.items()}
        day = _day(r["DATE1"])
        out[(r["SYMBOL"].strip(), r["SERIES"].strip(), day)] = (_num(r["DELIV_QTY"], int), _num(r["DELIV_PER"], float))
    return out


READS = ("master",)  # a row with no ISIN (before about 2010) gets it from the master list's symbols, old ones included


class PlacedRows(list):
    """The rows that have an ISIN, with the rows no ISIN could be found for (`unmapped`, exactly those `with_isin` dropped) riding along to `also`."""

    def __init__(self, kept: list[dict], unmapped: list[dict]):
        super().__init__(kept)
        self.unmapped = unmapped


def transform(raw, tables):
    delivery = {}
    for f in raw.get("n1", []):
        delivery.update(_delivery(f))
    rows = []
    for f in raw.get("n2", []):
        for r in _n2_rows(f):
            r["delivery_qty"], r["delivery_pct"] = delivery.get((r["symbol"], r["series"], r["date"]), (None, None))
            rows.append(r)
    kept, dropped = with_isin(rows, alias_table(tables["master"], [r for r in rows if r["isin"]]))
    return PlacedRows(kept, [{**r, "isin": ""} for r in dropped])  # a row nobody can place is never keyed by symbol: it goes to the side file (ADR 0012, delisted names are kept)


def also(rows, raw, tables):
    unmapped = rows.unmapped
    lost = [r for r in unmapped if r["series"] in STOCK_SERIES]  # the share is of stock rows: old bond and fund series carry no ISIN and are not stocks
    total = len(lost) + sum(1 for r in rows if r["series"] in STOCK_SERIES)
    share = len(lost) / total if total else 0
    if share > UNMAPPED_MAX_SHARE:
        names = sorted({r["symbol"] for r in lost})
        raise RuntimeError(f"{len(lost)} of {total} stock price rows ({share:.1%}) are unmapped, over {UNMAPPED_MAX_SHARE:.0%}; first symbols {', '.join(names[:8])}")
    return Extra(tables=((UNMAPPED, unmapped),) if unmapped else (), notes={"unmapped_share": round(share, 4)})


def _prices_ordered(rows, raw):
    bad = [r for r in rows if r["series"] != "T0" and not (r["low"] <= r["close"] <= r["high"])]  # T0 (the same-day settlement session) closes outside the day range
    return f"{len(bad)} rows break low <= close <= high, first {bad[0]['symbol']} {bad[0]['date']}" if bad and len(bad) > BAD_ROW_SHARE * len(rows) else None


def _volume_not_negative(rows, raw):
    bad = [r for r in rows if r["volume"] is not None and r["volume"] < 0]
    return f"{len(bad)} rows have negative volume" if bad else None


def _row_count_near_source(rows, raw):
    """The rows written per day must match the day's EQ rows in the file within 5%."""
    want = {}
    for f in raw.get("n2", []):
        want[f.day] = sum(1 for r in _n2_rows(f) if r["series"] == "EQ")
    for day, n in want.items():
        got = sum(1 for r in rows if r["date"] == day and r["series"] == "EQ")
        if n and abs(got - n) / n > 0.05:
            return f"{day}: {got} EQ rows written, the file has {n}"
    return None


OUTPUT = Output(table="prices_raw", key=("date", "isin", "series"), columns=COLUMNS, by_year=True,
                invariants=(_prices_ordered, _volume_not_negative, _row_count_near_source))


UNMAPPED = Output(table="prices_unmapped", key=("date", "isin", "symbol", "series"), columns=COLUMNS, by_year=True)  # the rows no ISIN could be found for (delisted names, kept); their isin is "" so the key stays by ISIN
