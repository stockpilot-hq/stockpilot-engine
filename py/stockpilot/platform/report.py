"""The per-Job report, and its health line (counts only) posted through the signed door."""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime

from stockpilot.io import JobClient
from stockpilot.io.clock import ist_text


@dataclass(frozen=True)
class Gap:
    what: str
    reason: str
    source: str = ""
    day: str = ""  # the day the missing file belongs to
    refused: bool = False  # the source refused or failed (sign-in, HTTP status, an error page), as against a file that is simply not there


@dataclass
class SourceTally:
    """What one outside source did for a run's asks: `answered` came back with a file, `absent` had nothing for the ask (normal), `refused` would not answer."""

    asked: int = 0
    answered: int = 0
    absent: int = 0
    refused: int = 0

    def add(self, other: SourceTally) -> None:
        self.asked, self.answered, self.absent, self.refused = self.asked + other.asked, self.answered + other.answered, self.absent + other.absent, self.refused + other.refused


@dataclass
class JobReport:
    name: str
    ok: bool = True
    error: str = ""
    rows_written: int = 0
    rows_read: int = 0
    sections_built: int = 0
    seconds: float = 0.0
    coverage: float = 1.0
    gaps: list[Gap] = field(default_factory=list)
    info: object = None  # what the transform says about its rows (a Job's own; never posted)
    notes: dict = field(default_factory=dict)  # a Job's own coverage figures, printed in the report
    earliest: dict = field(default_factory=dict)  # source -> the earliest day a file was fetched for
    held: int = 0  # writes the Worker's write door held in this run's publish (ADR 0029): the Job reports amber with the count
    stale: list = field(default_factory=list)  # failed Jobs this one depends on: it ran on what they last published
    sources: dict = field(default_factory=dict)  # outside system -> SourceTally: what each source did for this Job's asks (ADR 0030)
    changed: dict = field(default_factory=dict)  # outside system -> what differs, when a source answered in a shape the adapter does not know
    stock_share: float | None = None  # the share of the market's stocks the rows cover (prices, quotes): coverage never rises above it, whatever the asks say
    threshold: float | None = None  # the registry's coverage threshold for this Job: below it the Job is partial (amber)

    @property
    def partial(self) -> bool:
        return self.ok and bool(self.held or (self.threshold is not None and self.coverage < self.threshold))

    @property
    def status(self) -> str:
        """`error` (the Job failed), `partial` (it ran but held writes or covered less than its threshold: amber), or `ok`."""
        return "error" if not self.ok else "partial" if self.partial else "ok"

    @property
    def detail(self) -> str:
        """Why a partial Job is partial, in plain words."""
        why = []
        if self.threshold is not None and self.coverage < self.threshold:
            why.append(f"coverage {self.coverage:.0%} under the {self.threshold:.0%} it needs")
        if self.held:
            why.append(f"{self.held} writes held")
        return ", ".join(why)

    def tally(self, source: str, got: SourceTally) -> None:
        self.sources.setdefault(source, SourceTally()).add(got)
        asks = [t for name, t in self.sources.items() if name != "raw_store"]  # the raw store is not one of the Job's asks
        asked = sum(t.asked for t in asks)
        self.coverage = (asked - sum(t.refused for t in asks)) / asked if asked else 1.0  # Absent counts as answered
        if self.stock_share is not None:
            self.coverage = min(self.coverage, self.stock_share)


def render(reports: list[JobReport]) -> str:
    lines = []
    for r in reports:
        lines.append(f"{ {'ok': 'ok  ', 'partial': 'PART', 'error': 'FAIL'}[r.status] } {r.name}: wrote {r.rows_written} rows, {r.sections_built} sections built, read {r.rows_read}, {r.seconds:.1f}s, coverage {r.coverage:.0%}, {len(r.gaps)} gaps")
        if r.error:
            lines.append(f"     error: {r.error}")
        if r.held:
            lines.append(f"     {r.held} writes held by the write door")
        if r.threshold is not None and r.coverage < r.threshold:
            lines.append(f"     PARTIAL: coverage {r.coverage:.0%} under the {r.threshold:.0%} this Job needs")
        lines.extend(f"     source {name}: {t.asked} asked, {t.answered} answered, {t.absent} absent, {t.refused} refused" for name, t in r.sources.items())
        lines.extend(f"     source {name} CHANGED: {what}" for name, what in r.changed.items())
        if r.stale:
            lines.append(f"     STALE: ran on the last published data of failed Job {', '.join(r.stale)}")
        lines.extend(f"     {k}: {v}" for k, v in r.notes.items())
        if r.earliest:
            lines.append("     earliest day: " + ", ".join(f"{s} {d}" for s, d in r.earliest.items()))
        lines.extend(gap_lines(r.gaps))
    return "\n".join(lines)


