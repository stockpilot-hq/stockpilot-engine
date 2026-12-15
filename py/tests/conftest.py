"""Fixtures shared by several test files; a file that needs something different defines its own `db`."""
import fcntl
import os
import pickle
import shutil

import pytest


def built_once(tmp_path_factory, name, build):
    """Builds a long-history fixture once per suite run, however many test workers there are: the first worker to ask builds it into a folder
    shared by all workers (the parent of each worker's own temp folder), the others wait and read it. `build(root)` fills `root` and returns what the
    tests need besides the files (picklable); returns (root, that)."""
    from pathlib import Path

    shared = Path(tmp_path_factory.getbasetemp())
    if os.environ.get("PYTEST_XDIST_WORKER"):
        shared = shared.parent  # a worker's own temp folder sits inside the run's folder
    root, done = shared / f"built_{name}", shared / f"built_{name}.done"
    with open(shared / f"built_{name}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not done.exists():
            root.mkdir()
            done.write_bytes(pickle.dumps(build(root)))
        return root, pickle.loads(done.read_bytes())


@pytest.fixture(scope="session")
def real_run(tmp_path_factory, request):
    """The platform Jobs run once over the whole recorded window on the real recordings: (releases, reports by Job name)."""
    from helpers import REAL_END, REAL_ENV, REAL_START, REAL_SYMBOLS, RESULTS_START, RESULTS_SYMBOLS, real_transport

    from stockpilot.jobs import events, flows, forecast, indices, master, movers, prices_nse, results, stock_chart, stock_list
    from stockpilot.jobs import fundamentals, news_tag
    from stockpilot.model import fake
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases

    def build(root):
        mods = dict(stock_list=stock_list, forecast=forecast, stock_chart=stock_chart, prices_nse=prices_nse, master=master, indices=indices, events=events, flows=flows, movers=movers, results=results, news_tag=news_tag, fundamentals=fundamentals)  # out of order on purpose: the platform runs each Job after what it reads
        asked, inner = [], real_transport()  # the recordings plus the old index's date-range answers made from them (helpers.real_transport)

        def counting(req):
            asked.append(req.url)
            return inner(req)

        mp = pytest.MonkeyPatch()
        mp.setattr(news_tag, "asker", lambda: fake.answer)  # the fake model tags the stories
        write_fit(fit := tmp_path_factory.mktemp("fit") / "forecast_fit.json")
        mp.setattr(forecast, "FIT", fit)  # the families that count and the calibration the Replay would have decided
        try:
            reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=DirReleases(root), env={}, start=REAL_START, end=REAL_END, symbols=REAL_SYMBOLS, sleep=lambda s: None, transport=counting)
        finally:
            mp.undo()
        by_name = {r.name: r for r in reports}
        asked.clear()  # then the results backfill of the five long-history stocks, as production does it: the old index back to 2020 and two years of the integrated filing
        [backfill] = run([Job.from_module("results", results)], releases=DirReleases(root), env={}, start=RESULTS_START, end=REAL_END, symbols=RESULTS_SYMBOLS, sleep=lambda s: None, transport=counting)
        return {**by_name, "results_backfill": backfill}, asked

    root, (reports, asked) = built_once(tmp_path_factory, "real_run", build)
    request.config.real_run_asked = asked
    return DirReleases(root), reports


@pytest.fixture(scope="session")
def real_run_asked(real_run, request):
    """The URLs the results backfill of the recorded run asked for, in order."""
    return request.config.real_run_asked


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
def full_run(tmp_path_factory, real_run, with_master):
    """The recorded run with its price backfill on top, as production runs them (the recent window and `master` first, the long-history recordings
    after): the old and new bhavcopy of the five long-history stocks, then every chart built again over the whole history. Returns (releases, reports
    by Job name; the backfill's own report is `prices_nse_long`)."""
    from helpers import LONG_END, LONG_START, REAL_END, REAL_ENV, REAL_START

    from stockpilot.jobs import master, prices_nse, stock_chart
    from stockpilot.platform import Job, run
    from stockpilot.platform.publish import MODEL_TAG
    from stockpilot.platform.releases import DirReleases

    def build(root):
        shutil.copytree(real_run[0].root, root, dirs_exist_ok=True)
        store = DirReleases(root)
        for name in [n for n in store.assets(MODEL_TAG) if n.startswith("master.")]:
            (root / MODEL_TAG / name).unlink()
        with_master(store)  # the master list of the recent window, known from the day before it, so the old symbols of the backfill resolve
        [long] = run([Job.from_module("prices_nse", prices_nse)], releases=store, env=REAL_ENV, start=LONG_START, end=LONG_END)
        mods = dict(master=master, stock_chart=stock_chart)  # the recent window again on top of the backfill, as the next morning's run does
        reports = {r.name: r for r in run([Job.from_module(n, m) for n, m in mods.items()], releases=store, env=REAL_ENV, start=REAL_START, end=REAL_END)}
        return {**reports, "prices_nse": real_run[1]["prices_nse"], "prices_nse_long": long}

    root, reports = built_once(tmp_path_factory, "full_run", build)
    return DirReleases(root), reports


@pytest.fixture(scope="session")
def long_run(full_run):
    """The backfill's prices (the long-history recordings): (releases, the backfill's report). The recent window sits on top, as in production."""
    return full_run[0], full_run[1]["prices_nse_long"]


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


COUNTING = ("momentum", "low_volatility", "near_high")


def write_fit(path, counting=COUNTING):
    """A Forecast fit of its own for a test (`data/forecast_fit.json` is the Replay's): the given families count, and the calibration tells 40% to 60%."""
    from stockpilot.forecast import Calibration, ReliabilityBin
    from stockpilot.forecast.families import FAMILIES
    from stockpilot.forecast.family_test import Result
    from stockpilot.forecast.fit import Fit, save

    families = tuple(Result(f.name, f.grade, "passed" if f.name in counting else "failed", 40, 0.05, 0.6, 0.02, 3.0) for f in FAMILIES)
    hit = tuple(0.40 + 0.2 * i / 9 for i in range(10))
    save(path, Fit("2026-12-03", tuple(counting), Calibration(hit, (100,) * 10), families, tuple(ReliabilityBin(b + 1, 100, hit[b], hit[b]) for b in range(10))))


@pytest.fixture(scope="module")
def a_fit(tmp_path_factory):
    """The forecast Job reads a fit of the test's own for the whole module."""
    from stockpilot.jobs import forecast

    path = tmp_path_factory.mktemp("fit") / "forecast_fit.json"
    write_fit(path)
    mp = pytest.MonkeyPatch()
    mp.setattr(forecast, "FIT", path)
    yield path
    mp.undo()
