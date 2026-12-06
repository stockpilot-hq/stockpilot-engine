"""The per-Job report, and its one summary row (counts only) posted through the signed door to Job health."""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import date


@dataclass(frozen=True)
class Gap:
    what: str
    reason: str
    source: str = ""
    day: str = ""  # the day the missing file belongs to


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

    def summary(self) -> dict:
        return {"kind": self.name, "ok": self.ok, "rows": self.rows_written, "seconds": round(self.seconds, 2), "coverage": round(self.coverage, 4), "gaps": len(self.gaps)}


def render(reports: list[JobReport]) -> str:
    lines = []
    for r in reports:
        lines.append(f"{'ok  ' if r.ok else 'FAIL'} {r.name}: wrote {r.rows_written} rows, {r.sections_built} sections built, read {r.rows_read}, {r.seconds:.1f}s, coverage {r.coverage:.0%}, {len(r.gaps)} gaps")
        if r.error:
            lines.append(f"     error: {r.error}")
        lines.extend(f"     {k}: {v}" for k, v in r.notes.items())
        if r.earliest:
            lines.append("     earliest day: " + ", ".join(f"{s} {d}" for s, d in r.earliest.items()))
        lines.extend(gap_lines(r.gaps))
    return "\n".join(lines)


GAP_RANGES_SHOWN = 30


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
        out.extend(f"     gap: {g.what}: {g.reason}" for g in mine[:5] if not g.day)
    return out


def post_summaries(door, reports: list[JobReport]) -> list[str]:
    """One begin and one end per Job on the existing Job-health route. Counts only. Returns door problems; never raises."""
    problems = []
    for r in reports:
        run_id = f"{r.name}-{uuid.uuid4().hex[:12]}"
        try:
            door.job_begin(r.name, run_id)
            door.job_end(run_id, r.ok, result=json.dumps(r.summary()), error=None if r.ok else r.error[:300])
        except Exception as e:  # noqa: BLE001 - health is best-effort; the run's result stands
            problems.append(f"{r.name}: {e}")
    return problems
