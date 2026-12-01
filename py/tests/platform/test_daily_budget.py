"""The daily row budget (#330): 50% of the free D1 day over all Jobs and all screen opens.
Reads `config/daily-budget.json`. A total over its cap, a platform Job or a D1-reading route missing from the file, or a
recorded run that reports more rows than its line, fails. If a total fails, fix the route or Job; never raise a cap."""
import importlib
import json
import pkgutil
import re
from pathlib import Path

import pytest

import stockpilot.jobs as jobs_pkg
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response, record_into
from stockpilot.platform.releases import DirReleases

ROOT = Path(__file__).resolve().parents[3]
BUDGET = json.loads((ROOT / "config" / "daily-budget.json").read_text())
FIX = ROOT / "py" / "tests" / "fixtures"
ROUTE = re.compile(r'app\.get\(\s*["`]([^"`]+)["`]\s*,\s*(?:ctx\.guard\.person\b|person\b|ownerOnly\(ctx\))')


def totals():
    ceiling = {n: r["ceiling"] for n, r in BUDGET["routes"].items()}
    opens = BUDGET["opens_per_day"]
    read = sum(opens[s] * sum(ceiling[r] for r in BUDGET["screens"][s]) for s in opens)
    jobs = [v for k, v in BUDGET["jobs"].items() if not k.startswith("_")]
    return read + sum(j["rows_read"] for j in jobs), sum(j["rows_written"] for j in jobs)


def test_the_day_stays_inside_half_the_free_limits(capsys):
    read, written = totals()
    caps = BUDGET["caps"]
    with capsys.disabled():
        print(f"\ndaily budget: rows read {read:,} of {caps['rows_read']:,} ({read / caps['rows_read']:.0%}), "
              f"rows written {written:,} of {caps['rows_written']:,} ({written / caps['rows_written']:.0%})")
    assert read <= caps["rows_read"], f"{read:,} rows read a day, over the cap {caps['rows_read']:,}: fix a route or Job, never the cap"
    assert written <= caps["rows_written"], f"{written:,} rows written a day, over the cap {caps['rows_written']:,}: fix a Job, never the cap"


def test_300_opens_a_day_and_every_screen_names_known_routes():
    assert sum(BUDGET["opens_per_day"].values()) == 300
    assert set(BUDGET["screens"]) == set(BUDGET["opens_per_day"])
    for screen, names in BUDGET["screens"].items():
        assert set(names) <= set(BUDGET["routes"]), f"{screen} names a route the file does not define"


def test_every_d1_reading_person_route_is_in_the_file():
    listed = {p for r in BUDGET["routes"].values() for p in r["paths"]} | set(BUDGET["not_on_a_screen_open"]["paths"])
    found = {m for f in sorted((ROOT / "api" / "src").glob("*/routes.ts")) for m in ROUTE.findall(f.read_text()) if m.startswith(("/api", "/kite"))}
    missing = sorted(found - listed)
    assert not missing, f"routes read D1 but have no line in config/daily-budget.json: {missing}"
    stale = sorted(listed - found)
    assert not stale, f"config/daily-budget.json names routes that no longer exist: {stale}"


def platform_jobs():
    names = []
    for m in pkgutil.iter_modules(jobs_pkg.__path__):
        if m.ispkg:
            mod = importlib.import_module(f"stockpilot.jobs.{m.name}")
            if hasattr(mod, "SOURCES") and hasattr(mod, "OUTPUT"):
                names.append(m.name)
    return names


def test_every_platform_job_has_a_line():
    names = platform_jobs()
    assert {"prices_nse", "indices", "flows", "movers", "announcements"} <= set(names)
    missing = [n for n in names if not BUDGET["jobs"].get(n, {}).get("platform")]
    assert not missing, f"platform Jobs with no line in config/daily-budget.json: {missing}"


A, A4 = "https://nsearchives.nseindia.com", "https://nsearchives.nseindia.in"
FILES = {
    f"{A}/content/cm/BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip": FIX / "prices_nse" / "BhavCopy_NSE_CM_0_0_0_20261120_F_0000.csv.zip",
    f"{A}/products/content/sec_bhavdata_full_20112026.csv": FIX / "prices_nse" / "sec_bhavdata_full_20112026.csv",
    f"{A4}/content/indices/ind_close_all_20112026.csv": FIX / "ind_close_all_20112026.csv",
    "https://github.com/stockpilot-hq/stockpilot-engine/releases/download/raw-flows/flows-2026-11-20.json.zst": FIX / "flows" / "flows-2026-11-20.json.zst",
    "https://www.nseindia.in/api/corporate-announcements?index=equities&from_date=20-11-2026&to_date=20-11-2026": FIX / "announcements" / "nse_20112026.json",
    "https://www.bseindia.com/data/xml/announcements.xml": FIX / "announcements" / "bse_announcements.xml",
}


class _Sink:
    def publish(self, key, envelope):
        pass


@pytest.fixture
def recorded(tmp_path):
    rec = record_into(tmp_path / "rec", lambda r: Response(200, FILES[r.url].read_bytes()))
    for url in FILES:
        rec(Request(url))
    return {"STOCKPILOT_REPLAY": str(tmp_path / "rec")}


def test_a_recorded_run_reports_no_more_d1_rows_than_its_line(tmp_path, recorded):
    mods = {n: importlib.import_module(f"stockpilot.jobs.{n}") for n in ("prices_nse", "indices", "flows", "movers", "announcements")}
    reports = run([Job.from_module(n, m) for n, m in mods.items()], releases=DirReleases(tmp_path / "rel"), env=recorded,
                  start="2026-11-20", end="2026-11-20", sleep=lambda s: None, payload_sink=_Sink())
    for rep in reports:
        assert rep.ok, rep.error
        d1_written = rep.payloads_sent * 2  # a payload's Part and the run record
        line = BUDGET["jobs"][rep.name]
        assert d1_written <= line["rows_written"], f"{rep.name} wrote {d1_written} D1 rows, its line allows {line['rows_written']}"
