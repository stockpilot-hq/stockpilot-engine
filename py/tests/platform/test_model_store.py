"""The model store (ADR 0024): a run downloads each model file once into a local folder that every Job of the run reads."""
import shutil
from collections import Counter

from stockpilot.platform.releases import CachedStore, DirReleases


class Counting(DirReleases):
    """A remote that counts downloads, standing in for GitHub Releases."""

    def __init__(self, root):
        super().__init__(root)
        self.downloads: Counter = Counter()

    def get(self, tag, name):
        self.downloads[(tag, name)] += 1
        return super().get(tag, name)


def test_a_model_file_is_downloaded_once_however_often_it_is_read(tmp_path):
    remote = Counting(tmp_path / "remote")
    remote.put("model", "master.parquet", b"v1")
    store = CachedStore(remote, tmp_path / "run")
    assert [store.get("model", "master.parquet") for _ in range(3)] == [b"v1"] * 3
    assert remote.downloads[("model", "master.parquet")] == 1


def test_a_written_file_reads_back_without_a_download_and_reaches_the_remote(tmp_path):
    remote = Counting(tmp_path / "remote")
    store = CachedStore(remote, tmp_path / "run")
    store.put("model", "rank.parquet", b"v2")
    assert store.get("model", "rank.parquet") == b"v2"
    assert remote.downloads[("model", "rank.parquet")] == 0
    assert remote.get("model", "rank.parquet") == b"v2"


def test_a_file_that_does_not_exist_reads_as_none(tmp_path):
    assert CachedStore(Counting(tmp_path / "remote"), tmp_path / "run").get("model", "nope.parquet") is None


def test_raw_files_are_not_kept_in_the_folder(tmp_path):
    remote = Counting(tmp_path / "remote")
    remote.put("raw-src-2026", "a.gz", b"raw")
    store = CachedStore(remote, tmp_path / "run")
    store.get("raw-src-2026", "a.gz")
    assert not (tmp_path / "run" / "raw-src-2026").exists()


def test_a_morning_run_on_the_recorded_data_downloads_each_model_file_once(real_run, tmp_path):
    from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS

    from stockpilot.jobs import master, rank, stock_chart
    from stockpilot.platform import Job, run

    built, _ = real_run
    shutil.copytree(built.root, tmp_path / "remote")
    remote = Counting(tmp_path / "remote")
    jobs = [Job.from_module(n, m) for n, m in dict(master=master, stock_chart=stock_chart, rank=rank).items()]
    run(jobs, releases=CachedStore(remote, tmp_path / "run"), env=REAL_ENV, start=REAL_START, end=REAL_END, symbols=REAL_SYMBOLS)
    model = {k: n for k, n in remote.downloads.items() if k[0] == "model"}
    assert model and max(model.values()) == 1, model
