"""The dependency-ordered runner: fetch (fan-out, reroute) -> raw layer -> transform -> invariants -> content-hash publish -> report."""
from __future__ import annotations

import contextlib
import json
import os
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date, timedelta

from stockpilot.io import JobClient
from stockpilot.io.clock import ist_now

from . import registry
from .cache import HttpCache
from .client import (
    Client,
    Missing,
    Refused,
    ReplayMiss,
    Transport,
    replay_transport,
    urllib_transport,
)
from .fanout import fan_out, leg_items
from .job import Item, Job, JobContext, Source, Window
from .publish import (
    MODEL_TAG,
    ModelReader,
    check_rows,
    merge_existing,
    publish_table,
    read_table,
    table_published,
    table_years,
)
from .raw_store import RawStore
from .releases import raw_name, raw_tag
from .report import Gap, JobReport, SourceTally, post_summaries, refusal_text
from .source_health import system_of
from stockpilot.sources.outcome import SourceFailed
from .screens import BUNDLE_SCREEN, overlay_key, publish, publish_overlays, publish_screens
from .watermark import Watermarks

STATE = "_state.json"


@dataclass(frozen=True)
class Raw:
    source: str
    url: str
    day: str
    body: bytes


@dataclass
class _Outcome:
    item: Item
    raw: Raw | None = None
    gap: str | None = None
    refused: bool = False  # worth retrying on another runner


class _Fetch:
    """One Job's fetching: the raw layer is the run cache; clients are made per (source, runner)."""

    def __init__(self, job: Job, raw: RawStore, transport: Transport, http: HttpCache, sleep, refetch: bool, end: str, clock: Callable[[], float] = time.monotonic):
        self.job, self.raw, self.transport, self.http, self.sleep, self.refetch, self.end, self.clock = job, raw, transport, http, sleep, refetch, end, clock
        self._clients: dict[tuple[str, str], Client] = {}
        self._lock = threading.RLock()

    def client(self, source: str, runner: str) -> Client:
        with self._lock:
            key = (source, runner)
            if key not in self._clients:
                self._clients[key] = Client(self.transport, self.job.sources[source].policy, runner, self.sleep, self.job.sources[source].signin, source, clock=self.clock)
            return self._clients[key]

    def _stored(self, source: str, item: Item) -> Raw | None:
        data = self.raw.get(raw_tag(source, item.day), raw_name(item.url, item.day))
        return Raw(source, item.url, item.day, data) if data is not None else None

    def one(self, source: str, item: Item, runner: str) -> _Outcome:
        if self.job.sources[source].private:  # owner data: straight from the door, never kept
            try:
                res = self.client(source, runner).get(item.url)
            except Missing as e:
                return _Outcome(item, gap=str(e))
            except Refused as e:
                return _Outcome(item, gap=f"refused on {runner}: {e}", refused=True)
            return _Outcome(item, Raw(source, item.url, item.day, res.body))
        filling = self.job.sources[source].fills_today and item.day >= self.end  # today's file grows all day: the stored copy is stale
        if not self.refetch and not filling:
            kept = self._stored(source, item)
            if kept:
                return _Outcome(item, kept)
        try:
            res = self.client(source, runner).get(item.url, self.http.validators(item.url) if self.refetch else None)
        except Missing as e:
            return _Outcome(item, gap=str(e))
        except Refused as e:
            return _Outcome(item, gap=f"refused on {runner}: {e}", refused=True)
        if res.status == 304:
            kept = self._stored(source, item)
            return _Outcome(item, kept) if kept else _Outcome(item, gap="304 with no raw file kept", refused=True)
        self.http.remember(item.url, res.headers)
        self.raw.put(raw_tag(source, item.day), raw_name(item.url, item.day), res.body)
        return _Outcome(item, Raw(source, item.url, item.day, res.body))

    def pass_over(self, source: str, items: list[Item], runner: str, workers: int) -> list[_Outcome]:
        return fan_out(lambda i: self.one(source, i, runner), items, workers)


class Tables(dict):
    """The model tables handed to a Job's `transform` and `also` ({table: rows or Arrow table}), and `model`, the reader of the whole store for a Job that
    loads a long table only when it needs it (`recompute` runs the forecast only when a stock is due)."""

    def __init__(self, tables, model):
        super().__init__(tables)
        self.model = model


