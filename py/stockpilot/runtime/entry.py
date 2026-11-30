"""The one entry point every Job runs through (`python -m stockpilot.runtime <kind> ...`).

begin (the Worker refuses a duplicate, a held lock or a paused kind) -> handler -> publish -> end, with
progress lines throughout. A handler gets a `JobContext`; it raises to fail, and the Job ends `failed`,
the Worker schedules the next try with backoff, and the exception goes on to the caller.
"""
import argparse
import importlib
import json
import os
import subprocess
import sys
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from typing import TextIO

from stockpilot.heartbeat import beat
from stockpilot.io import Door
from stockpilot.io.clock import ist_now, ist_text
from stockpilot.parts import EXPLICIT, build_parts

from .client import JobClient, JobRefused
from .daterange import DateRange, parse_range
from .idempotent import stable_rows
from .itemclass import PRIVATE, PrivateItemsError, item_class
from .progress import Progress

MAX_BATCH_ROWS = 1000
MAX_BATCH_BYTES = 400_000   # fat rows (the funds' NAV histories) go in many small requests, not one of megabytes


def batches(rows: list[dict]) -> list[list[dict]]:
    """Split rows into requests of at most MAX_BATCH_ROWS rows and about MAX_BATCH_BYTES bytes; at least one (maybe empty)."""
    out: list[list[dict]] = [[]]
    size = 0
    for row in rows:
        n = len(json.dumps(row, separators=(",", ":")))
        if out[-1] and (len(out[-1]) >= MAX_BATCH_ROWS or size + n > MAX_BATCH_BYTES):
            out.append([])
            size = 0
        out[-1].append(row)
        size += n
    return out


@dataclass
class JobContext:
    kind: str
    subject: str
    run_id: str
    range: DateRange
    client: JobClient
    progress: Progress
    expected_seconds: int | None = None
    published: list[str] = field(default_factory=list)
    rows_used: int = 0            # rows this run wrote: dataset rows and parts (health, spec 194 D16)
    skipped: str | None = None    # set when the door refused a batch for the day's budget (spec 194 D13)
    admin_detail: str | None = None  # item names for Admin's Job health only, never the log (private-list Jobs, #281)

    def publish_parts(self, dataset: str, rows: list[dict], *, as_of: str, extra: dict | None = None) -> bool:
        """Also publish the dataset as parts (brief D4), under this run's id, before the rows' finish moves the pointer.
        A dataset with no layout writes none. A batch the door refuses for budget is not an error: the Job ends skipped."""
        parts = build_parts(dataset, rows, as_of, extra)
        if parts is None:
            return True
        out = self.client.publish_parts(dataset, self.run_id, parts)
        self.rows_used += out["written"]
        if out["skipped"]:
            self.skipped = "budget"
            self.progress.line(f"{dataset}: parts skipped: budget; not published, the last whole run stays", "info")
        else:
            self.progress.line(f"{dataset}: {len(parts)} parts, {out['written']} written")
        return not out["skipped"]

    def publish(self, dataset: str, rows: list[dict], *, source: str, as_of: str | None = None,
                parts: list[dict] | None = None, parts_extra: dict | None = None, **finish) -> dict:
        """Send the rows (de-duplicated, in id order) and finish the dataset's run; the pointer moves when its checks pass."""
        batch = stable_rows(rows)
        fetched = ist_text(ist_now())
        # Half a run of parts must never go live: a refused batch leaves the pointer on the last whole run.
        if (parts is not None or dataset not in EXPLICIT) and not self.publish_parts(
                dataset, batch if parts is None else parts, as_of=as_of or str(self.range.end), extra=parts_extra):
            return {"published": False, "reason": "skipped: budget"}
        for part in batches(batch):
            self.client.publish_rows(dataset, self.run_id, part, source=source, fetched_at=fetched,
                                     as_of=as_of or str(self.range.end))
        self.rows_used += len(batch)
        out = self.client.publish_finish(dataset, self.run_id, **finish)
        self.published.append(dataset)
        why = f": {out['reason']}" if not out.get("published") and out.get("reason") else ""
        self.progress.line(f"{dataset}: {len(batch)} rows, {'published' if out.get('published') else 'not published'}{why}",
                           "ok" if out.get("published") else "fail")
        return out


Handler = Callable[[JobContext], str | None]


