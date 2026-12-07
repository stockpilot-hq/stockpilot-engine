"""The dependency-ordered runner: fetch (fan-out, reroute) -> raw layer -> transform -> invariants -> content-hash publish -> report."""
from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date, timedelta

from stockpilot.io.clock import ist_now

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
from .job import Item, Job, Window
from .publish import (
    MODEL_TAG,
    check_rows,
    merge_existing,
    ModelReader,
    publish_table,
    read_table,
)
from .raw_store import RawStore
from .releases import raw_name, raw_tag
from .report import Gap, JobReport, post_summaries
from .screens import publish, publish_overlays, publish_screens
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

    def __init__(self, job: Job, raw: RawStore, transport: Transport, http: HttpCache, sleep, refetch: bool):
        self.job, self.raw, self.transport, self.http, self.sleep, self.refetch = job, raw, transport, http, sleep, refetch
        self._clients: dict[tuple[str, str], Client] = {}
        self._lock = threading.RLock()

    def client(self, source: str, runner: str) -> Client:
        with self._lock:
            key = (source, runner)
            if key not in self._clients:
                self._clients[key] = Client(self.transport, self.job.sources[source].policy, runner, self.sleep, self.job.sources[source].signin)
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
        if not self.refetch:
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


def _window(job: Job, start: str | None, end: str | None, wm: Watermarks) -> Window:
    """The run's days: `start` if given, else the day after the watermark; a source with no watermark yet starts at its first day."""
    end = end or ist_now().date().isoformat()
    firsts = {s: wm.next_day(s) or src.first_day or end for s, src in job.sources.items()}
    start = start or min((d for s, d in firsts.items() if not (job.sources[s].last_day and d > job.sources[s].last_day)), default=end)  # a source past its last day no longer sets the start
    return Window(min(start, end), end)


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
    symbols = _symbols(releases, symbols) if any(s.symbol_urls for j in jobs for s in j.sources.values()) else []
    for job in jobs:
        window = _window(job, start, end, wm)
        for name, source in job.sources.items():
            if not source.private and not source.follow:
                tags.update(raw_tag(name, i.day) for i in source.items(window, symbols))
    return sorted(tags)


def _note_earliest(rep: JobReport, source: str, outcomes: list[_Outcome]) -> None:
    days = [o.item.day for o in outcomes if o.raw]
    if days:
        rep.earliest[source] = min(days)


def _complete_through(outcomes: list[_Outcome]) -> str | None:
    """The latest day with every earlier item either fetched or genuinely missing."""
    last = None
    for o in sorted(outcomes, key=lambda o: o.item.day):
        if o.refused:
            break
        last = o.item.day
    return last


def _run_job(job, ctx, wm: Watermarks, http: HttpCache, deps_failed: list[str]) -> JobReport:
    rep = JobReport(job.name)
    t0 = time.monotonic()
    try:
        if deps_failed:
            raise RuntimeError(f"blocked by failed Job {', '.join(deps_failed)}")
        window = _window(job, ctx["start"], ctx["end"], wm)
        f = _Fetch(job, ctx["raw"], ctx["transport"], http, ctx["sleep"], ctx["refetch"])
        legs, workers = ctx["legs"], ctx["workers"]
        raw: dict[str, list[Raw]] = {}
        planned = got = 0
        advance: dict[str, str] = {}
        symbols = _symbols(ctx["store"], ctx["symbols"]) if any(s.symbol_urls for s in job.sources.values()) else []
        for name, source in job.sources.items():
            items = source.items(window, symbols, raw)
            outcomes: list[_Outcome] = []
            retry: list[tuple[int, Item]] = []
            if ctx["leg"]:  # one matrix leg: fetch its share into the raw layer and stop; the merge run does the rest
                i, n = ctx["leg"]
                # a source that follows links is already this leg's share: the links come from the answers this leg fetched
                mine = f.pass_over(name, items if source.follow else leg_items(items, i, n), f"leg{i}", workers)
                raw[name] = sorted((o.raw for o in mine if o.raw), key=lambda r: (r.day, r.url))
                rep.gaps += [Gap(o.item.url, o.gap, name, o.item.day) for o in mine if o.gap]
                planned += len(mine)
                got += sum(1 for o in mine if o.raw)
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
            _note_earliest(rep, name, outcomes)
            rep.gaps += [Gap(o.item.url, o.gap, name, o.item.day) for o in outcomes if o.gap]
            raw[name] = sorted(kept, key=lambda r: (r.day, r.url))
            through = _complete_through(outcomes)
            if through:
                advance[name] = through
        ctx["raw"].flush()  # the raw files are in the store before the watermark says they were fetched
        for name, through in advance.items():
            wm.advance(name, through)
        rep.coverage = got / planned if planned else 1.0
        if ctx["leg"]:
            return _finish(rep, t0)
        tables = {t: read_table(ctx["store"], t) for t in job.reads}
        tables.update({t: ModelReader(ctx["store"]).table(t, list(cols), since=_since(window.end, job.arrow_days.get(t))) for t, cols in job.arrow_reads.items()})
        rows = job.transform(raw, tables) if (job.reads or job.arrow_reads) else job.transform(raw)
        rep.rows_read = len(rows)
        rep.info = getattr(rows, "info", None)
        check_rows(rows, job.output, raw)
        extra = job.also(rows, raw, tables) if job.also else None
        if rows and job.output.door:
            rep.rows_written = job.output.door(rows)
        elif rows:
            pub = publish_table(ctx["store"], job.output, rows, known_from=window.end)
            rep.rows_written = len(rows) if pub.written else 0
        if extra:
            for output, more in extra.tables:
                check_rows(more, output, raw)
                if (more or not output.cumulative) and publish_table(ctx["store"], output, more, known_from=window.end).written:
                    rep.rows_written += len(more)
            rep.notes.update(extra.notes)
        if job.screen_sections or job.stock_sections:
            rep.sections_built = publish(ctx["store"], job, merge_existing(ctx["store"], job.output, []), lambda: ist_now().isoformat(timespec="seconds"))
    except ReplayMiss as e:
        rep.ok, rep.error = False, f"no recording: {e}"
    except Exception as e:
        rep.ok, rep.error = False, f"{type(e).__name__}: {e}" if not isinstance(e, RuntimeError) else str(e)
    try:
        ctx["raw"].flush()  # a Job that failed midway still keeps the files it fetched
    except Exception as e:
        rep.ok, rep.error = False, rep.error or f"raw store: {type(e).__name__}: {e}"
    return _finish(rep, t0)