def _order(jobs: list[Job]) -> list[Job]:
    names = {j.name for j in jobs}
    done: list[Job] = []
    seen: set[str] = set()
    todo = list(jobs)
    while todo:
        ready = [j for j in todo if all(a in seen or a not in names for a in j.after)]
        if not ready:
            raise ValueError("Jobs depend on each other in a circle: " + ", ".join(j.name for j in todo))
        for j in ready:
            done.append(j)
            seen.add(j.name)
            todo.remove(j)
    return done


def _since(end: str, days: int | None) -> str | None:
    return (date.fromisoformat(end) - timedelta(days=days)).isoformat() if days else None


def _end(end: str | None) -> str:
    return end or ist_now().date().isoformat()


def _history_from(job: Job, source: Source, store, end: str) -> str | None:
    """The day a source's history reaches back to when its Job's year-file table does not yet hold that far: no year file as old as the day's year.
    None when the source asks for no history or the table already holds it."""
    if not source.history_days:
        return None
    floor = date.fromisoformat(end) - timedelta(days=source.history_days)
    years = table_years(store, job.output.table)
    return None if years and years[0] <= floor.year else floor.isoformat()


def _window(source: Source, name: str, start: str | None, end: str, wm: Watermarks, history_from: str | None = None) -> Window:
    """One source's days: `start` if given, else the day after its own watermark, else its first day. Each source is asked only for its own
    new days: a source that never finished (no watermark) must not pull the others back to its first day (BSE's 2006 start made NSE
    re-walk twenty years in every morning run, 7 Dec)."""
    begin = start or min(filter(None, (wm.next_day(name), history_from)), default=None) or source.first_day or end
    return Window(min(begin, end), end)


def _symbols(releases, given: list[str] | None) -> list[str]:
    """The stocks a per-stock source asks for: the run's own list, else every NSE stock on the master list that is still listed."""
    if given:
        return sorted(given)
    return sorted({r["nse_symbol"] for r in read_table(releases, "master") if r["kind"] == "stock" and r["nse_symbol"] and r["delisted_on"] is None})


def plan_tags(jobs: list[Job], releases, start: str | None = None, end: str | None = None, symbols: list[str] | None = None) -> list[str]:
    """Every raw release the run writes that is known before any file is fetched: one per source per year of its files.
    The plan job creates them before the legs start, so twenty legs never race to create the same one. Files a source finds inside
    other answers land in releases made on demand, which is safe because an existing release is done."""
    wm, _ = _load_state(releases)
    tags: set[str] = set()
    symbols = _symbols(releases, symbols) if any(s.per_stock for j in jobs for s in j.sources.values()) else []
    end = _end(end)
    for job in jobs:
        for name, source in job.sources.items():
            if not source.private and not source.follow:
                tags.update(raw_tag(name, i.day) for i in source.items(_window(source, name, start, end, wm, _history_from(job, source, releases, end)), symbols))
    return sorted(tags)


def _note_earliest(rep: JobReport, source: str, outcomes: list[_Outcome]) -> None:
    days = [o.item.day for o in outcomes if o.raw]
    if days:
        rep.earliest[source] = min(days)


def _tally(rep: JobReport, job: Job, name: str, asked: int, outcomes: list[_Outcome]) -> None:
    """What the source did for this pass: files that came, asks with nothing there (Absent) and asks it would not answer (Refused)."""
    refused = sum(1 for o in outcomes if o.gap and o.refused)
    got = sum(1 for o in outcomes if o.raw)
    rep.tally(job.sources[name].policy.system or name, SourceTally(asked=asked, answered=got, absent=len(outcomes) - got - refused, refused=refused))


RECENT_DAYS = 5  # a file missing this close to the run's end may simply not be out yet (NSE publishes a day's file in the evening)


def _complete_through(outcomes: list[_Outcome], end: str) -> str | None:
    """The latest day with every earlier item either fetched or genuinely missing. A missing file after the last one fetched and within
    RECENT_DAYS of the run's end is "no file yet", not "no file": the watermark stays before it and the next run asks again."""
    ordered = sorted(outcomes, key=lambda o: o.item.day)
    newest = max((o.item.day for o in ordered if o.raw), default="")
    recent = (date.fromisoformat(end) - timedelta(days=RECENT_DAYS)).isoformat()
    last = None
    for o in ordered:
        if o.refused or (o.gap and o.item.day > newest and o.item.day > recent):
            break
        last = o.item.day
    return last


BUDGET_USE = 0.95  # a batched Job starts no batch it expects to end past this share of its time box (the time box itself stays the backstop)


