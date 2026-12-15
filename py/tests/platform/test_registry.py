"""The Job registry (ADR 0026 B2): one file, `config/jobs.json`, maps every Job to its group, privacy class and environment.
Adding a Job is its module plus one registry line. These checks fail on drift in either direction, and on a bad AFTER."""
import pytest

from stockpilot.platform import registry as R

PUBLIC_NONE = {"group": "g", "privacy": "public", "environment": "none"}


def entries(**names):
    return {n: R.Entry(n, **{**PUBLIC_NONE, **over}) for n, over in names.items()}


def test_a_job_module_nobody_registered_fails():
    found = R.problems(entries(a={}), modules={"a", "b"}, after={})
    assert any("b" in p and "no registry entry" in p for p in found)


def test_a_registry_entry_with_no_module_fails():
    found = R.problems(entries(a={}, ghost={}), modules={"a"}, after={})
    assert any("ghost" in p and "no module" in p for p in found)


def test_an_after_naming_an_unknown_job_fails():
    found = R.problems(entries(a={}), modules={"a"}, after={"a": ("nope",)})
    assert any("nope" in p and "unknown" in p for p in found)


def test_an_after_cycle_fails():
    found = R.problems(entries(a={}, b={}), modules={"a", "b"}, after={"a": ("b",), "b": ("a",)})
    assert any("cycle" in p for p in found)


def test_a_bad_privacy_class_or_environment_fails():
    assert R.problems(entries(a={"privacy": "secret"}), modules={"a"}, after={})
    assert R.problems(entries(a={"environment": "prod"}), modules={"a"}, after={})


def test_a_job_listed_before_the_job_it_follows_is_a_problem():
    # the registry order is the run order (and the email's order), so it must put a Job after the ones it follows
    assert any("order" in p for p in R.problems(entries(b={}, a={}), modules={"a", "b"}, after={"b": ("a",)}))


def test_a_consistent_registry_has_no_problems():
    assert R.problems(entries(a={}, b={}), modules={"a", "b"}, after={"b": ("a",)}) == []


def test_the_repo_registry_matches_the_job_modules_on_disk():
    assert R.check() == []


def test_a_group_runs_every_job_in_it_in_registry_order():
    reg = entries(a={"group": "morning"}, b={"group": "other"}, c={"group": "morning"})
    assert R.expand(["morning"], reg) == ["a", "c"]


def test_job_names_and_groups_mix_without_repeats():
    reg = entries(a={"group": "morning"}, b={"group": "other"}, c={"group": "morning"})
    assert R.expand(["b", "morning", "a"], reg) == ["a", "b", "c"]


def test_a_name_that_is_neither_a_job_nor_a_group_is_refused():
    with pytest.raises(R.Unregistered, match="nope"):
        R.expand(["nope"], entries(a={}))


def test_the_morning_group_is_the_jobs_the_email_checks_plus_the_flows_saver():
    assert R.expand(["morning"]) == ["feeds", "prices_nse", "master", "indices", "events", "flows", "surveillance",
                                      "movers", "news_tag", "stock_chart", "forecast", "model_read", "stock_list", "live_scorer"]


def test_privacy_and_environment_come_from_the_registry():
    assert R.privacy("documents") == "private" and R.privacy("forecast") == "public"
    assert R.environment_for(["forecast", "model_read"]) == "models" and R.environment_for(["forecast"]) == "none"
    assert R.privacy("not_registered") == "private"  # unknown stays quiet


# A derived view is its own kind: a section built from the model tables, with no source and no table of its own.
def test_a_job_is_a_fetching_job_unless_the_registry_says_derived():
    assert R.Entry("a", **PUBLIC_NONE).kind == "job"
    assert R.problems(entries(a={"kind": "derived"}), modules={"a"}, after={}, declares={"a": frozenset()}) == []


def test_an_unknown_kind_fails():
    assert any("kind" in p for p in R.problems(entries(a={"kind": "view"}), modules={"a"}, after={}))


def test_a_derived_view_declaring_sources_a_transform_or_an_output_fails():
    found = R.problems(entries(a={"kind": "derived"}), modules={"a"}, after={}, declares={"a": frozenset({"SOURCES", "transform"})})
    assert len(found) == 1 and "SOURCES" in found[0] and "transform" in found[0]


def test_a_derived_view_loads_with_no_source_no_rows_and_the_sections_it_declares():
    from types import SimpleNamespace

    from stockpilot.platform.job import Job

    job = Job.from_module("view", SimpleNamespace(AFTER=("prices_nse",), SECTIONS=()), kind="derived")
    assert job.sources == {} and job.after == ("prices_nse",) and job.transform({}) == [] and job.output.table == "view"


def test_the_repo_derived_views_are_the_built_only_jobs():
    kinds = {n: e.kind for n, e in R.entries().items()}
    assert sorted(n for n, k in kinds.items() if k == "derived") == ["forecast", "movers", "stock_chart", "stock_list"]


def test_the_score_source_defaults_to_the_average_and_only_the_two_known_ones_are_allowed():
    assert R.Entry("a", **PUBLIC_NONE).score == "average"
    assert R.problems(entries(a={"score": "lightgbm"}), modules={"a"}, after={}) == []
    assert any("score" in p for p in R.problems(entries(a={"score": "forest"}), modules={"a"}, after={}))
