"""Fixtures shared by several test files; a file that needs something different defines its own `db`."""
import fcntl
import pickle
import shutil

import pytest


def built_once(tmp_path_factory, name, build):
    """Builds a long-history fixture once per suite run, however many test workers there are: the first worker to ask builds it into a folder
    shared by all workers (the parent of each worker's own temp folder), the others wait and read it. `build(root)` fills `root` and returns what the
    tests need besides the files (picklable); returns (root, that)."""
    from pathlib import Path

    shared = Path(tmp_path_factory.getbasetemp()).parent
    root, done = shared / f"built_{name}", shared / f"built_{name}.done"
    with open(shared / f"built_{name}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not done.exists():
            root.mkdir()
            done.write_bytes(pickle.dumps(build(root)))
        return root, pickle.loads(done.read_bytes())


@pytest.fixture(scope="session")
def real_run(tmp_path_factory):
    """The platform Jobs run once over the whole recorded window on the real recordings: (releases, reports by Job name)."""
    from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS, real_transport

    from stockpilot.jobs import events, flows, indices, master, movers, prices_nse, rank, results, stock_call, stock_chart, stock_list
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    def build(root):
        mods = dict(stock_list=stock_list, rank=rank, stock_call=stock_call, stock_chart=stock_chart, prices_nse=prices_nse, master=master, indices=indices, events=events, flows=flows, movers=movers, results=results)  # out of order on purpose: the platform runs each Job after what it reads
        reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=DirReleases(root), env={}, start=REAL_START, end=REAL_END, symbols=REAL_SYMBOLS, sleep=lambda s: None, transport=real_transport())  # the recordings plus the old index's date-range answers made from them (helpers.real_transport)
        return {r.name: r for r in reports}

    root, reports = built_once(tmp_path_factory, "real_run", build)
    return DirReleases(root), reports


@pytest.fixture(scope="session")
def with_master(real_run):
    """Puts the master list of the recent window into a store. The long recordings hold prices from before ISINs existed, which only
    resolve through the master list's old symbols (ADR 0024): production runs the recent window and `master` before a backfill."""
    from datetime import date, timedelta

    from helpers import REAL_START

    from stockpilot.jobs import master
    from stockpilot.platform.publish import publish_table, read_table

    rows = read_table(real_run[0], "master")
    known = (date.fromisoformat(REAL_START) - timedelta(days=1)).isoformat()  # an earlier run's master: a rerun over the window appends its changes
    return lambda store: publish_table(store, master.OUTPUT, rows, known_from=known)


@pytest.fixture(scope="session")
def long_run(tmp_path_factory, with_master):
    """prices_nse over every recorded day before the recent set (old and new bhavcopy, the five long-history stocks): (releases, report)."""
    from helpers import LONG_END, LONG_START, REAL_ENV

    from stockpilot.jobs import prices_nse
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    def build(root):
        store = DirReleases(root)
        with_master(store)
        [rep] = run([Job.from_module("prices_nse", prices_nse)], releases=store, env=REAL_ENV, start=LONG_START, end=LONG_END)
        return rep

    root, rep = built_once(tmp_path_factory, "long_run", build)
    return DirReleases(root), rep


@pytest.fixture(scope="session")
def full_run(tmp_path_factory, long_run):
    """The backfill, then the recent window, as production runs them: the long-history recordings first, then the recent set on top.
    Returns (releases, reports by Job name)."""
    from helpers import LONG_END, LONG_START, REAL_END, REAL_ENV, REAL_START

    from stockpilot.jobs import master, prices_nse, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    def build(root):
        shutil.copytree(long_run[0].root, root, dirs_exist_ok=True)  # the backfill is the long run
        store = DirReleases(root)
        mods = dict(prices_nse=prices_nse, master=master, stock_chart=stock_chart)
        reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END)
        return {r.name: r for r in reports}

    root, reports = built_once(tmp_path_factory, "full_run", build)
    return DirReleases(root), reports


def pytest_collection_modifyitems(config, items):
    """Tests that read the repo's `.github/` tree skip when `py/` is run apart from the repo; in the repo they all run."""
    from repo_root_tests import repo_root_tests

    root = config.rootpath
    if (root.parent / ".github").is_dir():
        return
    named = tuple(f"tests/{name}" for name in repo_root_tests(root / "tests"))
    skip = pytest.mark.skip(reason="needs the repo's .github/ beside py/")
    for item in items:
        if item.nodeid.startswith(named):
            item.add_marker(skip)
