"""prices_nse: NSE full bhavcopy (source N2, UDiFF zip) plus delivery (N1) -> model table `prices_raw`.
A Job on the platform (ADR 0018): it declares SOURCES, transform and OUTPUT and nothing else."""
import csv
import io
import zipfile
from datetime import date, datetime

from stockpilot.platform.job import Item, Output, Policy, Source, Window

ARCHIVES = "https://nsearchives.nseindia.com"
STOCK_SERIES = ("EQ", "BE")  # rolling and trade-for-trade segments, best first; SME, bonds and gold bonds are other things
POLICY = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5,
                reject=lambda r: "HTML page instead of a file" if r.body[:5].lower() in (b"<!doc", b"<html") else None)


def _weekdays(window: Window) -> list[date]:
    return [date.fromisoformat(d) for d in window.days() if date.fromisoformat(d).weekday() < 5]


def n2_urls(window: Window):
    for d in _weekdays(window):
        yield Item(f"{ARCHIVES}/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip", d.isoformat())


def n1_urls(window: Window):
    for d in _weekdays(window):
        yield Item(f"{ARCHIVES}/products/content/sec_bhavdata_full_{d:%d%m%Y}.csv", d.isoformat())


SOURCES = [Source("n2", n2_urls, POLICY), Source("n1", n1_urls, POLICY)]

COLUMNS = {"isin": "string", "symbol": "string", "series": "string", "date": "date", "open": "float64", "high": "float64",
           "low": "float64", "close": "float64", "prev_close": "float64", "volume": "int64", "turnover": "float64",
           "trades": "int64", "delivery_qty": "int64", "delivery_pct": "float64"}


def _num(text, cast):
    text = (text or "").strip()
    return None if text in ("", "-") else cast(text)


def _n2_rows(raw):
    with zipfile.ZipFile(io.BytesIO(raw.body)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8-sig")
    for r in csv.DictReader(io.StringIO(text)):
        yield {"isin": r["ISIN"].strip(), "symbol": r["TckrSymb"].strip(), "series": r["SctySrs"].strip(), "date": r["TradDt"].strip(),
               "open": float(r["OpnPric"]), "high": float(r["HghPric"]), "low": float(r["LwPric"]), "close": float(r["ClsPric"]),
               "prev_close": _num(r["PrvsClsgPric"], float), "volume": int(float(r["TtlTradgVol"])), "turnover": float(r["TtlTrfVal"]),
               "trades": _num(r["TtlNbOfTxsExctd"], int)}


def _delivery(raw):
    out = {}
    for r in csv.DictReader(io.StringIO(raw.body.decode("utf-8-sig")), skipinitialspace=True):
        r = {k.strip(): v for k, v in r.items()}
        day = datetime.strptime(r["DATE1"].strip(), "%d-%b-%Y").date().isoformat()
        out[(r["SYMBOL"].strip(), r["SERIES"].strip(), day)] = (_num(r["DELIV_QTY"], int), _num(r["DELIV_PER"], float))
    return out


def transform(raw):
    delivery = {}
    for f in raw.get("n1", []):
        delivery.update(_delivery(f))
    rows = []
    for f in raw.get("n2", []):
        for r in _n2_rows(f):
            r["delivery_qty"], r["delivery_pct"] = delivery.get((r["symbol"], r["series"], r["date"]), (None, None))
            rows.append(r)
    return rows


def _prices_ordered(rows, raw):
    bad = [r for r in rows if r["series"] != "T0" and not (r["low"] <= r["close"] <= r["high"])]  # T0 (the same-day settlement session) closes outside the day range
    return f"{len(bad)} rows break low <= close <= high, first {bad[0]['symbol']} {bad[0]['date']}" if bad else None


def _volume_not_negative(rows, raw):
    bad = [r for r in rows if r["volume"] < 0]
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


OUTPUT = Output(table="prices_raw", key=("date", "symbol", "series"), columns=COLUMNS,
                invariants=(_prices_ordered, _volume_not_negative, _row_count_near_source))
