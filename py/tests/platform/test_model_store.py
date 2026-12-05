"""The model store port (ADR 0024): a run downloads each model file once into a shared local folder that every Job reads.
The remote here is a counting local folder, so nothing touches the network."""
import pytest

from stockpilot.platform import run
from stockpilot.platform.job import Job, Output
from stockpilot.platform.model_store import SharedFolder
from stockpilot.platform.publish import MODEL_TAG, publish_table, read_table
from stockpilot.platform.releases import DirReleases

OUT = Output(table="base", key=("key",), columns={"key": "string", "value": "int64"})


class CountingRemote(DirReleases):
    def __init__(self, root):
        super().__init__(root)
        self.gets: list[tuple[str, str]] = []

    def get(self, tag, name):
        self.gets.append((tag, name))
        return super().get(tag, name)


def reader_job(name: str) -> Job:
    return Job(
        name=name,
        sources={},
        transform=lambda raw, tables: [{"key": f"{name}-{r['key']}", "value": r["value"]} for r in tables["base"]],
        output=Output(table=f"{name}_t", key=("key",), columns={"key": "string", "value": "int64"}),
        reads=("base",),
    )


@pytest.fixture
def remote(tmp_path):
    r = CountingRemote(tmp_path / "remote")
    publish_table(r, OUT, [{"key": "a", "value": 1}, {"key": "b", "value": 2}])
    r.gets.clear()
    return r


def test_each_model_file_is_downloaded_once_however_many_jobs_read_it(remote, tmp_path):
    store = SharedFolder(remote, tmp_path / "shared")
    reports = run([reader_job("one"), reader_job("two"), reader_job("three")], releases=store, env={}, sleep=lambda s: None)
    assert all(r.ok for r in reports)
    assert [g for g in remote.gets if g[1] == "base.parquet"] == [(MODEL_TAG, "base.parquet")]
    assert len({r["key"] for r in read_table(store, "three_t")}) == 2


def test_a_write_reaches_the_remote_and_is_read_back_without_another_download(remote, tmp_path):
    store = SharedFolder(remote, tmp_path / "shared")
    run([reader_job("one")], releases=store, env={}, sleep=lambda s: None)
    assert remote.get(MODEL_TAG, "one_t.parquet") is not None  # written through
    remote.gets.clear()
    assert read_table(store, "one_t") and remote.gets == []


def test_a_missing_file_is_none_and_asked_again_next_time(remote, tmp_path):
    store = SharedFolder(remote, tmp_path / "shared")
    assert store.get(MODEL_TAG, "nope.parquet") is None
    remote.put(MODEL_TAG, "nope.parquet", b"x")
    assert store.get(MODEL_TAG, "nope.parquet") == b"x"


def test_raw_files_are_not_copied_into_the_shared_folder(remote, tmp_path):
    remote.put("raw-feed-2026", "f.gz", b"z")
    store = SharedFolder(remote, tmp_path / "shared")
    assert store.get("raw-feed-2026", "f.gz") == b"z"
    assert not (tmp_path / "shared" / "raw-feed-2026").exists()
