"""Record a source into the replay layout: python py/tools/record.py <job> <from> <to> <dir>.
Then STOCKPILOT_REPLAY=<dir> runs the Job with no live network (the whole-app check)."""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from stockpilot.platform import run  # noqa: E402
from stockpilot.platform.__main__ import load  # noqa: E402
from stockpilot.platform.client import record_into, urllib_transport  # noqa: E402
from stockpilot.platform.releases import DirReleases  # noqa: E402
from stockpilot.platform.report import render  # noqa: E402


def main(job: str, start: str, end: str, out: str) -> int:
    with tempfile.TemporaryDirectory() as scratch:
        reports = run(load([job]), releases=DirReleases(scratch), start=start, end=end, env={}, transport=record_into(out, urllib_transport))
    print(render(reports))
    return 0 if all(r.ok for r in reports) else 1


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:5]))