def _batches(symbols: list[str], size: int | None, cursor: str | None) -> list[list[str]]:
    """The stocks of one pass in batches of `size`, after the stock the last unfinished pass reached (a cursor past the end starts afresh)."""
    if not size:
        return [symbols]
    left = [s for s in symbols if cursor is None or s > cursor] or symbols
    return [left[i:i + size] for i in range(0, len(left), size)] or [[]]


def _fetch(job: Job, ctx, f: _Fetch, rep: JobReport, symbols: list[str], end: str, wm: Watermarks, held: dict | None = None):
    """One pass of every source of `job` over `symbols`: the raw files by source, how many were planned and got, and how far each source
    is complete (None when its first file was refused: the watermark must not move). `held` keeps the answers of the sources that ask for the whole
    market (`Source.held`) from the run's first batch to its later ones."""
    legs, workers = ctx["legs"], ctx["workers"]
    raw: dict[str, list[Raw]] = {}
    planned = got = 0
    through: dict[str, str | None] = {}
    for name, source in job.sources.items():
        if held is not None and name in held:
            raw[name], through[name] = held[name]
            continue
        window = _window(source, name, ctx["start"], end, wm, _history_from(job, source, ctx["store"], end))
        items = source.items(window, symbols, raw)
        outcomes: list[_Outcome] = []
        retry: list[tuple[int, Item]] = []
        if ctx["leg"]:  # one matrix leg: fetch its share into the raw layer and stop; the merge run does the rest
            i, n = ctx["leg"]
            # a source that follows links is already this leg's share: the links come from the answers this leg fetched
            mine = f.pass_over(name, items if source.follow else leg_items(items, i, n), f"leg{i}", workers)
            raw[name] = sorted((o.raw for o in mine if o.raw), key=lambda r: (r.day, r.url))
            rep.gaps += [Gap(o.item.url, o.gap, name, o.item.day, o.refused) for o in mine if o.gap]
            planned += len(mine)
            got += sum(1 for o in mine if o.raw)
            _tally(rep, job, name, len(mine), mine)
            _note_earliest(rep, name, mine)
            continue
        for leg in range(legs):
            for o in f.pass_over(name, leg_items(items, leg, legs), ctx["runner"] or f"leg{leg}", workers):
                if o.refused and legs > 1:
                    retry.append((leg, o.item))
                else:
                    outcomes.append(o)
        for leg, item in retry:  # a refused request goes to another runner (the next leg's client)
            outcomes.append(f.one(name, item, f"leg{(leg + 1) % legs}"))
        planned += len(items)
        kept = [o.raw for o in outcomes if o.raw]
        got += len(kept)
        _tally(rep, job, name, len(items), outcomes)
        _note_earliest(rep, name, outcomes)
        rep.gaps += [Gap(o.item.url, o.gap, name, o.item.day, o.refused) for o in outcomes if o.gap]
        raw[name] = sorted(kept, key=lambda r: (r.day, r.url))
        day = _complete_through(outcomes, end)
        if day and source.fills_today and day >= end:
            day = (date.fromisoformat(end) - timedelta(days=1)).isoformat()
        through[name] = day or None
        if held is not None and source.held:
            held[name] = (raw[name], through[name])
    return raw, planned, got, through


class TimedOut(RuntimeError):
    """Raised inside a Job's own thread when a write is asked for after its time box has failed it."""


class _Gate:
    """The time box's guarantee: every write of a Job (a watermark, a cursor, a table, a screen, a door write) happens inside `commit()`. When the
    Job's time is up the runner takes the same lock and shuts the gate, so a write already under way finishes first and none starts after. A Job
    reported failed by its time box therefore cannot advance a watermark or publish, however long its thread lingers. A watermark is only staged by the
    Job (`staged`) and moved by the runner once the Job's report stands. Raw files (`RawStore.flush`) are fetched data, not a published result and no
    watermark: they are kept whatever the Job's fate, and the next run reads them back."""

    def __init__(self):
        self._lock = threading.RLock()
        self.shut = False
        self.staged: dict[str, str] = {}  # source -> the day its watermark moves to: applied by the runner only when the Job's report stands

    def apply(self, wm: Watermarks) -> None:
        """Move the staged watermarks. A Job the time box failed has its stage dropped, so it leaves the run state as it found it."""
        with self._lock:
            if not self.shut:
                for name, day in self.staged.items():
                    wm.advance(name, day)

    @contextlib.contextmanager
    def commit(self):
        with self._lock:
            if self.shut:
                raise TimedOut("past its time box: the write was refused")
            yield

    def shut_unless(self, finished: Callable[[], bool]) -> bool:
        """Shut the gate unless the Job has just finished; True when it is shut."""
        with self._lock:
            if finished():
                return False
            self.shut = True
            return True


