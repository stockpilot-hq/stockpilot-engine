"""The Documents Job over one uploaded file: pieces in through the door, trades out by key, the upload ended with counts."""
import base64
from datetime import date
from pathlib import Path

import pytest
from fidelity_pdf import ROWS, make
from helpers import ID as PUBLIC_ID
from pdfs import make_pdf

from stockpilot.jobs import documents

FIX = Path(__file__).parents[1] / "fixtures" / "trades"
PAN = "ABCDE1234F"
ID = "up-0123456789"
TODAY = date(2026, 12, 1)


class FakeDoor:
    """The signed door in memory: pieces to read, rows kept by key (a row already stored writes nothing), what the upload ended with."""

    def __init__(self):
        self.pieces: dict[str, list[str]] = {}
        self.trades: dict[str, dict] = {}
        self.lots: dict[tuple, dict] = {}
        self.finished: dict[str, dict] = {}
        self.jobs: list = []

    def upload(self, upload_id: str, data: bytes, size: int = 700) -> None:
        self.pieces[upload_id] = [base64.b64encode(data[i:i + size]).decode() for i in range(0, len(data), size)]

    def upload_chunk(self, upload_id, seq):
        p = self.pieces.get(upload_id, [])
        return {"total": len(p), "data": p[seq] if seq < len(p) else None}

    def write_rows(self, table, run_id, rows):
        assert table == "document_trades"
        new = [r for r in rows if self.trades.get(r["trade_key"]) != r]
        self.trades.update({r["trade_key"]: r for r in rows})
        return {"accepted": len(rows), "held_back": 0, "written": len(new)}

    def load_outside_india(self, holdings, lots):
        key = lambda l: (l["as_of"], l["symbol"], l["acquired_on"], l["cost_basis_inr"])  # noqa: E731
        new = [l for l in lots if self.lots.get(key(l)) != l]
        self.lots.update({key(l): l for l in lots})
        return {"ok": True, "holdings": 0, "lots": len(lots), "lots_written": len(new)}

    def upload_finish(self, upload_id, state, message, counts):
        self.finished[upload_id] = {"state": state, "message": message, "counts": counts}
        self.pieces.pop(upload_id, None)
        return {"ok": True}

    def job_begin(self, kind, run_id, subject="all"):
        self.jobs.append(("begin", kind))

    def job_end(self, run_id, ok, result=None, error=None):
        self.jobs.append(("end", ok, result, error))


def process(door, data: bytes, upload_id=ID, pan=PAN):
    door.upload(upload_id, data)
    documents.process(door, upload_id, pan, today=TODAY)
    return door.finished[upload_id]


def test_a_tradebook_is_stored_by_key_and_a_second_upload_adds_nothing():
    door = FakeDoor()
    data = FIX.joinpath("tradebook.csv").read_bytes()
    first = process(door, data)
    n = len(door.trades)
    assert n > 0
    assert first == {"state": "done", "message": None, "counts": {"kind": "tradebook", "found": n, "already": 0, "stored": True}}
    again = process(door, data, upload_id="up-9876543210")
    assert again["counts"] == {"kind": "tradebook", "found": n, "already": n, "stored": True}
    assert len(door.trades) == n


def test_a_contract_note_pdf_is_read_under_the_pan():
    door = FakeDoor()
    done = process(door, make_pdf(FIX.joinpath("contract_note_2026.txt").read_text().splitlines(), password=PAN))
    assert done["state"] == "done" and done["counts"]["kind"] == "contract_note" and done["counts"]["found"] == 1
    [row] = door.trades.values()
    assert (row["isin"], row["side"], row["quantity"], row["trade_date"]) == (PUBLIC_ID["TRADE_DOC"], "buy", 300.0, "2026-08-12")


def test_a_lots_statement_goes_to_the_lots_table_dated_the_day_of_the_upload():
    door = FakeDoor()
    data = make(ROWS)
    assert process(door, data)["counts"] == {"kind": "fidelity_lots", "found": 2, "already": 0, "stored": True}
    assert {k[0] for k in door.lots} == {"2026-12-01"}
    assert process(door, data, upload_id="up-9876543210")["counts"]["already"] == 2


def test_a_recognised_kind_with_no_table_is_done_and_says_it_stored_nothing():
    door = FakeDoor()
    done = process(door, make_pdf(FIX.joinpath("cas_holdings.txt").read_text().splitlines(), password=PAN))
    assert done == {"state": "done", "message": None, "counts": {"kind": "cas", "found": 0, "already": 0, "stored": False}}


@pytest.mark.parametrize("data,why", [(b"hello,world\n", "unknown"), (make_pdf(["x"], password=PAN), "unknown")])
def test_an_unreadable_file_fails_with_a_reason_and_writes_nothing(data, why):
    door = FakeDoor()
    done = process(door, data, pan="WRONGPAN00X" if why == "password" else PAN)
    assert done == {"state": "failed", "message": why, "counts": None}
    assert door.trades == {} and door.lots == {} and ID not in door.pieces


def test_a_wrong_password_is_named():
    door = FakeDoor()
    done = process(door, make_pdf(FIX.joinpath("contract_note_2026.txt").read_text().splitlines(), password=PAN), pan="WRONGPAN00X")
    assert done["message"] == "password"


def test_an_upload_nobody_sent_fails_and_the_job_health_row_names_no_file():
    door = FakeDoor()
    documents.process(door, ID, PAN, today=TODAY)
    assert door.finished[ID]["state"] == "failed"
    assert all("up-" not in str(j) for j in door.jobs)


def test_the_rows_pass_the_contract_through_the_real_door():
    """Door checks every body against the contract's schemas, so a row the Worker would refuse fails here."""
    from stockpilot.io import Door

    seen = []

    def transport(method, url, headers, body):
        import json
        seen.append((url, json.loads(body)))
        path = url.rsplit("/api/", 1)[1]
        pieces = fake.pieces.get(seen[-1][1].get("id"), [])
        if path == "ingest/upload-chunk":
            seq = seen[-1][1]["seq"]
            return 200, {"total": len(pieces), "data": pieces[seq] if seq < len(pieces) else None}
        if path == "ingest":
            return 200, {"accepted": len(seen[-1][1]["rows"]), "held_back": 0, "written": len(seen[-1][1]["rows"])}
        if path == "holdings/outside-india":
            return 200, {"ok": True, "holdings": 0, "lots": len(seen[-1][1]["lots"]), "lots_written": len(seen[-1][1]["lots"])}
        return 200, {"ok": True, "retry_at": None} if path == "job/end" else {"ok": True}  # job health is best effort

    fake = FakeDoor()
    door = Door("http://x", "k" * 40, transport)
    for name, data in (("tradebook", FIX.joinpath("tradebook.csv").read_bytes()), ("lots", make(ROWS))):
        fake.upload(f"up-{name}-0123456", data)
    try:
        documents.process(door, "up-tradebook-0123456", PAN, today=TODAY)
        documents.process(door, "up-lots-0123456", PAN, today=TODAY)
    except Exception as e:  # a refused body is a failing test, with its reason
        pytest.fail(str(e))
    finishes = [b for u, b in seen if u.endswith("upload-finish")]
    assert [f["state"] for f in finishes] == ["done", "done"]
