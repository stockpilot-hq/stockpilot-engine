"""Source health and honest Job status (spec #640, ADR 0030): a Job run through the platform runner with fake adapters reports amber below its
coverage threshold, every source gets one outcome row per run sent with the Job summaries (never a KV key), and the content check fails a run
whose screens would say "No view yet" for every stock."""
import json
import re
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest
from fakes_platform import FakeSource, feed_job, ok
from test_held_writes import FakeWorker

from stockpilot.platform import content_check, registry, run
from stockpilot.platform.job import Job, Output, Policy
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.report import JobReport, SourceTally, post_summaries, render
from stockpilot.platform.source_health import SYSTEMS, source_rows, system_of
from stockpilot.sources.outcome import Changed, rows_or_fail

DAY = "2026-11-20"
GOOD = {"https://feed.test/a": [ok(b"x,1")], "https://feed.test/b": [ok(b"y,2")]}
HALF = {"https://feed.test/a": [ok(b"x,1")]}  # b is a 404: nothing for that ask (Absent)


def go(jobs, tmp_path, src, **kw):
    return run(jobs, releases=DirReleases(tmp_path), transport=src, sleep=lambda s: None, env={}, end=DAY, start=DAY, **kw)


def refusing_job(threshold):
    return replace(feed_job(), threshold=threshold)


def test_a_job_below_its_coverage_threshold_reports_amber_not_ok(tmp_path):
    src = FakeSource(GOOD, refuse_runners=frozenset())  # both answer
    src.script["https://feed.test/b"] = [__import__("stockpilot.platform.client", fromlist=["Response"]).Response(403, b"no")]
    [rep] = go([refusing_job(0.8)], tmp_path, src)
    assert rep.ok and rep.coverage == 0.5 and rep.status == "partial"
    assert "coverage 50% under the 80% it needs" in rep.detail


def test_a_job_at_or_above_its_threshold_is_ok(tmp_path):
    [rep] = go([refusing_job(0.5)], tmp_path, FakeSource(HALF))  # one answer, one Absent: both count as answered
    assert rep.coverage == 1.0 and rep.status == "ok"


def test_a_job_with_no_threshold_is_never_partial_for_coverage(tmp_path):
    src = FakeSource(GOOD)
    src.script["https://feed.test/b"] = [__import__("stockpilot.platform.client", fromlist=["Response"]).Response(403, b"no")]
    [rep] = go([feed_job()], tmp_path, src)
    assert rep.status == "ok"


def test_a_failed_job_is_error_and_a_held_write_is_partial():
    assert JobReport("j", ok=False, error="boom").status == "error"
    assert JobReport("j", held=2).status == "partial" and JobReport("j", held=2).detail == "2 writes held"


def test_the_run_summary_lists_outcomes_by_source(tmp_path):
    reports = go([feed_job()], tmp_path, FakeSource(HALF))
    text = render(reports)
    assert "source feed: 2 asked, 1 answered, 1 absent, 0 refused" in text


def test_source_rows_count_outcomes_per_source_across_jobs():
    a = JobReport("a", sources={"nse_archives": SourceTally(asked=3, answered=2, absent=1)})
    b = JobReport("b", sources={"nse_archives": SourceTally(asked=2, answered=1, refused=1), "bse": SourceTally(asked=1, answered=1)})
    rows = {r["source"]: r for r in source_rows([a, b])}
    assert rows["nse_archives"] == {"source": "nse_archives", "asked": 5, "answered": 3, "absent": 1, "refused": 1, "changed": None, "short": False}
    assert rows["bse"]["asked"] == 1


def test_a_source_used_by_a_job_below_its_threshold_is_short():
    a = JobReport("a", sources={"yahoo": SourceTally(asked=10, answered=5, refused=5)}, coverage=0.5, threshold=0.9)
    assert [r["short"] for r in source_rows([a])] == [True]


def test_a_stock_share_under_the_threshold_keeps_the_job_amber_though_every_ask_was_answered(tmp_path):
    job = replace(feed_job(), threshold=0.95, stock_coverage=lambda rows, tables: 0.5)
    [rep] = go([job], tmp_path, FakeSource({"https://feed.test/a": [ok(b"x,1")], "https://feed.test/b": [ok(b"y,2")]}))
    assert rep.ok and rep.sources["feed"].refused == 0 and rep.coverage == 0.5 and rep.status == "partial"
    assert "coverage 50% under the 95% it needs" in rep.detail


def test_only_the_sources_under_the_threshold_are_short():
    job = JobReport("a", coverage=0.5, threshold=0.9, sources={"yahoo": SourceTally(asked=10, answered=5, refused=5), "bse": SourceTally(asked=4, answered=4),
                                                               "raw_store": SourceTally(asked=1, answered=1)})
    assert {r["source"]: r["short"] for r in source_rows([job])} == {"yahoo": True, "bse": False, "raw_store": False}