def _act(job: Job, ctx, rep: JobReport) -> JobReport:
    """An on-demand Job: `run(ctx)` with the subject and the day, and the signed Worker client (None with no door: Feeds needs none). Its result is the report's note."""
    if ctx["leg"]:  # a fetch leg fetches; the merge run does the rest
        return rep
    result = job.act(JobContext(job.name, ctx["subject"], _end(ctx["end"]), JobClient(ctx["door"]) if ctx["door"] else None, ctx["gate"].commit))
    rep.notes["result"] = result or "done"
    return rep


def _run_job(job, ctx, wm: Watermarks, http: HttpCache, deps_failed: list[str]) -> JobReport:
    rep = JobReport(job.name, threshold=job.threshold)
    t0 = ctx["clock"]()
    gate = ctx["gate"]
    try:
        if job.act:
            _act(job, ctx, rep)
            return _finish(rep, t0)
        if deps_failed:
            never = [d for d in deps_failed if not ctx["has_history"](d)]
            if never:
                raise RuntimeError(f"blocked by failed Job {', '.join(never)}")  # no history to fall back on: the gap shows as a failed Job, not as a blank screen
            rep.stale = list(deps_failed)  # they read the table as the last good run left it, and the report says so
        end = _end(ctx["end"])
        f = _Fetch(job, ctx["raw"], ctx["transport"], http, ctx["sleep"], ctx["refetch"], end, ctx["clock"])
        symbols = _symbols(ctx["store"], ctx["symbols"]) if job.symbol_batch or any(s.per_stock for s in job.sources.values()) else []  # a Job in batches takes its stocks even when every source asks the whole market
        batches = _batches(symbols, job.symbol_batch, wm.cursor(job.name)) if job.symbol_batch and not ctx["leg"] else [symbols]
        planned = got = done = 0
        advance: dict[str, str] = {}
        blocked: set[str] = set()  # a source one batch could not complete: its watermark waits
        longest = 0.0
        held: dict | None = {} if any(s.held for s in job.sources.values()) and not ctx["leg"] else None
        budget = ctx["budget"] * BUDGET_USE if ctx["budget"] and job.symbol_batch else None
        batched = bool(job.symbol_batch) and not ctx["leg"]

        def settle():
            with gate.commit():
                gate.staged.update({name: day for name, day in advance.items() if name not in blocked})

        for number, batch in enumerate(batches):
            began = ctx["clock"]()
            if number and budget and began - t0 + longest > budget:  # the next batch might not end in time: stop, the cursor says where
                left = sum(len(b) for b in batches[number:])
                rep.notes["stocks"] = f"{len(symbols) - left} of {len(symbols)} done in the time; the rest continue next run"
                break
            raw, p, g, through = _fetch(job, ctx, f, rep, batch, end, wm, held)
            planned, got = planned + p, got + g
            for name, day in through.items():
                if day is None:
                    blocked.add(name)
                else:
                    advance[name] = min(day, advance.get(name, day))
            ctx["raw"].flush()  # the raw files are in the store before the watermark says they were fetched
            last = number == len(batches) - 1
            if ctx["leg"]:
                return _finish(rep, t0)
            tables = Tables({t: read_table(ctx["store"], t) for t in job.reads}, ModelReader(ctx["store"]))
            tables.update({t: ModelReader(ctx["store"]).table(t, list(cols), since=_since(end, job.arrow_days.get(t))) for t, cols in job.arrow_reads.items()})
            rows = job.transform(raw, tables) if (job.reads or job.arrow_reads) else job.transform(raw)
            rep.rows_read += len(rows)
            rep.info = getattr(rows, "info", None)
            if job.stock_coverage and (share := job.stock_coverage(rows, tables)) is not None:
                rep.stock_share = share if rep.stock_share is None else min(rep.stock_share, share)  # the stocks the rows cover, beside the asks answered
                rep.coverage = min(rep.coverage, share)
            check_rows(rows, job.output, raw)
            extra = job.also(rows, raw, tables) if job.also else None
            with gate.commit():
                if rows and job.output.door:
                    rep.rows_written += job.output.door(rows)
                elif rows:
                    pub = publish_table(ctx["store"], job.output, rows, known_from=end)
                    rep.rows_written += len(rows) if pub.written else 0
                if extra:
                    for output, more in extra.tables:
                        check_rows(more, output, raw)
                        if (more or not output.cumulative) and publish_table(ctx["store"], output, more, known_from=end).written:
                            rep.rows_written += len(more)
                    rep.notes.update(extra.notes)
            if batched:  # the batch is published: the cursor moves past it, and the state is saved now, not at the run's end
                with gate.commit():
                    if last:
                        settle()
                    wm.move_cursor(job.name, None if last else batch[-1])
                    _save_state(ctx["store"], wm, http)
            elif last:  # the watermark moves only once what the files gave is published
                settle()
            done += 1
            longest = max(longest, ctx["clock"]() - began)
        if done and (job.screen_sections or job.stock_sections):
            with gate.commit():
                rep.sections_built = publish(ctx["store"], job, merge_existing(ctx["store"], job.output, []), lambda: ist_now().isoformat(timespec="seconds"))
    except ReplayMiss as e:
        rep.ok, rep.error = False, f"no recording: {e}"
    except Exception as e:
        rep.ok, rep.error = False, f"{type(e).__name__}: {e}" if not isinstance(e, RuntimeError) else str(e)
        if isinstance(e, SourceFailed) and e.changed:
            rep.changed[system_of(e.label)] = e.changed
        if job.act and registry.privacy(job.name) == "private":  # #281: a private-list Job's log carries no item name
            rep.error = type(e).__name__
        if why := refusal_text(rep.gaps):  # a Job that got nothing says why: the first refusals, counted
            rep.error += f"; the source refused: {why}"
    try:
        ctx["raw"].flush()  # a Job that failed midway still keeps the files it fetched
        if job.sources and not ctx["leg"]:
            rep.tally("raw_store", SourceTally(asked=1, answered=1))
    except Exception as e:
        rep.ok, rep.error = False, rep.error or f"raw store: {type(e).__name__}: {e}"
        rep.tally("raw_store", SourceTally(asked=1, refused=1))
    return _finish(rep, t0)


