"""Move production between Cloudflare accounts (R33): the steps and the rules, with every outside call passed in.

The `move` workflow runs `python -m stockpilot.jobs.move`; this module is the part tests can drive without a network.
Steps, each reported (to Admin, through the front door): hold on, backup, estimate, secrets, migrate and restore,
compare counts, switch the front door, health read, live flag, dispatch check, variables, hold off.
Any failure puts back what it changed (the front door's APP_ORIGIN, the live flags, the variables), holds off, and
reports the reason. A dry run (target `preview`) stops after the count check and changes nothing the people see.
"""
from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Protocol

from stockpilot.jobs import backup as backup_job

ACCOUNTS = ("account1", "account2")
TARGETS = (*ACCOUNTS, "preview")
D1_DAILY_WRITES = 100_000
GUARD = 80_000            # a move refuses to write more than this many rows
HOLD_MINUTES = 90         # the hold ends by itself if the workflow dies
IST = timezone(timedelta(hours=5, minutes=30))
STEPS = ("hold", "backup", "estimate", "secrets", "restore", "compare", "switch", "health", "live", "dispatch",
         "variables", "release")
DAY_ROOM_NOTE = "the day's Jobs"


class MoveError(RuntimeError):
    pass


# ---- the estimate -----------------------------------------------------------------------------------------------

def estimate(counts: dict[str, int], indexes: dict[str, int], existing: dict[str, int] | None = None,
             pending_migrations: int = 0) -> dict:
    """Rows the restore writes: each row plus one per index entry, the rows it deletes the same way, and a few for the
    migration records. `existing` is what the target holds now (a restore deletes it first)."""
    existing = existing or {}
    per = {t: (n + existing.get(t, 0)) * (1 + indexes.get(t, 0)) for t, n in counts.items()}
    total = sum(per.values()) + 3 * pending_migrations
    return {"tables": per, "total": total}


def trading_day(now: datetime) -> bool:
    """Monday to Friday in IST. A weekday holiday counts as a trading day: the rule errs on the side of refusing."""
    return now.astimezone(IST).weekday() < 5


def check_room(est: int, used_today: int | None, day_jobs: int, now: datetime) -> None:
    """Refuse when the restore passes the guard line, or on a trading day when the room it leaves cannot cover the day's Jobs."""
    if est > GUARD:
        raise MoveError(f"The restore would write about {est} rows; the limit for a move is {GUARD}. Nothing was written.")
    if not trading_day(now):
        return
    if used_today is None:
        raise MoveError("It is a trading day and the target's rows written today could not be read. Nothing was written.")
    left = D1_DAILY_WRITES - used_today - est
    if left < day_jobs:
        raise MoveError(f"On a trading day the restore (about {est} rows) leaves {max(left, 0)} of {D1_DAILY_WRITES} rows "
                        f"for {DAY_ROOM_NOTE}, which need {day_jobs}. Move on a day the markets are shut. Nothing was written.")


# ---- the ports --------------------------------------------------------------------------------------------------

class Target(Protocol):
    def tables(self) -> list[str]: ...
    def count(self, table: str) -> int | None: ...
    def replace(self, table: str, rows: list[dict]) -> None: ...
    def indexes(self) -> dict[str, int]: ...
    def applied_migrations(self) -> set[str]: ...
    def apply_migration(self, name: str, sql: str) -> None: ...


@dataclass
class Ports:
    """Everything the move touches outside this process. Tests pass fakes."""
    source: backup_job.Source
    target: Target
    migrations: list[tuple[str, str]]          # (file name, sql), in order
    snapshot: Callable[[], tuple[Path, dict]]  # backup then restore the vault: (folder with <table>.jsonl, manifest tables)
    hold: Callable[[bool], None]
    report: Callable[[dict], None]
    now: Callable[[], datetime]
    day_jobs: int                              # the most the day's Jobs write (sum of the datasets' day budgets)
    used_today: Callable[[], int | None]       # rows written today on the target's account
    indexes: Callable[[], dict[str, int]]      # index entries per table, read from the source (the target may be empty)
    give_secrets: Callable[[], None] = lambda: None
    get_origin: Callable[[], str | None] = lambda: None
    set_origin: Callable[[str | None], None] = lambda v: None
    health: Callable[[], None] = lambda: None
    set_live: Callable[[str, bool], None] = lambda account, on: None
    dispatched: Callable[[], None] = lambda: None
    set_variables: Callable[[str], list[str]] = lambda account: []   # returns owner steps it could not do
    revert_variables: Callable[[], None] = lambda: None


@dataclass
class Run:
    target: str
    source: str
    dry: bool
    steps: dict = field(default_factory=dict)
    state: str = "running"
    owner_steps: list = field(default_factory=list)

    def doc(self, ports: Ports) -> dict:
        return {"target": self.target, "source": self.source, "dry_run": self.dry, "state": self.state,
                "at": ports.now().isoformat(timespec="seconds"), "owner_steps": self.owner_steps,
                "steps": [{"id": s, **self.steps[s]} for s in STEPS if s in self.steps]}


def _step(run: Run, ports: Ports, name: str, state: str, detail: str = "") -> None:
    run.steps[name] = {"state": state, "detail": detail[:500]}
    try:
        ports.report(run.doc(ports))
    except Exception:  # noqa: BLE001 (Admin not reachable must not stop a move that is safe; the log has it)
        pass


