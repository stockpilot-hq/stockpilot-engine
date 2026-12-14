"""A dry run (`run.yml` with dry=true): the run works on a local copy of the real store and writes nothing to releases, the screen
store (KV) or the door (D1). It still builds the screens, runs the content checks and fails when one fails; its summary says what a
real run would have spent."""
import shutil

import pytest
from helpers import REAL_END, REAL_ENV, REAL_START

from stockpilot.model import client as model_client
from stockpilot.platform import __main__ as entry
from stockpilot.platform import content_check
from stockpilot.platform.model_store import DryStore
from stockpilot.platform.releases import DirReleases


@pytest.fixture
def remote(real_run, tmp_path):
    """A fake real store holding a finished run; its `puts` counts every write that reaches it."""
    shutil.copytree(real_run[0].root, tmp_path / "remote")
    return DirReleases(tmp_path / "remote")


def dry(remote, tmp_path, monkeypatch, jobs="movers"):
    for k, v in REAL_ENV.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("STOCKPILOT_API_URL", "http://door.invalid")  # a dry run that touched the door would fail on this
    monkeypatch.setenv("STOCKPILOT_INGEST_KEY", "k")
    monkeypatch.setenv("STOCKPILOT_MODEL_DIR", str(tmp_path / "copy"))
    return entry.main(["--jobs", jobs, "--merge", "--dry", "--from", REAL_START, "--to", REAL_END], remote=remote)


def test_dry_store_reads_the_real_store_and_writes_only_the_copy(tmp_path):
    real = DirReleases(tmp_path / "real")
    real.put("model", "a.bin", b"1")
    store = DryStore(real, tmp_path / "copy")
    store.put("model", "b.bin", b"2")
    store.put("raw-x-2026", "c.bin", b"3")
    assert (store.get("model", "a.bin"), store.get("model", "b.bin"), store.get("raw-x-2026", "c.bin")) == (b"1", b"2", b"3")
    assert set(store.assets("model")) == {"a.bin", "b.bin"}
    assert real.get("model", "b.bin") is None and real.get("raw-x-2026", "c.bin") is None and real.puts == 1


def test_a_dry_run_writes_nothing_to_releases_or_the_door_and_prints_its_usage(remote, tmp_path, monkeypatch, capsys):
    before = remote.puts
    code = dry(remote, tmp_path, monkeypatch)
    out = capsys.readouterr().out
    assert code == 0
    assert remote.puts == before
    assert "dry run: nothing was published" in out
    from stockpilot.platform.screens import publish_screens

    class Puts:
        def __init__(self):
            self.n = 0

        def put(self, key, body):
            self.n += 1

    shutil.copytree(remote.root, tmp_path / "sent")
    sink = Puts()
    publish_screens(DirReleases(tmp_path / "sent"), sink, "run-1")  # the same store published for real: the writes the dry run counts
    expected = sink.n
    assert f"KV writes {expected} (a real run would write this many)" in out  # counted at the fake screen store, never sent
    assert "model calls 0" in out and "minutes " in out


def test_the_run_summary_counts_the_verdicts_by_kind(remote, tmp_path, monkeypatch, capsys):
    from stockpilot.jobs import stock_call
    from stockpilot.jobs.stock_call import method

    monkeypatch.setattr(stock_call, "SETTINGS", method.Settings(horizon=21, min_fit_rows=30, min_cal_rows=30, min_stocks=20, coverage=(0.0, 1.0)))
    dry(remote, tmp_path, monkeypatch, jobs="stock_chart,stock_call")
    [line] = [x for x in capsys.readouterr().out.splitlines() if x.startswith("verdicts: ")]
    counts = dict(part.rsplit(" ", 1) for part in line.removeprefix("verdicts: ").split(", "))
    assert sum(int(n) for n in counts.values()) == 30 and set(counts) <= {"Buy", "Watch", "Hold", "Weak", "Sell", "No view yet"} and "No view yet" not in counts


def test_a_run_without_stock_call_prints_no_verdict_line(remote, tmp_path, monkeypatch, capsys):
    dry(remote, tmp_path, monkeypatch)
    assert "verdicts: " not in capsys.readouterr().out


def test_a_dry_run_fails_when_a_content_check_fails(remote, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(content_check, "problems", lambda *a: ["The movers screen was published empty."])
    assert dry(remote, tmp_path, monkeypatch) == 1
    streams = capsys.readouterr()
    assert "content check: The movers screen was published empty." in streams.err
    assert "KV writes 0" in streams.out  # the check ran before the publish: nothing would have been written


def test_run_yml_takes_a_dry_input_that_defaults_false_and_a_dry_run_skips_the_raw_releases_and_the_legs():
    from pathlib import Path

    import yaml

    wf = yaml.safe_load((Path(__file__).parents[3] / ".github/workflows/run.yml").read_text())
    dry_input = wf[True]["workflow_dispatch"]["inputs"]["dry"]  # YAML reads the key `on` as True
    assert dry_input["default"] is False and dry_input["type"] == "boolean"
    jobs = wf["jobs"]
    assert "!inputs.dry" in jobs["fetch"]["if"]
    ensure = next(s for s in jobs["plan"]["steps"] if "--ensure-releases" in s.get("run", ""))
    assert ensure["if"] == "${{ !inputs.dry }}"
    merge_run = next(s for s in jobs["merge"]["steps"] if "--merge" in s.get("run", ""))
    assert "--dry" in merge_run["run"]
    assert "inputs.dry" in jobs["merge"]["env"]["STOCKPILOT_INGEST_KEY"]


def test_the_model_call_count_goes_up_by_one_per_call(monkeypatch):
    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    before = model_client.calls_made()
    model_client.run_claude("a brief", "m")
    assert model_client.calls_made() == before + 1