def _timed(job: Job, seconds: float | None, gate: _Gate, work: Callable[[], JobReport]) -> JobReport:
    """`work()` within `seconds`. A thread cannot be stopped, so one past its time is left behind (a daemon: it cannot hold the exit) and the Job
    is reported failed; its dependents are blocked as for any failed Job. The gate is shut at that moment, so the thread's later writes are refused."""
    box: list = []

    def target():
        try:
            box.append(work())
        except Exception as e:  # noqa: BLE001 - a Job's thread dying is a failed Job with its own error, not a time-out
            box.append(JobReport(job.name, ok=False, error=f"{type(e).__name__}: {e}"))

    if not seconds:
        target()
        return box[0]
    worker = threading.Thread(target=target, daemon=True, name=f"job-{job.name}")
    worker.start()
    worker.join(seconds)
    if not gate.shut_unless(lambda: bool(box)):
        return box[0]
    return JobReport(job.name, ok=False, error=f"timed out after {seconds:.0f}s; the Jobs after it went on", seconds=seconds)


def _finish(rep: JobReport, t0: float) -> JobReport:
    rep.seconds = time.monotonic() - t0
    return rep


def _load_state(store) -> tuple[Watermarks, HttpCache]:
    raw = store.get(MODEL_TAG, STATE)
    d = json.loads(raw) if raw else {}
    return Watermarks(d.get("watermarks"), d.get("cursors")), HttpCache(d.get("http"))


def _save_state(store, wm: Watermarks, http: HttpCache) -> None:
    if wm.dirty or http.dirty:
        state = {"watermarks": wm.days, "http": http.entries, **({"cursors": wm.cursors} if wm.cursors else {})}
        store.put(MODEL_TAG, STATE, json.dumps(state, sort_keys=True, indent=1).encode())
        wm.dirty = http.dirty = False


