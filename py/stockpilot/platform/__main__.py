"""python -m stockpilot.platform (--group g | --jobs a,b) --env public|models --from D --to D [--leg i/n | --merge]: the entry
the run.yml and morning.yml workflows call. A name must be in the Job registry (config/jobs.json); a group runs every Job in it.

Most Jobs are platform Jobs (SOURCES, transform, OUTPUT). A Job module without SOURCES is a kind Job (feeds, documents, analyse):
it exports `main(args: KindArgs) -> int`, and runs before the platform Jobs of the same call."""
import argparse
import importlib
import os
import sys
import tempfile
from dataclasses import dataclass

from . import Job, registry, run
from .fanout import parse_leg
from .releases import CachedStore, DirReleases, GithubReleases
from .report import render
from .runner import plan_tags


@dataclass(frozen=True)
class KindArgs:
    """What a kind Job's `main` is given: the run's subject (a symbol, an upload id), day and range."""

    subject: str = ""
    day: str | None = None
    start: str | None = None
    end: str | None = None
    rerun: bool = False


def resolve(jobs: str | None, group: str | None, env: str) -> list[str]:
    """The Job names a call runs: the group's, then the listed ones. Refuses a name that is not registered, an unknown group,
    and a Job that needs the `models` environment in a call made for `public`."""
    reg = registry.load()
    names = registry.in_group(reg, group) if group else []
    if group and not names:
        raise registry.Unregistered(f"no Job is in group {group!r}")
    names += [n for n in (jobs or "").split(",") if n and n not in names]
    for n in names:
        if n not in reg:
            raise registry.Unregistered(f"{n!r} is not in config/jobs.json: register the Job first")
        if reg[n]["env"] == "models" and env != "models":
            raise registry.Unregistered(f"{n!r} needs the models environment; run it from morning.yml")
    if not names:
        raise registry.Unregistered("name --jobs or --group")
    return names


def _modules(names: list[str]) -> dict[str, object]:
    return {n: importlib.import_module(f"stockpilot.jobs.{n}") for n in names}


def load(names: list[str]) -> list[Job]:
    """The platform Jobs among `names` (kind Jobs have no SOURCES and are run by `main`)."""
    return [Job.from_module(n, m) for n, m in _modules(names).items() if hasattr(m, "SOURCES")]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="stockpilot.platform")
    ap.add_argument("--jobs", default=None, help="comma list of registered Jobs (module names under stockpilot.jobs)")
    ap.add_argument("--group", default=None, help="run every registered Job of this group (morning)")
    ap.add_argument("--env", default="public", choices=registry.ENVS, help="the environment the workflow runs in: `public` refuses Jobs that need the model token")
    ap.add_argument("--subject", default="", help="the stock or upload a kind Job works on")
    ap.add_argument("--day", default=None)
    ap.add_argument("--rerun", action="store_true")
    ap.add_argument("--from", dest="start", default=None)
    ap.add_argument("--to", dest="end", default=None)
    ap.add_argument("--leg", default=None, help="i/n: fetch this matrix leg's share into the raw layer and stop")
    ap.add_argument("--merge", action="store_true", help="the run after the legs: fetch what is missing, transform, publish")
    ap.add_argument("--symbols", default="", help="comma list of NSE symbols for per-stock sources (default: every listed stock on the master list)")
    ap.add_argument("--ensure-releases", action="store_true", help="create every raw release the run writes, then stop (the plan job, before the legs)")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--local", default=None, help="a folder to use instead of GitHub releases (full local run)")
    a = ap.parse_args(argv)
    try:
        names = resolve(a.jobs, a.group, a.env)
    except registry.Unregistered as err:
        print(f"refused: {err}", file=sys.stderr)
        return 2
    modules = _modules(names)
    kinds = [n for n, m in modules.items() if not hasattr(m, "SOURCES")]
    jobs = load(names)
    store = DirReleases(a.local) if a.local else CachedStore(GithubReleases(os.environ["GITHUB_REPOSITORY"]), tempfile.mkdtemp(prefix="model-store-"))  # the run downloads each model file once
    symbols = [s for s in a.symbols.split(",") if s]
    if a.ensure_releases:
        tags = plan_tags(jobs, store, a.start or None, a.end or None, symbols)
        store.ensure_all(tags)
        print(f"{len(tags)} raw releases ready")
        return 0
    if not a.leg:
        for n in kinds:
            code = modules[n].main(KindArgs(a.subject, a.day, a.start, a.end, a.rerun))
            if code:
                return code
    if not jobs:
        return 0
    door = sink = None
    if os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY") and not a.leg:
        from stockpilot.io.door import Door

        door = Door.from_env()
        from stockpilot.io.clock import ist_now, ist_text
        from stockpilot.runtime.client import JobClient

        from .publish import DoorSink

        sink = DoorSink(JobClient(door), f"platform-{ist_now():%Y%m%d%H%M%S}", lambda: ist_text(ist_now()))
    reports = run(jobs, releases=store, start=a.start or None, end=a.end or None,
                  workers=a.workers, leg=parse_leg(a.leg) if a.leg else None, runner="merge" if a.merge else None, door=door, payload_sink=sink, symbols=symbols)
    print(render(reports))
    return 0 if all(r.ok for r in reports) else 1


if __name__ == "__main__":
    sys.exit(main())
