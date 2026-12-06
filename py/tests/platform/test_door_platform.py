"""The door source and the door output: a Job reads its input from the signed door and writes its rows back through it,
so nothing private ever reaches a release (the raw layer and the model tables are public)."""
import base64

from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, door_transport
from stockpilot.platform.job import Output, Source
from stockpilot.platform.releases import DirReleases

DAY = "2026-11-20"


class FakeDoor:
    """Serves pieces of one upload, as the signed door does: `{total, data}`; a piece nobody has is data None."""

    def __init__(self, pieces: list[bytes]):
        self.pieces = [base64.b64encode(p).decode() for p in pieces]
        self.asked: list[tuple[str, int]] = []

    def upload_chunk(self, upload_id: str, seq: int) -> dict:
        self.asked.append((upload_id, seq))
        return {"total": len(self.pieces), "data": self.pieces[seq] if seq < len(self.pieces) else None}


def test_the_door_source_joins_the_pieces_into_the_file():
    door = FakeDoor([b"abc", b"def", b"g"])
    res = door_transport(door)(Request("door://upload/up-1234567890"))
    assert (res.status, res.body) == (200, b"abcdefg")
    assert door.asked == [("up-1234567890", 0), ("up-1234567890", 1), ("up-1234567890", 2)]


def test_an_upload_with_no_pieces_is_a_404_not_an_empty_file():
    assert door_transport(FakeDoor([]))(Request("door://upload/up-1234567890")).status == 404


def doc_job(sent: list) -> Job:
    def write(rows):  # the Job says how its rows go through the door; the count is what changed the table
        sent.extend(rows)
        return len(rows) - 1

    return Job(
        "doc",
        {"upload": Source("upload", ["door://upload/up-1234567890"], private=True)},
        lambda raw: [{"n": len(raw["upload"][0].body)}, {"n": 1}],
        Output("doc", ("n",), {"n": "int64"}, door=write),
    )


def test_a_private_source_and_a_door_output_leave_the_releases_empty(tmp_path):
    store, sent = DirReleases(tmp_path / "rel"), []
    [rep] = run([doc_job(sent)], releases=store, transport=door_transport(FakeDoor([b"abc", b"de"])), env={}, start=DAY, end=DAY)
    assert rep.ok, rep.error
    assert sent == [{"n": 5}, {"n": 1}]
    assert (rep.rows_read, rep.rows_written) == (2, 1)
    assert list((tmp_path / "rel").rglob("*.zip")) == [] and list((tmp_path / "rel").rglob("*.parquet")) == []


def test_a_missing_upload_fails_the_job_with_its_reason(tmp_path):
    [rep] = run([doc_job([])], releases=DirReleases(tmp_path / "rel"), transport=door_transport(FakeDoor([])), env={}, start=DAY, end=DAY)
    assert rep.ok is False and rep.gaps