def test_with_every_source_answering_a_short_job_blames_its_outside_sources_not_the_raw_store():
    job = JobReport("a", coverage=0.5, threshold=0.9, sources={"yahoo": SourceTally(asked=10, answered=10), "raw_store": SourceTally(asked=1, answered=1)})
    assert {r["source"]: r["short"] for r in source_rows([job])} == {"yahoo": True, "raw_store": False}


def test_a_changed_answer_fails_the_job_and_marks_its_source_changed(tmp_path):
    def transform(raw):
        rows_or_fail("NSE archives bhavcopy", Changed("bhavcopy: no column 'CLOSE'"))
        return []

    job = Job.from_module("c", SimpleNamespace(SOURCES=feed_job().sources.values(), transform=transform, OUTPUT=Output("c_t", ("k",), {"k": "string"})))
    [rep] = go([job], tmp_path, FakeSource(GOOD))
    assert not rep.ok and rep.status == "error"
    assert [(r["source"], r["changed"]) for r in source_rows([rep]) if r["changed"]] == [("nse_archives", "bhavcopy: no column 'CLOSE'")]


def test_rows_go_to_the_worker_once_with_the_summaries_and_never_as_a_kv_write(tmp_path):
    worker = FakeWorker()
    reports = go([feed_job()], tmp_path, FakeSource(GOOD), door=worker.door())
    assert [h["job"] for h in worker.health] == ["feed"]
    assert len(worker.sources) == 1 and worker.sources[0]["rows"][0]["source"] == "feed"
    assert worker.landed == []  # the row is a database write on the Worker: no key of the screen store
    assert reports[0].status == "ok"


def test_a_partial_job_posts_the_partial_outcome_with_its_reason():
    worker = FakeWorker()
    post_summaries(worker.door(), [JobReport("j", coverage=0.5, threshold=0.8)])
    assert worker.health == [{"job": "j", "outcome": "partial", "rows": 0, "detail": "coverage 50% under the 80% it needs"}]


def test_every_label_a_job_hands_to_rows_or_fail_names_a_known_source():
    jobs = Path(__file__).resolve().parents[2] / "stockpilot" / "jobs"
    labels = {m for f in jobs.rglob("*.py") for m in re.findall(r'rows_or_fail\(f?"([^"]*)"', f.read_text())}
    assert labels and all(system_of(label) in SYSTEMS for label in labels), sorted(label for label in labels if system_of(label) not in SYSTEMS)


@pytest.mark.parametrize("job,threshold", [("prices_nse", 0.95), ("quotes", 0.90), ("results", 0.80), ("events", 0.80), ("shareholding", 0.80), ("surveillance", 0.80),
                                           ("corporate_actions", 0.80), ("feeds", None), ("master", 1.0), ("indices", 1.0), ("forecast", None)])
def test_the_registry_declares_each_jobs_threshold(job, threshold):
    assert registry.entries()[job].coverage == threshold


def test_a_job_carries_the_threshold_its_registry_entry_declares():
    from stockpilot.platform.runner import _order  # noqa: F401  (the runner and the registry agree through Job.from_module)

    module = SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=Output("t", ("k",), {"k": "string"}))
    assert Job.from_module("prices_nse", module).threshold == 0.95


def test_policies_name_their_system():
    assert Policy(system="yahoo").system == "yahoo"


# the content check: "No view yet" for every stock


def bundle(verdicts):
    return {"bundle": {"body": {"stocks": {f"S{i}": {"verdict": v} for i, v in enumerate(verdicts)}}}}


def test_a_bundle_where_no_stock_has_a_call_fails_the_content_check_whatever_its_size():
    for verdicts in ([None] * 30, ["No view yet"] * 30):
        assert content_check.few_verdicts(bundle(verdicts)) == [f"Every one of {len(verdicts)} stocks says \"No view yet\": no call was made for any of them."]
    assert len(content_check.few_verdicts(bundle([None] * 2500))) == 1  # a big panel: null counts as "No view yet" and the share rule fails it


def test_a_small_panel_with_some_real_verdicts_is_not_judged():
    assert content_check.few_verdicts(bundle(["Buy"] + [None] * 29)) == []


def test_the_list_screens_with_no_call_on_any_row_fail_too():
    lists = {"today": {"body": {"sections": {"stocks": {"stocks": [{"verdict": None}, {}]}}}}}
    assert content_check.few_verdicts(lists) == ["Every one of 2 stocks says \"No view yet\" on the lists: no call was made for any of them."]
