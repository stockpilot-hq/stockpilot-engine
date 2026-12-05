"""Fixtures shared by several test files; a file that needs something different defines its own `db`."""
import pytest


@pytest.fixture(scope="session")
def real_run(tmp_path_factory):
    """The platform Jobs run once over the whole recorded window on the real recordings: (releases, reports by Job name)."""
    from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS

    from stockpilot.jobs import announcements, flows, indices, master, movers, prices_nse, rank, results, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    class Sink:  # a payload sink that only counts, so each report says how many D1 payloads a day's run would send
        def publish(self, key, envelope):
            pass

        def publish_stock(self, as_of, parts):
            pass

    store = DirReleases(tmp_path_factory.mktemp("real_run"))
    mods = dict(prices_nse=prices_nse, master=master, indices=indices, announcements=announcements, flows=flows, movers=movers, stock_chart=stock_chart, rank=rank, results=results)
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END, payload_sink=Sink(), symbols=REAL_SYMBOLS)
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
    Returns (releases, reports by Job name, the sink's stock Parts)."""
    from helpers import LONG_END, LONG_START, REAL_END, REAL_ENV, REAL_START

    from stockpilot.jobs import master, prices_nse, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    class Sink:
        def __init__(self):
            self.parts = {}

        def publish(self, key, envelope):
            pass

        def publish_stock(self, as_of, parts):
            self.parts.update(parts)

    store, sink = DirReleases(tmp_path_factory.mktemp("full_run")), Sink()
    with_master(store)
    run([Job.from_module("prices_nse", prices_nse)], releases=store, env=REAL_ENV, start=LONG_START, end=LONG_END)
    mods = dict(prices_nse=prices_nse, master=master, stock_chart=stock_chart)
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END, payload_sink=sink)
    return store, {r.name: r for r in reports}, sink.parts


# Tests that read the private tree (ops/, docs/, .github/), which the public code copy does not carry (publish.py allow list).
# In the private repo they all run; in the public copy they skip with this message instead of failing.
_NEEDS_PRIVATE_TREE = (
    "tests/test_ops.py", "tests/test_wrangler_path.py", "tests/test_heartbeat.py", "tests/test_publish.py::test_public_workflows_exist",
    "tests/test_publish.py::test_keep_alive_is_scheduled", "tests/jobs/test_vmjobs.py::test_the_timer_unit_is_a_oneshot",
    "tests/sources/test_history.py::test_public_workflows_parse", "tests/verify/test_model_checks.py::test_the_real_baseline_table",
    "tests/jobs/test_modelfix.py::test_the_batch_is_small_and_the_worst_case_job_fits_inside_the_unit_timeout",
    "tests/test_publish.py::test_data_jobs_no_longer_live_in_the_private_workflows_folder",
)


def pytest_collection_modifyitems(config, items):
    root = config.rootpath
    if (root / "ops").is_dir() and (root / "docs").is_dir():
        return
    skip = pytest.mark.skip(reason="needs ops/ and docs/, which are not in the public code copy")
    for item in items:
        if item.nodeid.startswith(_NEEDS_PRIVATE_TREE):
            item.add_marker(skip)
