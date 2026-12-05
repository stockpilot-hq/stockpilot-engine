"""`python -m stockpilot.platform --jobs <names or groups>`: the one entry every workflow calls (ADR 0026 B2)."""
import io
import sys

import pytest
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.platform import __main__ as cli


def test_an_unregistered_name_is_refused_before_anything_runs(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["--jobs", "prices_nse,nope", "--local", "/nonexistent"])
    assert e.value.code == 2
    assert "nope" in capsys.readouterr().err


def test_plan_names_the_environment_and_whether_anything_fetches(capsys):
    assert cli.main(["--jobs", "analyse", "--plan"]) == 0
    assert capsys.readouterr().out.split() == ["environment=models", "fetches=false"]
    assert cli.main(["--jobs", "morning", "--plan"]) == 0
    assert capsys.readouterr().out.split() == ["environment=models", "fetches=true"]
    assert cli.main(["--jobs", "rank", "--plan"]) == 0
    assert capsys.readouterr().out.split() == ["environment=none", "fetches=true"]


def test_a_job_that_reads_nothing_through_the_platform_is_a_runtime_job():
    assert cli.split(["feeds", "prices_nse", "analyse", "documents"]) == (["prices_nse"], ["feeds", "analyse", "documents"])


def test_runtime_jobs_run_each_with_the_subject_and_one_failure_does_not_stop_the_rest(monkeypatch, capsys):
    w = FakeRuntimeWorker()
    door = Door("https://x.invalid", KEY, w.transport)
    seen = []

    def handler(kind):
        def run(ctx):
            seen.append((kind, ctx.subject))
            if kind == "feeds":
                raise RuntimeError("feed down")
            return "ok"
        return run

    monkeypatch.setattr("stockpilot.runtime.entry.load_handler", handler)
    monkeypatch.setattr(sys, "stdout", io.StringIO())
    ok = cli.run_runtime(["feeds", "analyse"], door, subject="ABC", day="2026-11-27", start=None, end=None, rerun=False)
    assert ok is False
    assert seen == [("feeds", "ABC"), ("analyse", "ABC")]
    assert w.runs["analyse|ABC|2026-11-27"]["status"] == "done"
