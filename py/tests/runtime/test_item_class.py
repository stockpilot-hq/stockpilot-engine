"""Every Job is classed as reading public items or items from the owners' private lists (#281). The class decides what a
Job's log may carry: a private-list Job prints counts, never a name. The class lives in the Job registry (config/jobs.json)."""
from pathlib import Path

from stockpilot.platform.registry import load
from stockpilot.runtime.itemclass import PRIVATE, PUBLIC, item_class

REPO = Path(__file__).resolve().parents[3]
JOBS = REPO / "py" / "stockpilot" / "jobs"


def job_kinds() -> set[str]:
    """Every Job module is a kind that can run."""
    return {p.name for p in JOBS.iterdir() if (p / "__init__.py").exists()}


def test_every_job_kind_is_registered_with_a_class():
    kinds = job_kinds()
    assert "analyse" in kinds
    for kind in kinds:
        assert load()[kind]["class"] in (PUBLIC, PRIVATE), kind
        assert item_class(kind) == load()[kind]["class"]


def test_jobs_whose_items_come_from_the_owners_lists_are_private():
    assert item_class("documents") == PRIVATE


def test_a_kind_nobody_classed_is_treated_as_private():
    assert item_class("a-new-job") == PRIVATE


def test_the_feeds_job_reads_market_wide_flows_so_it_is_public():
    assert item_class("feeds") == PUBLIC
