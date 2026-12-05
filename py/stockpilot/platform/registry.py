"""The Job registry (ADR 0026, design B2): `config/jobs.json` maps each Job to its group, privacy class and environment.
Adding a Job is its module under `stockpilot/jobs/` plus one line there. The platform runs a group and refuses a name that
is not registered; the morning email's Job list (api/src/email/jobs.ts) and the privacy class (runtime/itemclass.py) read
the same file; `problems` is the registration check CI runs."""
from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from pathlib import Path

PATH = Path(__file__).resolve().parents[3] / "config" / "jobs.json"
CLASSES = ("public", "private")
ENVS = ("public", "models")  # `models`: runs only in the protected environment that holds the model token

Registry = Mapping[str, Mapping[str, str]]


class Unregistered(ValueError):
    """A Job name, group or environment the registry does not allow here."""


def load() -> dict[str, dict[str, str]]:
    return json.loads(PATH.read_text())


def in_group(registry: Registry, group: str) -> list[str]:
    """The Jobs of a group, in registry order."""
    return [name for name, e in registry.items() if e["group"] == group]


def problems(registry: Registry, modules: Sequence[str], after: Mapping[str, Sequence[str]]) -> list[str]:
    """The registration check: every module registered, every entry has a module, a known class and environment, and every
    AFTER names a registered Job with no cycle. `after` maps a module name to its AFTER tuple."""
    out = [f"{m}: a Job module with no registry entry in config/jobs.json" for m in modules if m not in registry]
    out += [f"{n}: a registry entry with no module under stockpilot/jobs/" for n in registry if n not in modules]
    for name, e in registry.items():
        if e.get("class") not in CLASSES:
            out.append(f"{name}: class must be one of {CLASSES}")
        if e.get("env") not in ENVS:
            out.append(f"{name}: env must be one of {ENVS}")
        if not e.get("group"):
            out.append(f"{name}: no group")
    for name, deps in after.items():
        out += [f"{name}: AFTER names unknown Job {d!r}" for d in deps if d not in registry]
    out += _cycles({n: [d for d in after.get(n, ()) if d in registry] for n in registry})
    return out


def _cycles(graph: Mapping[str, Sequence[str]]) -> list[str]:
    remaining = {n: set(d) for n, d in graph.items()}
    while True:
        free = [n for n, d in remaining.items() if not d]
        if not free:
            break
        for n in free:
            del remaining[n]
        for d in remaining.values():
            d.difference_update(free)
    return [f"AFTER forms a cycle through {', '.join(sorted(remaining))}"] if remaining else []
