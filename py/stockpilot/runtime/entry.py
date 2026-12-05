"""The one entry point every Job runs through (`python -m stockpilot.runtime <kind> ...`).

begin (the Worker refuses a duplicate, a held lock or a paused kind) -> handler -> publish -> end, with
progress lines throughout. A handler gets a `JobContext`; it raises to fail, and the Job ends `failed`,
the Worker schedules the next try with backoff, and the exception goes on to the caller.
"""
import argparse
import importlib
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

# Datasets whose one row is the run's own summary (a night's calls written, the history window, dividends read): the row
# is not published as data but kept in the run record's summary, which `/api/data/<dataset>` reads.
RUN_SUMMARY = frozenset({"calls_runs", "record_runs", "history", "mechanical", "dividends", "usprices"})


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
    rows_used: int = 0            # rows this run wrote: Parts, kept records and the run record (health, spec 194 D16)
    admin_detail: str | None = None  # item names for Admin's Job health only, never the log (private-list Jobs, #281)

    def publish_parts(self, dataset: str, rows: list[dict], *, as_of: str, extra: dict | None = None) -> bool:
        """Publish the dataset's Parts (brief D4) under this run's id, before the finish that moves the run record to it.
        A dataset with no layout writes none."""
        parts = build_parts(dataset, rows, as_of, extra)
        if parts is None:
            return True
        out = self.client.publish_parts(dataset, self.run_id, parts)
        self.rows_used += out["written"]
        self.progress.line(f"{dataset}: {len(parts)} parts, {out['written']} written")
        return True

    def record(self, dataset: str, rows: list[dict]) -> dict:
        """Keep these rows in the dataset's kept table (owner data or a record) through the ingest door: what was said on a
        day is never rebuilt. Published data is never sent here."""
        out = self.client.door.write_rows(dataset, self.run_id, rows)
        self.rows_used += int(out.get("accepted", len(rows)))
        self.progress.line(f"{dataset}: {out.get('accepted', len(rows))} kept, {out.get('held_back', 0)} held back")
        return out

    def publish(self, dataset: str, rows: list[dict], *, source: str, as_of: str | None = None,
                parts: list[dict] | None = None, parts_extra: dict | None = None, **finish) -> dict:
        """Write the dataset's Parts (de-duplicated rows, in id order) and finish its run; the run record moves when the
        run's checks pass. A run summary dataset's one row goes into the run record's summary instead of any Part."""
        batch = stable_rows(rows)
        as_of = as_of or str(self.range.end)
        if parts is not None or dataset not in EXPLICIT:
            self.publish_parts(dataset, batch if parts is None else parts, as_of=as_of, extra=parts_extra)
        summary = dict(finish.pop("summary", None) or {})
        if dataset in RUN_SUMMARY and batch:
            summary = {**batch[0], **summary}
        out = self.client.publish_finish(dataset, self.run_id, source=source, fetched_at=ist_text(ist_now()), as_of=as_of,
                                         rows=len(batch), **({"summary": summary} if summary else {}), **finish)
        self.rows_used += 1  # the run record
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
        client.report(kind, "error", ctx.rows_used, detail)
        beat(door, f"job.{kind}", ok=False, error=public[:300])
        if private:
            raise RuntimeError(public) from None
        raise
    progress.line(result, "ok")
    progress.line(f"rows written: {ctx.rows_used}")  # the full-stack run reads this line (v3.2 #298)
    client.end(run_id, ok=True, result=result[:500])
    client.report(kind, "ok", ctx.rows_used, ctx.admin_detail)
    beat(door, f"job.{kind}", ok=True)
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


def run_kind(door: Door, kind: str, **args) -> None:
    """Run one registered kind through `run_job`. A duplicate or a held lock is the runtime doing its job, not a failure: it
    returns, but says "skipped" in the log and tells the controls store, so a refusal never reads as a green run that did work
    (and Admin keeps it amber). Any other error is raised."""
    try:
        run_job(kind, load_handler(kind), door=door, **args)
    except JobRefused as err:
        print(f"{kind}: skipped: {err.reason} ({err.status})", flush=True)
        JobClient(door).report(kind, "refused", 0, f"skipped: {err.reason}")
        announce_skip(kind, err.reason)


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
        run_kind(door, a.kind, subject=a.subject, day=a.day or os.environ.get("JOB_DAY"), start=a.start, end=a.end, rerun=a.rerun)
    except Exception as err:
        print(f"{a.kind}: failed: {err}", file=sys.stderr, flush=True)
        raise
    return 0
