"""The per-Job report, and its one summary row (counts only) posted through the signed door to Job health."""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Gap:
    what: str
    reason: str


@dataclass
class JobReport:
    name: str
    ok: bool = True
    error: str = ""
    rows_written: int = 0
    rows_read: int = 0
    payloads_sent: int = 0
    seconds: float = 0.0
    coverage: float = 1.0
    gaps: list[Gap] = field(default_factory=list)
    info: object = None  # what the transform says about its rows (a Job's own; never posted)
    notes: dict = field(default_factory=dict)  # a Job's own coverage figures, printed in the report

    def summary(self) -> dict:
        return {"kind": self.name, "ok": self.ok, "rows": self.rows_written, "seconds": round(self.seconds, 2), "coverage": round(self.coverage, 4), "gaps": len(self.gaps)}


def render(reports: list[JobReport]) -> str:
    lines = []
    for r in reports:
        lines.append(f"{'ok  ' if r.ok else 'FAIL'} {r.name}: wrote {r.rows_written} rows, {r.payloads_sent} payloads sent, read {r.rows_read}, {r.seconds:.1f}s, coverage {r.coverage:.0%}, {len(r.gaps)} gaps")
        if r.error:
            lines.append(f"     error: {r.error}")
        lines.extend(f"     {k}: {v}" for k, v in r.notes.items())
        lines.extend(f"     gap: {g.what}: {g.reason}" for g in r.gaps[:20])
    return "\n".join(lines)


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
