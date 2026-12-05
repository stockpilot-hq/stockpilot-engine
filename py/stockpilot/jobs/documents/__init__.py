"""The Documents Job: one file the owner uploaded on the dashboard, read and stored (v3.3 #368).

Runs through the platform entry (`--jobs documents --subject <upload id>`). The Job is on the platform: its source is the signed
door (`door://upload/<id>`, the pieces joined), its output goes back through the door, so the owner's file never reaches
a release. Each trade goes in as a row keyed by its trade key, so a file read twice stores nothing twice. The upload is
ended with counts only (the repo is public: no names, no amounts in any log or status)."""
import sys
import tempfile
from datetime import date

from stockpilot import platform
from stockpilot.io import Door, new_run_id
from stockpilot.io.clock import ist_now
from stockpilot.platform.client import door_transport
from stockpilot.platform.job import Job, Output, Source
from stockpilot.platform.releases import DirReleases

from .read import Document, Unreadable, read

DATASET = "documents"
ACCOUNT = "primary"
BATCH = 5000  # the ingest door's most rows in one call
REASONS = ("password", "unknown", "empty", "broken")


class Rows(list):
    """The rows a read gave, with the document they came from (the platform hands it to the report)."""

    info: Document | None = None


def trade_rows(trades, account: str = ACCOUNT) -> list[dict]:
    """Parsed `Trade`s as door rows. The key is the exchange trade id, else the content key; the row says whose it is."""
    return [{
        "account": account, "source": t.source, "trade_key": t.key, "source_ref": t.source_ref, "kind": t.kind,
        "symbol": t.symbol, "isin": t.isin, "side": t.side, "trade_date": t.trade_date.isoformat(),
        "quantity": float(t.quantity), "price": None if t.price is None else float(t.price),
    } for t in trades if t.status == "confirmed" and t.side in ("buy", "sell", "vest", "credit", "debit")]


def build(door, upload_id: str, pan: str, today: date) -> Job:
    def transform(raw) -> Rows:
        pieces = raw.get("upload") or []
        if not pieces:
            raise Unreadable("broken")
        doc = read(pieces[0].body, pan, as_of=today)
        rows = Rows(trade_rows(doc.trades) + doc.lots)
        rows.info = doc
        return rows

    def write(rows: list[dict]) -> int:
        """Trades through the ingest door in batches, lots through the outside-India door; returns the rows that changed."""
        trades = [r for r in rows if "trade_key" in r]
        lots = [r for r in rows if "acquired_on" in r]
        run_id, written = new_run_id(DATASET), 0
        for i in range(0, len(trades), BATCH):
            written += door.write_rows(DATASET, run_id, trades[i:i + BATCH]).get("written", 0)
        if lots:
            written += door.load_outside_india([], lots)["lots_written"]
        return written

    source = Source("upload", [f"door://upload/{upload_id}"], private=True)
    return Job(DATASET, {"upload": source}, transform, Output(DATASET, (), {}, door=write))


def process(door, upload_id: str, pan: str, today: date | None = None) -> dict:
    """Read one upload, store what it gives, end it with a status. Never raises for a bad file: that is a `failed` status."""
    today = today or ist_now().date()
    day = today.isoformat()
    with tempfile.TemporaryDirectory() as tmp:  # the platform's state file; nothing of the file's goes in it
        [rep] = platform.run([build(door, upload_id, pan, today)], releases=DirReleases(tmp), transport=door_transport(door),
                             env={}, start=day, end=day, door=door)
    if rep.ok and isinstance(rep.info, Document):
        found = rep.rows_read
        counts = {"kind": rep.info.kind, "found": found, "already": found - rep.rows_written, "stored": rep.info.stored}
        status = {"state": "done", "message": None, "counts": counts}
    else:
        status = {"state": "failed", "message": rep.error if rep.error in REASONS else "broken", "counts": None}
    door.upload_finish(upload_id, **status)
    return status


def main(args) -> int:
    """The Job entry the platform calls: `args.subject` is the upload id."""
    import os
    if not args.subject:
        print("documents needs the upload id as the run's subject", file=sys.stderr)
        return 2
    status = process(Door.from_env(), args.subject, os.environ.get("OWNER_PAN", ""))
    print(f"documents: {status['state']}" + (f", {status['counts']['found']} found, {status['counts']['already']} already there" if status["counts"] else f" ({status['message']})"))
    return 0 if status["state"] == "done" else 1
