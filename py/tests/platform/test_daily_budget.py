"""The daily row budget (#330): 50% of the free D1 day over all Jobs and all screen opens.
Reads `config/daily-budget.json`. A total over its cap, a platform Job or a D1-reading route missing from the file, or a
recorded run that reports more rows than its line, fails. If a total fails, fix the route or Job; never raise a cap."""
import importlib
import json
import pkgutil
import re
from pathlib import Path

import stockpilot.jobs as jobs_pkg

ROOT = Path(__file__).resolve().parents[3]
BUDGET = json.loads((ROOT / "config" / "daily-budget.json").read_text())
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


def test_a_recorded_run_reports_no_more_d1_rows_than_its_line(real_run):
    _, reports = real_run
    for name in ("prices_nse", "master", "indices", "flows", "movers", "announcements"):
        rep = reports[name]
        assert rep.ok, rep.error
        d1_written = rep.payloads_sent * 2  # a payload's Part and the run record
        line = BUDGET["jobs"][name]
        assert d1_written <= line["rows_written"], f"{name} wrote {d1_written} D1 rows, its line allows {line['rows_written']}"


def test_the_results_job_sends_a_part_for_each_stock_that_filed_and_no_more(real_run):
    from helpers import REAL_SYMBOLS

    _, reports = real_run
    rep = reports["results"]
    assert rep.ok, rep.error
    assert 0 < rep.payloads_sent <= len(REAL_SYMBOLS)  # the recorded run asks for the 30 recorded stocks, as many Parts at most
    line = BUDGET["jobs"]["results"]
    assert line["platform"] and line["rows_written"] == 0 and "stock payloads" in line["_why"]  # its Parts are in the 'stock payloads' line


def test_the_one_time_backfill_payload_publish_writes_fit_the_free_day_with_the_normal_day(full_run):
    """#388: the first publish after the backfill sends every stock's head and chart Part once. It is one-off, so it is not in the daily
    totals, but that day's writes (the normal day plus this) must stay inside the free 100,000 rows a day."""
    _, reports, parts = full_run
    line = BUDGET["one_time"]["backfill payload publish"]
    stocks = len({k.split(".")[0] for k in parts})
    assert len(parts) == line["parts_per_stock"] * stocks == 60  # the recorded run: 30 stocks, a head and a chart each
    assert line["stocks"] * line["parts_per_stock"] + line["run_record"] == line["rows_written"]
    _, written = totals()
    assert line["rows_written"] + written <= 2 * BUDGET["caps"]["rows_written"], "the backfill day would pass the free D1 day"
    assert reports["stock_chart"].payloads_sent == len(parts)
