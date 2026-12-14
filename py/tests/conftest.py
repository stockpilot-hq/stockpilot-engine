"""Fixtures shared by several test files; a file that needs something different defines its own `db`."""
import pytest


@pytest.fixture(scope="session")
def real_run(tmp_path_factory):
    """The platform Jobs run once over the whole recorded window on the real recordings: (releases, reports by Job name)."""
    from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS, real_transport

    from stockpilot.jobs import events, flows, indices, master, movers, prices_nse, rank, results, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path_factory.mktemp("real_run"))
    mods = dict(prices_nse=prices_nse, master=master, indices=indices, events=events, flows=flows, movers=movers, stock_chart=stock_chart, rank=rank, results=results)
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env={}, start=REAL_START, end=REAL_END, symbols=REAL_SYMBOLS, sleep=lambda s: None, transport=real_transport())  # the recordings plus the old index's date-range answers made from them (helpers.real_transport)
    return store, {r.name: r for r in reports}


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

    store = DirReleases(tmp_path_factory.mktemp("long_run"))
    with_master(store)
    [rep] = run([Job.from_module("prices_nse", prices_nse)], releases=store, env=REAL_ENV, start=LONG_START, end=LONG_END)
    return store, rep


@pytest.fixture(scope="session")
def full_run(tmp_path_factory, with_master):
    """The backfill, then the recent window, as production runs them: the long-history recordings first, then the recent set on top.
    Returns (releases, reports by Job name)."""
    from helpers import LONG_END, LONG_START, REAL_END, REAL_ENV, REAL_START

    from stockpilot.jobs import master, prices_nse, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path_factory.mktemp("full_run"))
    with_master(store)
    run([Job.from_module("prices_nse", prices_nse)], releases=store, env=REAL_ENV, start=LONG_START, end=LONG_END)
    mods = dict(prices_nse=prices_nse, master=master, stock_chart=stock_chart)
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END)
    return store, {r.name: r for r in reports}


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
