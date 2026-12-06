"""How a runtime Job runs (`stockpilot.platform` calls `run_kind`): handler -> health report, with progress lines throughout.

A handler gets a `JobContext`; it raises to fail, the Job reports `error` to Admin's health and the exception goes on to the
caller. There is no queue and no lock: a Job starts when a workflow is dispatched, and the workflow's own concurrency group
runs one at a time.
"""
import importlib
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import TextIO

from stockpilot.heartbeat import beat
from stockpilot.io import Door
from stockpilot.io.clock import ist_now

from .client import JobClient
from .daterange import DateRange, parse_range
from .itemclass import PRIVATE, PrivateItemsError, item_class
from .progress import Progress


@dataclass
class JobContext:
    kind: str
    subject: str
    run_id: str
    range: DateRange
    client: JobClient
    progress: Progress
    rows_used: int = 0            # rows this run wrote: kept records (health, spec 194 D16)
    admin_detail: str | None = None  # item names for Admin's Job health only, never the log (private-list Jobs, #281)

    def record(self, table: str, rows: list[dict]) -> dict:
        """Keep these rows in a kept table (owner data or a record) through the ingest door: what was said on a day is never
        rebuilt."""
        out = self.client.door.write_rows(table, self.run_id, rows)
        self.rows_used += int(out.get("accepted", len(rows)))
        self.progress.line(f"{table}: {out.get('accepted', len(rows))} kept, {out.get('held_back', 0)} held back")
        return out


Handler = Callable[[JobContext], str | None]


def run_job(kind: str, handler: Handler, *, door: Door, subject: str = "all", day: str | None = None,
            start: str | None = None, end: str | None = None, out: TextIO | None = None,
            run_id: str | None = None) -> str:
    """Run one Job end to end. Returns the run id; raises the handler's own error."""
    client = JobClient(door)
    today = ist_now().date()
    rng = parse_range(start, end, date.fromisoformat(day) if day else today)
    run_id = run_id or f"{kind}-{today:%Y%m%d}-{uuid.uuid4().hex[:8]}"
    progress = Progress(run_id, out) if out is not None else Progress(run_id)
    progress.line(f"{kind} {subject} started for {rng}")
    ctx = JobContext(kind, subject, run_id, rng, client, progress)
    private = item_class(kind) == PRIVATE
    try:
        result = handler(ctx) or "done"
    except Exception as err:
        # A private-list Job's log carries no item name: the log gets counts (or just the error's type), Admin the rest.
        public, detail = str(err), str(err)
        if private:
            public, detail = (str(err), err.private) if isinstance(err, PrivateItemsError) else (type(err).__name__, f"{type(err).__name__}: {err}")
        progress.line(f"failed: {public}", "fail")
        client.report(kind, "error", ctx.rows_used, detail)
        beat(door, f"job.{kind}", ok=False, error=public[:300])
        if private:
            raise RuntimeError(public) from None
        raise
    progress.line(result, "ok")
    progress.line(f"rows written: {ctx.rows_used}")  # the full-stack run reads this line (v3.2 #298)
    client.report(kind, "ok", ctx.rows_used, ctx.admin_detail)
    beat(door, f"job.{kind}", ok=True)
    return run_id


def load_handler(kind: str) -> Handler:
    """`stockpilot.jobs.<kind>` must export `run(ctx)`."""
    module = importlib.import_module(f"stockpilot.jobs.{kind}")
    return module.run


def run_kind(door: Door, kind: str, **args) -> None:
    """Run one registered kind through `run_job`."""
    run_job(kind, load_handler(kind), door=door, **args)