def run_job(kind: str, handler: Handler, *, door: Door, subject: str = "all", day: str | None = None,
            start: str | None = None, end: str | None = None, rerun: bool = False, out: TextIO | None = None,
            run_id: str | None = None) -> str:
    """Run one Job end to end. Returns the run id; raises `JobRefused` (nothing ran) or the handler's own error."""
    client = JobClient(door)
    today = ist_now().date()
    rng = parse_range(start, end, date.fromisoformat(day) if day else today)
    run_id = run_id or f"{kind}-{today:%Y%m%d}-{uuid.uuid4().hex[:8]}"
    started = client.begin(kind, run_id, subject=subject, day=day, start=str(rng.start), end=str(rng.end), rerun=rerun)
    progress = Progress(run_id, out) if out is not None else Progress(run_id)
    progress.line(f"{kind} {subject} started for {rng}"
                  + (f", usually about {started['expected_seconds']} seconds" if started.get("expected_seconds") else ""))
    ctx = JobContext(kind, subject, run_id, rng, client, progress, started.get("expected_seconds"))
    private = item_class(kind) == PRIVATE
    try:
        result = handler(ctx) or "done"
    except Exception as err:
        # A private-list Job's log carries no item name: the log gets counts (or just the error's type), Admin the rest.
        public, detail = str(err), str(err)
        if private:
            public, detail = (str(err), err.private) if isinstance(err, PrivateItemsError) else (type(err).__name__, f"{type(err).__name__}: {err}")
        progress.line(f"failed: {public}", "fail")
        client.end(run_id, ok=False, error=public[:500])
        # Under the retry chain (_job.yml) the red is reported once, after the last retry fails, so one issue opens.
        if os.environ.get("STOCKPILOT_RETRY") != "1":
            client.report(kind, "error", ctx.rows_used, detail)
        beat(door, f"job.{kind}", ok=False, error=public[:300])
        if private:
            raise RuntimeError(public) from None
        raise
    progress.line(result, "ok")
    progress.line(f"rows written: {ctx.rows_used}")  # the full-stack run reads this line (v3.2 #298)
    client.end(run_id, ok=True, result=result[:500])
    client.report(kind, "refused" if ctx.skipped else "ok", ctx.rows_used,
                  f"skipped: {ctx.skipped}" if ctx.skipped else ctx.admin_detail)
    beat(door, f"job.{kind}", ok=True)
    if ctx.skipped:
        announce_skip(kind, ctx.skipped)
    return run_id


def _escape_data(text: str) -> str:
    """GitHub reads a workflow command from one log line: `%`, CR and LF in its text would end or forge one."""
    return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def _escape_property(text: str) -> str:
    return _escape_data(text).replace(":", "%3A").replace(",", "%2C")


def announce_skip(kind: str, reason: str) -> None:
    """A skipped run is not a failure, but it must not look like a green run that worked: a warning annotation and one
    summary line with the reason (GitHub reads both from the log; elsewhere they are plain lines)."""
    print(f"::warning title={_escape_property(kind + ' skipped')}::{_escape_data(f'{kind} skipped: {reason}')}", flush=True)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as f:
            f.write(f"Skipped: {kind}: {reason}\n")


def load_handler(kind: str) -> Handler:
    """`stockpilot.jobs.<kind>` must export `run(ctx)`."""
    module = importlib.import_module(f"stockpilot.jobs.{kind}")
    return module.run


def commit_ran() -> str:
    """The commit this run's code is at: the dispatched commit (the workflow sets STOCKPILOT_VERSION), else the checkout's."""
    sha = os.environ.get("STOCKPILOT_VERSION", "").strip()
    if not sha or sha == "dev":
        try:
            sha = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10, check=False,
                                 cwd=os.path.dirname(__file__)).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            sha = ""
    return sha[:12] or "unknown"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m stockpilot.runtime")
    ap.add_argument("kind")
    ap.add_argument("--subject", default="all")
    ap.add_argument("--day")
    ap.add_argument("--from", dest="start")
    ap.add_argument("--to", dest="end")
    ap.add_argument("--rerun", action="store_true")
    ap.add_argument("--trading-only", action="store_true", help="exit quietly on a day the market is shut")
    a = ap.parse_args(argv)
    print(f"{a.kind}: commit {commit_ran()}", flush=True)
    door = Door.from_env()
    if a.trading_only:
        day = a.day or os.environ.get("JOB_DAY") or None
        client = JobClient(door)
        try:
            status = client.market_status(day)
        except Exception as err:  # noqa: BLE001 - a Worker that cannot answer must not stop the Job: run it
            print(f"{a.kind}: could not ask whether the market is open ({err}); running anyway")
            status = {"is_trading_day": True}
        if not status.get("is_trading_day"):
            print(f"{a.kind}: not a trading day ({status.get('date')}), nothing to run")
            client.report(a.kind, "refused", 0, "skipped: not a trading day")
            announce_skip(a.kind, "not a trading day")
            return 0
    try:
        run_job(a.kind, load_handler(a.kind), door=door, subject=a.subject, day=a.day or os.environ.get("JOB_DAY"),
                start=a.start, end=a.end, rerun=a.rerun)
    except JobRefused as err:
        # A duplicate or a held lock is the runtime doing its job, not a failure: exit 0, but say "skipped" in the log
        # and tell the controls store, so a refusal never reads as a green run that did work (and Admin keeps it amber).
        print(f"{a.kind}: skipped: {err.reason} ({err.status})", flush=True)
        JobClient(door).report(a.kind, "refused", 0, f"skipped: {err.reason}")
        announce_skip(a.kind, err.reason)
        return 0
    except Exception as err:
        print(f"{a.kind}: failed: {err}", file=sys.stderr, flush=True)
        raise
    return 0
