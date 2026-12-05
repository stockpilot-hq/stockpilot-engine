"""python -m stockpilot.platform --jobs a,b --from D --to D [--leg i/n | --merge]: the entry the run.yml workflow calls."""
import argparse
import importlib
import os
import sys

from . import Job, run
from .fanout import parse_leg
from .releases import DirReleases, GithubReleases
from .report import render
from .runner import plan_tags


def load(names: list[str]) -> list[Job]:
    return [Job.from_module(n, importlib.import_module(f"stockpilot.jobs.{n}")) for n in names]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="stockpilot.platform")
    ap.add_argument("--jobs", default="prices_nse", help="comma list of Job modules under stockpilot.jobs")
    ap.add_argument("--from", dest="start", default=None)
    ap.add_argument("--to", dest="end", default=None)
    ap.add_argument("--leg", default=None, help="i/n: fetch this matrix leg's share into the raw layer and stop")
    ap.add_argument("--merge", action="store_true", help="the run after the legs: fetch what is missing, transform, publish")
    ap.add_argument("--symbols", default="", help="comma list of NSE symbols for per-stock sources (default: every listed stock on the master list)")
    ap.add_argument("--ensure-releases", action="store_true", help="create every raw release the run writes, then stop (the plan job, before the legs)")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--local", default=None, help="a folder to use instead of GitHub releases (full local run)")
    a = ap.parse_args(argv)
    store = DirReleases(a.local) if a.local else GithubReleases(os.environ["GITHUB_REPOSITORY"])
    symbols = [s for s in a.symbols.split(",") if s]
    if a.ensure_releases:
        tags = plan_tags(load([j for j in a.jobs.split(",") if j]), store, a.start or None, a.end or None, symbols)
        store.ensure_all(tags)
        print(f"{len(tags)} raw releases ready")
        return 0
    door = sink = None
    if os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY") and not a.leg:
        from stockpilot.io.door import Door

        door = Door.from_env()
        from stockpilot.io.clock import ist_now, ist_text
        from stockpilot.runtime.client import JobClient

        from .publish import DoorSink

        sink = DoorSink(JobClient(door), f"platform-{ist_now():%Y%m%d%H%M%S}", lambda: ist_text(ist_now()))
    reports = run(load([j for j in a.jobs.split(",") if j]), releases=store, start=a.start or None, end=a.end or None,
                  workers=a.workers, leg=parse_leg(a.leg) if a.leg else None, runner="merge" if a.merge else None, door=door, payload_sink=sink, symbols=symbols)
    print(render(reports))
    return 0 if all(r.ok for r in reports) else 1


if __name__ == "__main__":
    sys.exit(main())
