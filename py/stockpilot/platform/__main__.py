"""python -m stockpilot.platform --jobs a,b --from D --to D [--leg i/n | --merge]: the entry the run.yml workflow calls."""
import argparse
import faulthandler
import importlib
import os
import sys
import tempfile
import time

from stockpilot.io.clock import ist_now
from stockpilot.io.door import Door
from stockpilot.model import client as model_client

from . import Job, content_check, registry, run
from .fanout import parse_leg
from .model_store import DryStore, SharedFolder
from .publish import write_manifests
from .quota import CloudflareKvUsage, DoorKvUsage, QuotaGuard
from .releases import DirReleases, GithubReleases
from .report import render, timing_line, usage_line
from .runner import plan_tags
from .screens import CountingSink, current_screens


def load(names: list[str]) -> list[Job]:
    return [Job.from_module(n, importlib.import_module(f"stockpilot.jobs.{n}")) for n in names]


def split(names: list[str]) -> tuple[list[str], list[str]]:
    """(platform Jobs, runtime Jobs): a module that declares SOURCES runs on the platform; one that exports `run(ctx)` runs
    as a runtime Job (a Job with a subject, such as Analyse, or one that only calls out)."""
    platform = [n for n in names if registry.kind_of(n) == "derived" or hasattr(importlib.import_module(f"stockpilot.jobs.{n}"), "SOURCES")]
    return platform, [n for n in names if n not in platform]


def run_runtime(names: list[str], door, **args) -> bool:
    """Each runtime Job in turn; one that fails is reported (`run_job` tells Admin) and the rest still run. True when none failed."""
    from stockpilot.runtime.entry import run_kind

    ok = True
    for name in names:
        try:
            run_kind(door, name, **args)
        except Exception as err:  # noqa: BLE001 - the Job's own failure is already told to the Worker; the run goes on
            print(f"{name}: failed: {type(err).__name__ if registry.privacy(name) == 'private' else err}", file=sys.stderr, flush=True)
            ok = False
    return ok


def arm_budget(seconds: float) -> None:
    """The whole run's time box: past it, every thread's stack goes to stderr and the process exits non-zero, so a hang names where it
    sits (the 6 Dec morning run sat 90 minutes with nothing in its log) and the step ends before the workflow's own limit."""
    faulthandler.dump_traceback_later(seconds, exit=True)


def finish(code: int) -> None:
    """Flush and leave at once. A normal exit waits for every thread and native library to finish; this run's report is already out."""
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)


def _told(report) -> None:
    print(f"{'ok  ' if report.ok else 'FAIL'} {report.name} in {report.seconds:.1f}s", file=sys.stderr, flush=True)


def _env_quota() -> QuotaGuard | None:
    """The guard over Cloudflare's analytics: read directly when the read-only analytics token and account are in the environment, else through
    the Worker's signed route when the door key is (what the workflows hold), else None (no check)."""
    token, account = os.environ.get("CF_ANALYTICS_TOKEN"), os.environ.get("CF_ACCOUNT_ID")
    if token and account:
        return QuotaGuard(CloudflareKvUsage(token, account))
    if os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY"):
        return QuotaGuard(DoorKvUsage(Door.from_env()))
    return None


