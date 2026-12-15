"""The table manifest: written with each model table, it names the table's newest day, so a reader that only needs the newest day fetches
no table file. Small tables in a counting local folder; nothing replays long history."""
import json

import pytest

from stockpilot.platform.job import Output
from stockpilot.platform.publish import MODEL_TAG, MissingManifest, ModelReader, manifest_name, publish_table, write_manifests
from stockpilot.platform.releases import DirReleases

BY_YEAR = Output(table="px", key=("date", "sym"), columns={"date": "date", "sym": "string", "close": "float64"}, by_year=True)
WHOLE = Output(table="notes", key=("sym",), columns={"sym": "string", "text": "string"})


class CountingStore(DirReleases):
    def __init__(self, root):
        super().__init__(root)
        self.got: list[str] = []

    def get(self, tag, name):
        self.got.append(name)
        return super().get(tag, name)


def row(day, sym="A"):
    return {"date": day, "sym": sym, "close": 1.0}


@pytest.fixture
def store(tmp_path):
    s = CountingStore(tmp_path)
    publish_table(s, BY_YEAR, [row("2023-12-29"), row("2024-12-31"), row("2025-01-02")])
    publish_table(s, WHOLE, [{"sym": "A", "text": "x"}])
    s.got.clear()
    return s


def test_the_newest_day_is_read_from_the_manifest_without_fetching_a_year_file(store):
    assert ModelReader(store).newest("px") == "2025-01-02"
    assert store.got == [manifest_name("px")]


def test_a_run_that_adds_a_day_moves_the_newest_day_and_keeps_the_years_it_did_not_touch(store):
    publish_table(store, BY_YEAR, [row("2025-01-03")])
    files = json.loads(store.get(MODEL_TAG, manifest_name("px")))["files"]
    assert ModelReader(store).newest("px") == "2025-01-03"
    assert files["px.2023.parquet"] == {"first": "2023-12-29", "last": "2023-12-29"}
    assert files["px.2025.parquet"] == {"first": "2025-01-02", "last": "2025-01-03"}


def test_a_table_with_no_day_has_no_newest_day(store):
    assert ModelReader(store).newest("notes") is None


def test_a_table_not_published_has_no_newest_day(store):
    assert ModelReader(store).newest("nothing") is None


def test_a_rerun_with_the_same_rows_writes_no_manifest(store):
    before = store.puts
    publish_table(store, BY_YEAR, [row("2025-01-02")])
    assert store.puts == before


def test_the_backfill_makes_the_manifest_of_every_table_published_without_one(store):
    want = {t: store.get(MODEL_TAG, manifest_name(t)) for t in ("px", "notes")}
    for t in want:
        (store.root / MODEL_TAG / manifest_name(t)).unlink()
    with pytest.raises(MissingManifest):
        ModelReader(store).newest("px")  # the reader keeps no fallback for a table without one
    assert write_manifests(store) == ["notes", "px"]
    assert {t: store.get(MODEL_TAG, manifest_name(t)) for t in want} == want


def test_the_platform_command_runs_the_backfill_on_a_local_store(store, capsys):
    from stockpilot.platform.__main__ import main

    (store.root / MODEL_TAG / manifest_name("px")).unlink()
    assert main(["--write-manifests", "--local", str(store.root)]) == 0
    assert ModelReader(DirReleases(store.root)).newest("px") == "2025-01-02"
    assert "2 tables" in capsys.readouterr().out


def test_the_backfill_reads_a_table_whose_day_column_was_published_as_text(tmp_path):
    import io

    import pyarrow as pa
    import pyarrow.parquet as pq

    s = DirReleases(tmp_path)
    buf = io.BytesIO()
    pq.write_table(pa.table({"date": ["2025-01-02", "2025-01-03", None], "sym": ["A", "A", "B"]}), buf)
    s.put(MODEL_TAG, "txt.parquet", buf.getvalue())
    assert write_manifests(s) == ["txt"]
    assert ModelReader(s).newest("txt") == "2025-01-03"