def _timed(job: Job, seconds: float | None, work: Callable[[], JobReport]) -> JobReport:
    """`work()` within `seconds`. A thread cannot be stopped, so one past its time is left behind (a daemon: it cannot hold the exit)
    and the Job is reported failed; its dependents are blocked as for any failed Job."""
    if not seconds:
        return work()
    box: list = []
    worker = threading.Thread(target=lambda: box.append(work()), daemon=True, name=f"job-{job.name}")
    worker.start()
    worker.join(seconds)
    if box:
        return box[0]
    if worker.is_alive():
        return JobReport(job.name, ok=False, error=f"timed out after {seconds:.0f}s; the Jobs after it went on", seconds=seconds)
    raise RuntimeError(f"{job.name} stopped without a report")  # the work raised: _run_job catches everything, so this is a bug


def _finish(rep: JobReport, t0: float) -> JobReport:
    rep.seconds = time.monotonic() - t0
    return rep


def _load_state(store) -> tuple[Watermarks, HttpCache]:
    raw = store.get(MODEL_TAG, STATE)
    d = json.loads(raw) if raw else {}
    return Watermarks(d.get("watermarks")), HttpCache(d.get("http"))


def _save_state(store, wm: Watermarks, http: HttpCache) -> None:
    if wm.dirty or http.dirty:
        store.put(MODEL_TAG, STATE, json.dumps({"watermarks": wm.days, "http": http.entries}, sort_keys=True, indent=1).encode())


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
) -> list[JobReport]:
    """Run Jobs in dependency order. A failing Job never skips an unrelated one. A Job still running after `job_seconds` is failed as
    timed out (so one stuck call cannot starve the Jobs after it); `progress` is told of each Job as it ends. With STOCKPILOT_REPLAY=<dir> every
    request answers from recordings and a missing one fails the Job. `refresh` is the 15-minute news refresh between runs (#446):
    it fetches again what is already kept for today, keeps no raw file, and sends only the overlays that changed (no screen, no run pointer)."""
    env = os.environ if env is None else env
    if env.get("STOCKPILOT_REPLAY"):
        transport, sleep = replay_transport(env["STOCKPILOT_REPLAY"]), (lambda _s: None)  # recordings never need cooling down
    transport = transport or urllib_transport
    wm, http = _load_state(releases)
    ctx = dict(store=releases, raw=RawStore(releases, keep=not refresh), transport=transport, start=start, end=end, workers=workers, legs=legs, leg=leg, runner=runner, refetch=refetch or refresh, sleep=sleep, payload_sink=payload_sink, symbols=symbols)
    reports: dict[str, JobReport] = {}
    for job in _order(jobs):
        failed = [a for a in job.after if a in reports and not reports[a].ok]
        reports[job.name] = _timed(job, job_seconds, lambda: _run_job(job, ctx, wm, http, failed))
        if progress:
            progress(reports[job.name])
    if not leg:
        _save_state(releases, wm, http)
        builders = [j.overlays for j in jobs if j.overlays]
        if payload_sink is not None and refresh:  # a refresh: its bundles only
            publish_overlays(releases, payload_sink, builders)
        elif payload_sink is not None and any(j.screen_sections or j.stock_sections or j.overlays for j in jobs):
            publish_screens(releases, payload_sink, payload_sink.run_id, builders)
    out = [reports[j.name] for j in jobs]
    if door is not None and not leg:
        post_summaries(door, out)
    return out