def timing_line(scheduled: str, started: datetime) -> str:
    """When the run was due and when it began, in IST. `scheduled` is the ISO time the Worker's cron passed (empty: a hand dispatch)."""
    if not scheduled:
        return f"scheduled: not given (by hand), started {ist_text(started)}"
    due = datetime.fromisoformat(scheduled.replace("Z", "+00:00"))
    late = (started - due).total_seconds() / 60
    return f"scheduled {ist_text(due)}, started {ist_text(started)} ({late:.1f} minutes late)"


def usage_line(kv_writes: int, model_calls: int, seconds: float, dry: bool = False) -> str:
    """What the run spent, measured: the screen-store (KV) writes, the model calls, the minutes."""
    kv = f"KV writes {kv_writes} (a real run would write this many)" if dry else f"KV writes {kv_writes}"
    return f"usage: {kv}, model calls {model_calls}, minutes {seconds / 60:.1f}"


GAP_RANGES_SHOWN = 30
REASONS_SHOWN = 3


def _cause(reason: str) -> str:
    """What the source did, without the runner that asked or the circuit's failure count (`refused on leg0: circuit open after 5 failures (HTTP 401)` -> `HTTP 401`)."""
    reason = re.sub(r"^refused on \S+: ", "", reason)
    return m.group(1) if (m := re.fullmatch(r"circuit open after \d+ failures \((.*)\)", reason)) else reason


def refusal_text(gaps: list[Gap]) -> str:
    """`3235x sign-in failed: no cookie, 2x HTTP 429: ...`: the refusals by cause, most common first (the first seen first among equals). Empty when none."""
    counts = Counter(_cause(g.reason) for g in gaps if g.refused)
    return ", ".join(f"{n}x {why}" for why, n in counts.most_common(REASONS_SHOWN))


def gap_lines(gaps: list[Gap]) -> list[str]:
    """Gaps by source: a count, then the runs of consecutive missing days as `first..last` (a gap with no day is listed by name)."""
    out = []
    for source in dict.fromkeys(g.source for g in gaps):
        mine = [g for g in gaps if g.source == source]
        days = sorted({g.day for g in mine if g.day})
        runs: list[list[str]] = []
        for d in days:
            if runs and (date.fromisoformat(d) - date.fromisoformat(runs[-1][1])).days <= 3:  # a weekend does not break a run
                runs[-1][1] = d
            else:
                runs.append([d, d])
        shown = ", ".join(a if a == b else f"{a}..{b}" for a, b in runs[:GAP_RANGES_SHOWN])
        more = f" (+{len(runs) - GAP_RANGES_SHOWN} more runs)" if len(runs) > GAP_RANGES_SHOWN else ""
        out.append(f"     gaps {source}: {len(mine)} ({mine[0].reason}){': ' + shown + more if shown else ''}")
        if why := refusal_text(mine):
            out.append(f"     refused {source}: {why}")
        out.extend(f"     gap: {g.what}: {g.reason}" for g in mine[:5] if not g.day)
    return out


def post_summaries(door, reports: list[JobReport]) -> list[str]:
    """One health report per Job (and one call for every source's outcomes) through the signed door: it ran or it broke, and the rows it wrote. Counts only. Returns door
    problems; never raises."""
    problems = []
    try:
        from .source_health import source_rows

        if rows := source_rows(reports):
            JobClient(door).report_sources(rows)  # one call a run: database rows on the Worker, no KV key
    except Exception as e:  # noqa: BLE001 - best effort, like the Job summaries
        problems.append(f"sources: {e}")
    for r in reports:
        try:
            if r.partial and r.held and not r.detail.startswith("coverage"):
                JobClient(door).report(r.name, "refused", r.rows_written, f"{r.held} writes held")
            elif r.partial:
                JobClient(door).report(r.name, "partial", r.rows_written, r.detail)
            else:
                JobClient(door).report(r.name, "ok" if r.ok else "error", r.rows_written, None if r.ok else r.error[:300])
        except Exception as e:  # noqa: BLE001 - health is best-effort; the run's result stands
            problems.append(f"{r.name}: {e}")
    return problems