def move(ports: Ports, target: str, source: str) -> dict:
    """Run the move. Returns the report document; raises MoveError after reporting a failure (everything put back)."""
    return _move(ports, target, source).doc(ports)


def _move(ports: Ports, target: str, source: str) -> Run:
    if target not in TARGETS:
        raise MoveError(f"Unknown target {target!r}.")
    if target == source:
        raise MoveError(f"{target} already serves the site. Nothing to move.")
    run = Run(target=target, source=source, dry=target == "preview")
    undo: list[Callable[[], None]] = []
    held = False
    current = "hold"
    try:
        # 1. hold on (a dry run changes nothing people see, so it does not hold)
        if run.dry:
            _step(run, ports, "hold", "skipped", "dry run: no hold")
        else:
            ports.hold(True)
            held = True
            _step(run, ports, "hold", "ok", f"read-only for up to {HOLD_MINUTES} minutes")

        # 2. backup the current production and read it back from the vault
        current = "backup"
        _step(run, ports, "backup", "running")
        folder, manifest = ports.snapshot()
        _step(run, ports, "backup", "ok", f"{len(manifest)} tables, {sum(v['rows'] for v in manifest.values())} rows")

        # 3. estimate the target's rows written, before writing anything
        current = "estimate"
        counts = {t: v["rows"] for t, v in manifest.items()}
        have = ports.target.tables()
        existing = {t: (ports.target.count(t) or 0) for t in counts if t in have}
        applied = ports.target.applied_migrations()
        pending = [m for m in ports.migrations if m[0] not in applied]
        est = estimate(counts, ports.indexes(), existing, len(pending))
        check_room(est["total"], ports.used_today(), ports.day_jobs, ports.now())
        _step(run, ports, "estimate", "ok", f"about {est['total']} rows written of {GUARD} allowed")

        # 4. give the target Worker the bot's secrets (not for a dry run)
        current = "secrets"
        if run.dry:
            _step(run, ports, "secrets", "skipped", "dry run")
        else:
            ports.give_secrets()
            _step(run, ports, "secrets", "ok", "GitHub App secrets set on the target Worker")

        # 5. migrations first, then the bulk import
        current = "restore"
        _step(run, ports, "restore", "running")
        for name, sql in pending:
            ports.target.apply_migration(name, sql)
        have = ports.target.tables()
        for t in counts:
            if t not in have:
                raise MoveError(f"{t} is not in the target database after its migrations.")
        for t in counts:
            ports.target.replace(t, _rows(folder / f"{t}.jsonl"))
        _step(run, ports, "restore", "ok", f"{len(pending)} migrations, {len(counts)} tables")

        # 6. compare every table's count with the backup manifest
        current = "compare"
        wrong = []
        for t, want in counts.items():
            got = ports.target.count(t)
            if got != want:
                wrong.append(f"{t}: {got} of {want}")
        if wrong:
            raise MoveError("The target does not match the backup for " + "; ".join(wrong) + ".")
        _step(run, ports, "compare", "ok", f"{len(counts)} tables match the backup")

        if run.dry:
            for s in ("switch", "health", "live", "variables", "dispatch"):
                _step(run, ports, s, "skipped", "dry run: nothing the people see is changed")
            run.state = "ok"
            _step(run, ports, "release", "skipped", "dry run passed: every count matches the backup")
            return run

        # 7. point the front door at the target Worker
        current = "switch"
        was = ports.get_origin()
        undo.append(lambda: ports.set_origin(was))   # registered first: a half-done switch is put back too
        ports.set_origin("target")
        _step(run, ports, "switch", "ok", "front door APP_ORIGIN set to the target Worker")

        # 8. one health read
        current = "health"
        ports.health()
        _step(run, ports, "health", "ok", "the target answers through the front door")

        # 9. the live flag: SP_LIVE=1 on the target only (source off first, so two are never live)
        current = "live"
        undo.append(lambda: ports.set_live(source, True))
        ports.set_live(source, False)
        undo.append(lambda: ports.set_live(target, False))
        ports.set_live(target, True)
        _step(run, ports, "live", "ok", f"SP_LIVE=1 on {target} only")

        # 10. the repo variables the Jobs follow, then prove a Job is dispatched
        current = "variables"
        undo.append(ports.revert_variables)
        todo = ports.set_variables(target)
        run.owner_steps = todo
        _step(run, ports, "variables", "owner" if todo else "ok",
              "owner steps: " + "; ".join(todo) if todo else "APP_URL and LIVE_ACCOUNT set")
        current = "dispatch"
        ports.dispatched()
        _step(run, ports, "dispatch", "ok", "a Job was dispatched by the target")

        run.state = "ok"
        return run
    except Exception as err:
        problems = []
        for u in reversed(undo):
            try:
                u()
            except Exception as e:  # noqa: BLE001
                problems.append(f"could not put back: {type(e).__name__}")
        run.state = "failed"
        reason = str(err) if isinstance(err, MoveError) else f"{type(err).__name__}: {str(err)[:200]}"
        if problems:
            run.owner_steps = [*run.owner_steps, *problems]
        _step(run, ports, current, "failed", " ".join([reason, *problems]) if problems else reason)
        raise MoveError(reason) from err
    finally:
        if held:
            try:
                ports.hold(False)
                _step(run, ports, "release", "ok", "hold off")
            except Exception as err:  # noqa: BLE001 (the hold ends by itself; say so loudly)
                _step(run, ports, "release", "failed", f"hold not released ({type(err).__name__}); it ends by itself")


def _rows(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()]
