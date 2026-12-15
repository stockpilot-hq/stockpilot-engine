"""`python -m stockpilot.platform --jobs <names or groups>`: the one entry every workflow calls (ADR 0026 B2)."""
import sys
from datetime import datetime

import pytest

from stockpilot.io.clock import IST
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


def test_every_job_loads_the_same_way_whether_or_not_it_declares_sources():
    """#661: the entry point does not guess a runner; on-demand Jobs are Jobs with an `act`, and nothing else differs."""
    jobs = {j.name: j for j in cli.load(["feeds", "prices_nse", "analyse", "documents"])}
    assert [n for n, j in jobs.items() if j.act] == ["feeds", "analyse", "documents"]
    assert not hasattr(cli, "split") and not hasattr(cli, "run_runtime")


def _py(code: str, timeout=30):
    import subprocess

    return subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=timeout)


def test_the_process_ends_when_main_ends_even_if_something_else_is_still_alive():
    """The 6 Dec morning run printed its report and then never exited (90 minutes). `finish` flushes and leaves at once, whatever else is alive."""
    done = _py(
        "import threading, time\n"
        "from stockpilot.platform.__main__ import finish\n"
        "threading.Thread(target=time.sleep, args=(600,)).start()\n"  # a thread that would keep a normal exit waiting
        "print('report line')\n"
        "finish(3)\n",
        timeout=20,
    )
    assert done.returncode == 3 and done.stdout == "report line\n"


def test_a_run_over_its_budget_dumps_where_it_is_stuck_and_exits():
    done = _py(
        "import time\n"
        "from stockpilot.platform.__main__ import arm_budget\n"
        "arm_budget(0.5)\n"
        "print('started', flush=True)\n"
        "time.sleep(60)\n",
        timeout=20,
    )
    assert done.returncode != 0 and "started" in done.stdout
    assert "most recent call first" in done.stderr and "line 5 in <module>" in done.stderr  # the stack of the stuck thread, down to the line


def test_budget_flags_default_to_off_so_backfills_are_not_cut(monkeypatch):
    seen = {}
    monkeypatch.setattr(cli, "arm_budget", lambda s: seen.setdefault("run", s))
    cli.main(["--jobs", "prices_nse", "--plan"])
    assert seen == {}
    cli.main(["--jobs", "prices_nse", "--plan", "--run-minutes", "60"])
    assert seen == {"run": 3600}


def test_the_summary_prints_the_scheduled_time_and_the_start_time(monkeypatch, capsys, tmp_path):
    monkeypatch.setattr(cli, "run", lambda *a, **k: [])
    monkeypatch.setattr(cli, "ist_now", lambda: datetime(2026, 12, 8, 7, 41, 30, tzinfo=IST))
    cli.main(["--jobs", "prices_nse", "--local", str(tmp_path), "--merge", "--scheduled", "2026-12-08T02:10:00.000Z"])
    out = capsys.readouterr().out
    assert "scheduled 2026-12-08T07:40:00+05:30, started 2026-12-08T07:41:30+05:30 (1.5 minutes late)" in out


def test_a_run_nobody_scheduled_says_so(monkeypatch, capsys, tmp_path):
    monkeypatch.setattr(cli, "run", lambda *a, **k: [])
    cli.main(["--jobs", "prices_nse", "--local", str(tmp_path), "--merge"])
    assert "scheduled: not given" in capsys.readouterr().out