def _blame(jobs: list[Job], store, held: list[str]) -> dict[str, int]:
    """Held keys by the Job that feeds each: a screen is fed by the Jobs with a section of its name (the `stock-NN` shards and the bundle by those with a
    stock section, `marks` by those feeding Today), an overlay by the Job whose builder makes it. A key no Job claims (`prices`) is blamed on every Job that publishes."""
    overlay_prefix = overlay_key("")  # a key's format is spelled only in the contract
    publishing = [j.name for j in jobs if j.screen_sections or j.stock_sections or j.overlays]
    made: dict[str, set[str]] = {}
    if any(k.startswith(overlay_prefix) for k in held):
        reader = ModelReader(store)
        for j in jobs:
            if j.overlays:
                for name in j.overlays(reader):
                    made.setdefault(name, set()).add(j.name)
    count: dict[str, int] = {}
    for key in held:
        if key.startswith(overlay_prefix):
            owners = made.get(key.removeprefix(overlay_prefix), set())
        else:
            screen = key.rsplit(":", 1)[-1]  # the screen's name is the key's last part
            stock = screen == BUNDLE_SCREEN or screen.startswith("stock-")
            owners = {j.name for j in jobs if any(s.stock if stock else s.key == ("today" if screen == "marks" else screen) for s in j.sections)}
        for name in owners or publishing:
            count[name] = count.get(name, 0) + 1
    return count


def run(
    jobs: list[Job],
    *,
    releases,
    start: str | None = None,
    end: str | None = None,
    transport: Transport | None = None,
    env: Mapping[str, str] | None = None,
    workers: int = 8,
    legs: int = 1,
    leg: tuple[int, int] | None = None,
    runner: str | None = None,
    refetch: bool = False,
    sleep: Callable[[float], None] = time.sleep,
    door=None,
    payload_sink=None,
    symbols: list[str] | None = None,
    job_seconds: float | None = None,
    progress: Callable[[JobReport], None] | None = None,
    refresh: bool = False,
    gate: Callable[[], list[str]] | None = None,
    clock: Callable[[], float] = time.monotonic,
    subject: str = "all",
) -> list[JobReport]:
    """Run Jobs in dependency order. A failing Job never skips an unrelated one. A Job still running after `job_seconds` is failed as
    timed out (so one stuck call cannot starve the Jobs after it); `progress` is told of each Job as it ends. With STOCKPILOT_REPLAY=<dir> every
    request answers from recordings and a missing one fails the Job. `refresh` is the 15-minute news refresh between runs (#446):
    it fetches again what is already kept for today, keeps no raw file, and sends only the overlays that changed (no screen, no run pointer).
    `gate` is the content check (spec #510): it runs once the screens are built and before any KV write, and a screen publish that it
    returns problems for writes nothing, so the last good data stays live. The caller reports the problems it returns.
    An on-demand Job (`Job.act`: Analyse, Documents, Feeds) runs here too, with the run's `subject` and `end` day, and needs the `door`.
    The time box is a guarantee: a Job it fails can write nothing afterwards (see `_Gate`)."""
    env = os.environ if env is None else env
    if env.get("STOCKPILOT_REPLAY"):
        transport, sleep = replay_transport(env["STOCKPILOT_REPLAY"]), (lambda _s: None)  # recordings never need cooling down
    transport = transport or urllib_transport
    wm, http = _load_state(releases)
    tables = {j.name: j.output.table for j in jobs}
    ctx = dict(store=releases, raw=RawStore(releases, keep=not refresh), transport=transport, start=start, end=end, workers=workers, legs=legs, leg=leg, runner=runner, refetch=refetch or refresh, sleep=sleep, payload_sink=payload_sink, symbols=symbols,
               has_history=lambda name: table_published(releases, tables[name]), clock=clock, budget=job_seconds, door=door, subject=subject)
    reports: dict[str, JobReport] = {}
    for job in _order(jobs):
        failed = [a for a in job.after if a in reports and not reports[a].ok]
        box = _Gate()
        reports[job.name] = _timed(job, job_seconds, box, lambda job=job, box=box, failed=failed: _run_job(job, {**ctx, "gate": box}, wm, http, failed))
        box.apply(wm)  # the Job's watermarks move only now, with its report standing
        if progress:
            progress(reports[job.name])
    if not leg:
        _save_state(releases, wm, http)
        builders = [j.overlays for j in jobs if j.overlays]
        blocked = bool(gate and payload_sink is not None and not refresh and gate())
        if payload_sink is not None and refresh:  # a refresh: its bundles only
            publish_overlays(releases, payload_sink, builders)
        elif payload_sink is not None and any(j.screen_sections or j.stock_sections or j.overlays for j in jobs) and not blocked:
            publish_screens(releases, payload_sink, payload_sink.run_id, builders)
        for name, n in _blame(jobs, releases, getattr(payload_sink, "held", [])).items():  # writes the Worker's write door held (ADR 0029): each Job reports amber with its own count
            reports[name].held = n
    out = [reports[j.name] for j in jobs]
    if door is not None and not leg:
        post_summaries(door, out)
    return out
