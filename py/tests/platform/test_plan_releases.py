"""The plan job of run.yml creates every raw release before the 20 legs start (#388), and a first run starts at the earliest day."""
import re
from pathlib import Path

from fakes_platform import FakeSource, ok

from stockpilot.jobs import prices_nse
from stockpilot.platform import Job, run
from stockpilot.platform.job import Output, Source
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.runner import plan_tags


def test_the_plan_names_one_release_per_source_per_year_the_window_touches():
    job = Job.from_module("prices_nse", prices_nse)
    tags = plan_tags([job], DirReleases("/nonexistent"), start="2023-12-28", end="2025-01-03")
    assert tags == ["raw-n1-2023", "raw-n1-2024", "raw-n1-2025", "raw-n2-2023", "raw-n2-2024", "raw-n2-2025"]


def test_the_plan_starts_at_each_sources_first_day_when_there_is_no_from_and_no_watermark(tmp_path):
    job = Job.from_module("prices_nse", prices_nse)
    tags = plan_tags([job], DirReleases(tmp_path), start=None, end="2020-01-03")
    assert "raw-n2-1994" in tags and "raw-n2-2020" in tags and "raw-n1-2019" in tags and "raw-n1-2018" not in tags


def test_ensure_releases_creates_them_before_any_leg_writes(tmp_path):
    store = DirReleases(tmp_path)
    store.ensure_all(["raw-n2-2006", "raw-n2-2007"])
    store.ensure_all(["raw-n2-2006"])  # safe to repeat
    assert sorted(p.name for p in tmp_path.iterdir()) == ["raw-n2-2006", "raw-n2-2007"]


def test_a_first_run_with_no_from_starts_at_the_earliest_day_of_its_sources(tmp_path):
    seen = []

    def urls(window):
        seen.append(window.start)
        return []

    job = Job("early", {"s": Source("s", urls, first_day="2006-01-02")}, lambda raw: [], Output(table="early_t", key=(), columns={"a": "string"}))
    run([job], releases=DirReleases(tmp_path), transport=FakeSource({}), env={}, end="2006-01-10", sleep=lambda s: None)
    assert seen == ["2006-01-02"]


def test_run_yml_plan_job_creates_the_releases_before_the_legs_start():
    text = (Path(__file__).parents[3] / ".github/workflows/run.yml").read_text()
    plan = text.split("  plan:")[1].split("  fetch:")[0]
    assert "--ensure-releases" in plan
    assert re.search(r"fetch:\s+needs: plan", text)
