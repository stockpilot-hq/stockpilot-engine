"""Source health (ADR 0030): what each outside source did in a run, as one row per source, sent once with the Job summaries.
The Worker keeps the rows (kind `source` in the health table) and works out the colour from the last days; this module only counts."""
from __future__ import annotations

from .report import JobReport, SourceTally

SYSTEMS = ("nse_archives", "bse", "nse_api", "yahoo", "news_feeds", "amfi", "raw_store")
_LABELS = (("NSE archives", "nse_archives"), ("BSE", "bse"), ("NSE", "nse_api"), ("Yahoo", "yahoo"), ("news feed", "news_feeds"), ("AMFI", "amfi"), ("raw store", "raw_store"))


def system_of(label: str) -> str:
    """The source a Job's name for a read belongs to (`NSE archives bhavcopy` -> `nse_archives`); the label itself when it is none we know."""
    return next((system for prefix, system in _LABELS if label.startswith(prefix)), label)


def _under(t: SourceTally, threshold: float) -> bool:
    """Whether this source's own answered share (Absent counts as answered) is below `threshold`."""
    return bool(t.asked) and (t.asked - t.refused) / t.asked < threshold


def _short_sources(r: JobReport) -> set[str]:
    """The sources a Job below its coverage threshold is short on: those whose own share is below it. When none is (the Job's rows covered too few
    stocks though every ask was answered) its outside sources share the blame; the raw store is no ask of the Job, so it is never short."""
    if r.threshold is None or r.coverage >= r.threshold:
        return set()
    own = {n for n, t in r.sources.items() if n != "raw_store" and _under(t, r.threshold)}
    return own or {n for n in r.sources if n != "raw_store"}


def source_rows(reports: list[JobReport]) -> list[dict]:
    """One row per source over every Job of the run: its outcome counts, what Changed (if it did), and whether a Job that reads it ran below its
    coverage threshold (`short`). Counts and the adapter's own words only: no item names."""
    total: dict[str, SourceTally] = {}
    changed: dict[str, str] = {}
    short: set[str] = set()
    for r in reports:
        short |= _short_sources(r)
        for name, t in r.sources.items():
            total.setdefault(name, SourceTally()).add(t)
        changed.update(r.changed)
    return [{"source": n, "asked": t.asked, "answered": t.answered, "absent": t.absent, "refused": t.refused, "changed": changed.get(n), "short": n in short}
            for n, t in sorted(total.items())] + [{"source": n, "asked": 0, "answered": 0, "absent": 0, "refused": 0, "changed": w, "short": False}
                                                  for n, w in sorted(changed.items()) if n not in total]
