"""Test helpers: bulk-insert rows through a DataFrame, because DuckDB inserts one at a time are slow."""
import json
import re
import subprocess
import sys
from pathlib import Path

import pandas as pd

# Public stock and fund ids (ISINs) the tests name; they live in the fixtures folder, where the privacy check allows public market data.
ID = json.loads((Path(__file__).parent / "fixtures" / "public_ids.json").read_text())

# The real recordings of the public sources (spec #372): the Jobs' own requests, answered from bytes recorded from the live sources.
REAL = Path(__file__).parent / "fixtures" / "real"
REAL_START, REAL_END = "2025-05-02", "2026-12-03"  # the first day the recent set answers; the last trading day before recording
REAL_ENV = {"STOCKPILOT_REPLAY": str(REAL)}
REAL_SYMBOLS = json.loads((REAL / "PLAN.json").read_text())["symbols"]  # the stocks the per-stock recordings (filing indexes, XBRL files) hold
RESULTS_START = "2024-12-03"  # the results backfill reads the filing indexes from here, for the five long-history stocks
RESULTS_SYMBOLS = ["HDFCBANK", "INFY", "ITC", "RELIANCE", "TCS"]
LONG_START, LONG_END = "2006-01-02", "2025-05-01"  # the long-history recordings (5 stocks): every day before the recent set

PRICE_COLS = ["date", "symbol", "exchange", "series", "open", "high", "low", "close", "prev_close",
              "volume", "value", "trades"]


def insert_prices(db, rows):
    df = pd.DataFrame(rows, columns=PRICE_COLS)
    db.register("_rows", df)
    db.execute("insert into prices select * from _rows")
    db.unregister("_rows")


HOLD_SCRIPT = """
import sys, time
from stockpilot import store
db = store.open(sys.argv[1], job="holder-job")
print("locked", flush=True)
time.sleep(float(sys.argv[2]))
store.close(db)
"""


def hold_lock(path, seconds):
    proc = subprocess.Popen([sys.executable, "-c", HOLD_SCRIPT, str(path), str(seconds)], stdout=subprocess.PIPE, text=True)
    assert proc.stdout.readline().strip() == "locked"
    return proc




def list_stocks(store, *isins, day="2026-12-03", kind="stock"):
    """Puts these ISINs on the store's master list (as stocks unless `kind` says etf or fund): the charts, calls and ranks cover only the stocks and ETFs the master list holds."""
    from stockpilot.jobs import master
    from stockpilot.platform.publish import publish_table

    rows = [{**{c: None for c in master.OUTPUT.columns}, "isin": i, "kind": kind, "name": f"Stock {i}", "name_variants": [], "symbol_spans": []} for i in isins]
    publish_table(store, master.OUTPUT, rows, known_from=day)


def screen(store, key):
    """The screen `key` as it stands now in the store: the envelope the client checks."""
    from stockpilot.platform.screens import current_screens

    return current_screens(store)[key]


X1_WINDOW = re.compile(r"corporates-financial-results\?index=equities&period=Quarterly&from_date=(\d\d-\d\d-\d{4})&to_date=(\d\d-\d\d-\d{4})$")
X1_OF = "https://www.nseindia.in/api/corporates-financial-results?index=equities&symbol={symbol}&period=Quarterly"
IF_WINDOW = re.compile(r"integrated-filing-results\?index=equities&from_date=(\d\d-\d\d-\d{4})&to_date=(\d\d-\d\d-\d{4})&period_ended=all(?:&page=(\d+))?$")
IF_OF = "https://www.nseindia.in/api/integrated-filing-results?index=equities&symbol={symbol}&from_date=03-12-2024&to_date=03-12-2026&period_ended=all"  # how the recorder asked it: a stock at a time
IF_PAGE = 20


def real_transport():
    """The real recordings as a transport, plus the whole-market answers (`with_market_answers`)."""
    from stockpilot.platform.client import replay_transport

    return with_market_answers(replay_transport(REAL))


def with_market_answers(inner):
    """`inner` (the recordings) plus the whole-market date-range answers of the old results index (#536) and the integrated filing (#655). The recorder
    asked those one stock at a time, so a range answer is made here from the recorded stocks' answers: every filing whose day (the broadcast day, else
    the quarter's end; the filing day for the integrated one) falls in the window. Everything else is replayed as recorded. The recorded e2e
    (tools/e2e/replay_run.py) wraps its replay the same way."""
    from datetime import datetime

    from stockpilot.platform.client import Request, Response

    def dmy(text):
        return datetime.strptime(text, "%d-%m-%Y").date()

    def day(row):
        for key, fmt in (("broadCastDate", "%d-%b-%Y %H:%M:%S"), ("toDate", "%d-%b-%Y")):
            if row.get(key):
                return datetime.strptime(row[key].strip().title(), fmt).date()
        return None

    def filed(row):
        try:
            return datetime.strptime(row["creation_Date"].strip().title(), "%d-%b-%Y %H:%M:%S").date()
        except (KeyError, AttributeError, ValueError):
            return None

    def integrated(m):
        """The whole market's integrated filings filed in the window, 20 a page, made from the recorded stocks' answers (every page of each)."""
        lo, hi = dmy(m.group(1)), dmy(m.group(2))
        rows = []
        for symbol in REAL_SYMBOLS:
            first = inner(Request(IF_OF.format(symbol=symbol)))
            for res in (first, inner(Request(IF_OF.format(symbol=symbol) + "&page=2"))) if json.loads(first.body).get("totalCount", 0) > IF_PAGE else (first,):
                rows += [r for r in json.loads(res.body)["data"] if (d := filed(r)) and lo <= d <= hi]
        page = int(m.group(3) or 1)
        return Response(200, json.dumps({"data": rows[(page - 1) * IF_PAGE:page * IF_PAGE], "totalCount": len(rows)}).encode())

    def answer(req):
        if m := IF_WINDOW.search(req.url):
            return integrated(m)
        m = X1_WINDOW.search(req.url)
        if not m:
            return inner(req)
        lo, hi = dmy(m.group(1)), dmy(m.group(2))
        rows = []
        for symbol in REAL_SYMBOLS:
            res = inner(Request(X1_OF.format(symbol=symbol)))
            doc = json.loads(res.body) if res.status == 200 else []
            rows += [r for r in (doc if isinstance(doc, list) else doc.get("data", [])) if (d := day(r)) and lo <= d <= hi]
        return Response(200, json.dumps(rows).encode())

    return answer
