"""Every Job's items are public or private (#281), and the class comes from the Job registry (config/jobs.json): a private-list
Job prints counts, never a name."""
from stockpilot.platform import registry
from stockpilot.runtime.itemclass import PRIVATE, PUBLIC, item_class


def test_every_registered_job_has_a_class():
    for name in registry.entries():
        assert item_class(name) in (PUBLIC, PRIVATE), name


def test_jobs_whose_items_come_from_the_owners_lists_are_private():
    assert item_class("documents") == PRIVATE


def test_a_kind_nobody_registered_is_treated_as_private():
    assert item_class("a-new-job") == PRIVATE


def test_the_feeds_job_reads_market_wide_flows_so_it_is_public():
    assert item_class("feeds") == PUBLIC
