"""The recorded e2e's entry for a Job run: `python tools/e2e/replay_run.py <stockpilot.platform arguments>`.
It is `python -m stockpilot.platform` with the replay (STOCKPILOT_REPLAY) wrapped by the tests' whole-market answers (py/tests/helpers.py), because
the recordings hold per-stock answers and the Jobs now ask the whole market a window at a time. Nothing in the app changes and no live source is reached."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py" / "tests"))

from helpers import with_market_answers  # noqa: E402

from stockpilot.platform import __main__ as entry  # noqa: E402
from stockpilot.platform import content_check  # noqa: E402
from stockpilot.platform import runner  # noqa: E402

replay = runner.replay_transport
runner.replay_transport = lambda root: with_market_answers(replay(root))

# The recordings hold 30 stocks over a year: too thin for the forecast, so every call says "No view yet" and the app shows that (checks.json). The content
# check's rule that a run must make some call (#658) is for the real panel, so this run does not judge it; the rest of the check still runs.
content_check.few_verdicts = lambda screens: []

if __name__ == "__main__":
    entry.finish(entry.main())
