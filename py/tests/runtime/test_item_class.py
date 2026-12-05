"""Every Job is classed as reading public items or items from the owners' private lists (#281). The class decides what a
Job's log may carry: a private-list Job prints counts, never a name."""
import re
from pathlib import Path

from stockpilot.runtime.itemclass import PRIVATE, PUBLIC, item_class

REPO = Path(__file__).resolve().parents[3]
JOBS = REPO / "py" / "stockpilot" / "jobs"
WORKFLOWS = REPO / ".github" / "workflows"


def job_kinds() -> set[str]:
    """Every kind that can run: a jobs package that defines `run`, or a kind a workflow names."""
    kinds = {p.parent.name for p in JOBS.glob("*/__init__.py") if re.search(r"^def run\(", p.read_text(), re.MULTILINE)}
    for wf in WORKFLOWS.glob("*.yml"):
        text = wf.read_text()
        kinds |= set(re.findall(r"^\s+kind: ([a-z0-9_]+)\s*$", text, re.MULTILINE))
        kinds |= set(re.findall(r"stockpilot\.runtime ([a-z0-9_]+)", text))
    return kinds


def test_every_job_kind_is_classed():
    kinds = job_kinds()
    assert {"usprices", "dividends", "calendar", "news"} <= kinds
    for kind in kinds:
        assert item_class(kind) in (PUBLIC, PRIVATE), kind


def test_jobs_whose_items_come_from_the_owners_lists_are_private():
    assert {k for k in job_kinds() if item_class(k) == PRIVATE} == {"usprices", "dividends", "history"}


def test_a_kind_nobody_classed_is_treated_as_private():
    assert item_class("a-new-job") == PRIVATE


def test_the_feeds_job_reads_market_wide_flows_so_it_is_public():
    assert item_class("feeds") == PUBLIC
