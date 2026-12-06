"""Test helpers: bulk-insert rows through a DataFrame, because DuckDB inserts one at a time are slow."""
import json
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
