"""Each release file is fetched once a run, however many Jobs read it (ADR 0024), and the table reader changes no table's contents.
The replay is the recorded morning on the shared recorded run, behind the run's shared folder over a store that counts reads."""
import shutil

import pytest
from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS

from stockpilot.jobs import events, flows, indices, master, movers, news_tag, prices_nse, rank, stock_call, stock_chart, stock_list
from stockpilot.model import fake
from stockpilot.platform import Job, run
from stockpilot.platform.model_store import SharedFolder
from stockpilot.platform.publish import MODEL_TAG, ModelReader, read_table
from stockpilot.platform.releases import DirReleases


@pytest.fixture(scope="module")
def morning(real_run, tmp_path_factory):
    """The morning's Jobs replayed on a copy of the recorded run, through a shared folder over a counting store: (the counting store, the reports)."""
    shutil.copytree(real_run[0].root, root := tmp_path_factory.mktemp("remote"), dirs_exist_ok=True)
    remote = DirReleases(root)
    mp = pytest.MonkeyPatch()
    mp.setattr(news_tag, "asker", lambda: fake.answer)
    mods = dict(stock_list=stock_list, rank=rank, stock_call=stock_call, stock_chart=stock_chart, prices_nse=prices_nse, master=master, indices=indices, events=events, flows=flows, movers=movers, news_tag=news_tag)
    try:
        reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=SharedFolder(remote, tmp_path_factory.mktemp("shared")), env=REAL_ENV, start=REAL_START, end=REAL_END, symbols=REAL_SYMBOLS)
    finally:
        mp.undo()
    return remote, reports


def test_a_replayed_morning_fetches_each_release_file_at_most_once(morning):
    remote, reports = morning
    assert all(r.ok for r in reports), [(r.name, r.error) for r in reports if not r.ok]
    assert sum(remote.reads.values()) > 0
    assert {file: n for file, n in remote.reads.items() if n > 1} == {}


def test_movers_asks_the_manifest_for_the_newest_day_and_fetches_no_year_file_it_reads_no_rows_from(real_run, tmp_path):
    shutil.copytree(real_run[0].root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    assert ModelReader(store).newest("prices_raw") == REAL_END
    assert [name for _, name in store.reads] == ["prices_raw.manifest.json"]


def test_every_table_reads_the_same_through_the_table_reader_as_through_the_plain_file_reader(real_run):
    store = real_run[0]
    tables = sorted({n.split(".")[0] for n in store.assets(MODEL_TAG) if n.endswith(".parquet")})
    assert tables
    reader = ModelReader(store)
    for table in tables:
        old = read_table(store, table)
        new = reader.rows(table)
        key = lambda r: repr(sorted(r.items(), key=str))  # noqa: E731 - rows are compared whole, in any order
        assert sorted(map(key, new)) == sorted(map(key, old)), table