def main(argv: list[str] | None = None, *, remote=None, quota: QuotaGuard | None = None) -> int:
    """`remote` is the real model store (default: the repo's GitHub releases); `quota` the KV quota guard (default: from CF_ANALYTICS_TOKEN and
    CF_ACCOUNT_ID, none without them); tests pass fakes."""
    started, calls_before, started_at = time.monotonic(), model_client.calls_made(), ist_now()
    ap = argparse.ArgumentParser(prog="stockpilot.platform")
    ap.add_argument("--jobs", default="prices_nse", help="comma list of Jobs and groups in config/jobs.json (the morning run is `--jobs morning`)")
    ap.add_argument("--subject", default="all", help="a runtime Job's subject (Analyse: the symbol; Documents: the upload id)")
    ap.add_argument("--day", default=None)
    ap.add_argument("--plan", action="store_true", help="print `environment=` and `fetches=` for the workflow's plan job, then stop")
    ap.add_argument("--from", dest="start", default=None)
    ap.add_argument("--to", dest="end", default=None)
    ap.add_argument("--leg", default=None, help="i/n: fetch this matrix leg's share into the raw layer and stop")
    ap.add_argument("--merge", action="store_true", help="the run after the legs: fetch what is missing, transform, publish")
    ap.add_argument("--symbols", default="", help="comma list of NSE symbols for per-stock sources (default: every listed stock on the master list)")
    ap.add_argument("--ensure-releases", action="store_true", help="create every raw release the run writes, then stop (the plan job, before the legs)")
    ap.add_argument("--write-manifests", action="store_true", help="the backfill step: write the manifest of every model table already published, then stop")
    ap.add_argument("--scheduled", default="", help="the time the run was due (ISO, from the Worker's cron); the summary prints it beside the start time")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--job-minutes", type=float, default=0, help="a platform Job still running after this long is failed as timed out and the rest go on (0: no limit, for backfills)")
    ap.add_argument("--run-minutes", type=float, default=0, help="the whole run's time box: past it the stacks are dumped and the run exits non-zero (0: no limit)")
    ap.add_argument("--refresh", action="store_true",
                    help="the 15-minute news refresh between runs: fetch again what is kept for today, keep no raw file, send only the overlays that changed through the door")
    ap.add_argument("--local", default=None, help="a folder to use instead of GitHub releases (full local run)")
    ap.add_argument("--dry", action="store_true",
                    help="work on a local copy of the real store, run the Jobs and the content checks, publish nothing to releases, KV or D1; the summary says what a real run would have written")
    a = ap.parse_args(argv)
    try:
        names = registry.expand([j for j in a.jobs.split(",") if j])
    except registry.Unregistered as err:
        ap.error(str(err))
    on_platform, on_runtime = split(names)
    if a.run_minutes:
        arm_budget(a.run_minutes * 60)
    if a.plan:
        print(f"environment={registry.environment_for(names)}\nfetches={'true' if on_platform else 'false'}")
        return 0
    folder = os.environ.get("STOCKPILOT_MODEL_DIR") or tempfile.mkdtemp(prefix="model-")
    if a.local:
        store = DirReleases(a.local)
    else:
        real = remote or GithubReleases(os.environ["GITHUB_REPOSITORY"])
        store = DryStore(real, folder) if a.dry else SharedFolder(real, folder)
    symbols = [s for s in a.symbols.split(",") if s]
    if a.write_manifests:
        print(f"manifests written for {len(write_manifests(store))} tables")
        return 0
    quota = quota or _env_quota()
    if a.ensure_releases:
        tags = plan_tags(load(on_platform), store, a.start or None, a.end or None, symbols)
        store.ensure_all(tags)
        print(f"{len(tags)} raw releases ready")
        return 0
    if a.leg and not on_platform:
        return 0
    door = sink = None
    if a.dry:  # no door at all: no KV write, no D1 report, no runtime Job (they write through it)
        if a.leg:
            return 0
        sink = CountingSink(f"dry-{ist_now():%Y%m%d%H%M%S}")
        if on_runtime:
            print(f"dry run: runtime Jobs skipped (they write through the door): {', '.join(on_runtime)}", file=sys.stderr, flush=True)
            on_runtime = []
    elif os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY") and not a.leg:
        door = Door.from_env()
        from stockpilot.runtime.client import JobClient

        from .screens import DoorSink

        sink = DoorSink(JobClient(door), f"platform-{ist_now():%Y%m%d%H%M%S}")
    checked = sink is not None and on_platform and not a.refresh  # a run that publishes screens is checked on what it is about to publish; a refresh publishes none
    content: list[str] = []

    def gate() -> list[str]:
        content[:] = content_check.problems(store, a.end or ist_now().date().isoformat(), set(names)) if checked else []
        return content

    ran_ok = not on_runtime or bool(a.leg) or run_runtime(on_runtime, door or Door.from_env(), subject=a.subject, day=a.day or None, start=a.start or None, end=a.end or None)
    reports = run(load(on_platform), releases=store, start=a.start or None, end=a.end or None,
                  workers=a.workers, leg=parse_leg(a.leg) if a.leg else None, runner="merge" if a.merge else None, door=door, payload_sink=sink, symbols=symbols,
                  job_seconds=a.job_minutes * 60 or None, progress=_told, refresh=a.refresh, quota=quota, gate=gate)
    if not a.leg:
        print(timing_line(a.scheduled, started_at))
    print(render(reports))
    if quota and quota.summary():  # a held publish stays green; the summary says it and when the quota resets
        print(quota.summary())
    if sink is not None and any(r.name == "stock_call" and r.ok for r in reports):  # the answer has content: the day's calls by verdict
        counts = content_check.verdict_counts(current_screens(store))
        print("verdicts: " + ", ".join(f"{k} {n}" for k, n in sorted(counts.items())))
    if not a.leg:  # the usage is measured, dry or not: KV writes the run made, model calls it made, minutes it took
        print(usage_line(getattr(sink, "writes", 0), model_client.calls_made() - calls_before, time.monotonic() - started, dry=a.dry))
        if a.dry:
            print("dry run: nothing was published (no release, no KV, no D1 write)")
    for problem in content:
        print(f"content check: {problem}", file=sys.stderr, flush=True)
    return 0 if ran_ok and all(r.ok for r in reports) and not content else 1


if __name__ == "__main__":
    finish(main())
