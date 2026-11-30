"""#258: the lists Job was refused with 413 because the door takes at most ROWS_LIMIT (1000) rows per run, across all
the run's requests, and the `has_view` list then held every Buy/Watch call (hundreds, once every stock had a call).
Batching cannot help a per-run cap, so the lists are bounded by their own caps. This runs the Job at full universe size."""
import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "runtime"))

from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import lists
from stockpilot.runtime import run_job

UNIVERSE = 3000


def full_inputs():
    screen = [{"symbol": f"S{i}", "exchange": "NSE", "rank": i + 1, "quality": 0.9, "value": 0.9, "momentum": 0.05 + (i % 7) / 100,
               "risk": 0.9, "score": 1.0} for i in range(UNIVERSE)]
    calls = [{"symbol": f"S{i}", "exchange": "NSE", "verdict": "Buy", "chance": 0.5 + (i % 50) / 100} for i in range(UNIVERSE)]
    movers = [{"symbol": f"S{i}", "move_pct": 3.0 + i / 100} for i in range(UNIVERSE)]
    return screen, calls, movers


def test_lists_at_full_universe_size_publish_under_the_door_limit():
    w = FakeRuntimeWorker()
    screen, calls, movers = full_inputs()
    run_job("lists", lambda ctx: lists.run(ctx, screen, calls, movers), door=Door("https://x.invalid", KEY, w.transport),
            day="2026-11-30", out=io.StringIO())
    assert w.runs["lists|all|2026-11-30"]["status"] == "done"
    published = w.rows["lists"]
    assert 0 < len(published) < w.rows_limit
    assert len(published) == 10 + 10 + lists.VIEW_MAX + lists.FALLING_MAX + lists.BUSY_MAX
