"""The Job registry (ADR 0026, design B2): `config/jobs.json` maps every Job to its group, privacy class and environment.

Adding a Job is its module under `stockpilot.jobs` plus one line there. The platform runs a Job by name or a whole group
("morning") and refuses a name that is neither. The file's order is the run order: a Job is listed after the Jobs it
follows (AFTER), and a check keeps it so. The Worker's email reads the same file for the Jobs it reports on."""
from __future__ import annotations

import importlib
import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

JOBS_DIR = Path(__file__).resolve().parents[1] / "jobs"
REGISTRY_FILE = Path(__file__).resolve().parents[3] / "config" / "jobs.json"
PRIVACY = ("public", "private")
ENVIRONMENTS = ("none", "models")
KINDS = ("job", "derived")  # a derived view has no source and no table of its own: it builds its sections from the model tables other Jobs wrote
SCORES = ("average", "lightgbm")  # where the live Forecast's score comes from (the `forecast` Job's one switch): the families' average, or the LightGBM challenger
NOT_DERIVED = ("SOURCES", "transform", "OUTPUT")  # what a derived view's module does not declare


class Unregistered(ValueError):
    """A name that is neither a registered Job nor a group."""


@dataclass(frozen=True)
class Entry:
    name: str
    group: str
    privacy: str  # "public" items: the log may name them; "private": counts only (#281)
    environment: str  # "models": needs the model token, the secret of the protected `models` environment (main only)
    coverage: float | None = None  # the share of its asks a run must get answered to be ok (Absent counts as answered); below it the Job is partial (amber). None: no source to judge
    score: str = "average"  # the `forecast` Job's score source, one of `SCORES`: "lightgbm" switches the live Forecast to the challenger (set only on a win on unseen years)
    kind: str = "job"  # "derived": a view of the model tables, declared with only AFTER and SECTIONS (and OVERLAYS); "job": fetches, transforms and writes a table


def entries(path: Path = REGISTRY_FILE) -> dict[str, Entry]:
    return {name: Entry(name, **row) for name, row in json.loads(path.read_text()).items()}


def expand(names: list[str], registry: Mapping[str, Entry] | None = None) -> list[str]:
    """Job names and group names to Job names, each once, in registry order. Anything else is refused."""
    registry = entries() if registry is None else registry
    chosen: set[str] = set()
    for name in names:
        if name in registry:
            chosen.add(name)
        elif members := [e.name for e in registry.values() if e.group == name]:
            chosen.update(members)
        else:
            raise Unregistered(f"{name!r} is not a registered Job or group (config/jobs.json)")
    return [n for n in registry if n in chosen]


def kind_of(name: str, registry: Mapping[str, Entry] | None = None) -> str:
    """"derived" for a view of the model tables, "job" for everything else (a name nobody registered is a Job)."""
    registry = entries() if registry is None else registry
    return registry[name].kind if name in registry else "job"


def coverage_of(name: str, registry: Mapping[str, Entry] | None = None) -> float | None:
    """The coverage threshold the registry declares for a Job (None for a Job with none, or nobody registered)."""
    registry = entries() if registry is None else registry
    return registry[name].coverage if name in registry else None


def privacy(name: str, registry: Mapping[str, Entry] | None = None) -> str:
    """What a Job's log may say. A Job nobody registered is treated as private, so it stays quiet."""
    registry = entries() if registry is None else registry
    return registry[name].privacy if name in registry else "private"


def environment_for(names: list[str], registry: Mapping[str, Entry] | None = None) -> str:
    """The environment a run of these Jobs needs: `models` if any one of them does, else `none`."""
    registry = entries() if registry is None else registry
    return "models" if any(registry[n].environment == "models" for n in names) else "none"


def modules() -> set[str]:
    """Every Job module: a package under `stockpilot.jobs`. Found on disk, so the platform never imports a Job to list them."""
    return {p.parent.name for p in JOBS_DIR.glob("*/__init__.py")}


def declares(names) -> dict[str, frozenset[str]]:
    return {n: frozenset(k for k in NOT_DERIVED if hasattr(importlib.import_module(f"stockpilot.jobs.{n}"), k)) for n in names}


def after_of(names) -> dict[str, tuple[str, ...]]:
    return {n: tuple(getattr(importlib.import_module(f"stockpilot.jobs.{n}"), "AFTER", ())) for n in names}


def _cycle(after: Mapping[str, tuple[str, ...]]) -> list[str] | None:
    state: dict[str, int] = {}
    path: list[str] = []

    def visit(n: str) -> list[str] | None:
        if state.get(n) == 2:
            return None
        if state.get(n) == 1:
            return path[path.index(n):] + [n]
        state[n] = 1
        path.append(n)
        for m in after.get(n, ()):
            if m in after and (found := visit(m)):
                return found
        path.pop()
        state[n] = 2
        return None

    return next((c for n in after if (c := visit(n))), None)


def problems(registry: Mapping[str, Entry], *, modules: set[str], after: Mapping[str, tuple[str, ...]],
             declares: Mapping[str, frozenset[str]] | None = None) -> list[str]:
    out = [f"{n}: a Job module with no registry entry; add a line to config/jobs.json" for n in sorted(modules - set(registry))]
    out += [f"{n}: a registry entry with no module under py/stockpilot/jobs" for n in sorted(set(registry) - modules)]
    for e in registry.values():
        if e.privacy not in PRIVACY:
            out.append(f"{e.name}: privacy {e.privacy!r} is not one of {PRIVACY}")
        if e.environment not in ENVIRONMENTS:
            out.append(f"{e.name}: environment {e.environment!r} is not one of {ENVIRONMENTS}")
        if e.coverage is not None and not 0 < e.coverage <= 1:
            out.append(f"{e.name}: coverage {e.coverage!r} is not a share between 0 and 1")
        if e.score not in SCORES:
            out.append(f"{e.name}: score {e.score!r} is not one of {SCORES}")
        if e.kind not in KINDS:
            out.append(f"{e.name}: kind {e.kind!r} is not one of {KINDS}")
        elif e.kind == "derived" and (extra := sorted((declares or {}).get(e.name, ()))):
            out.append(f"{e.name}: a derived view declares no {', '.join(extra)}; make it a Job, or drop them")
    order = list(registry)
    for n, follows in after.items():
        for m in follows:
            if m not in registry:
                out.append(f"{n}: AFTER names {m!r}, an unknown Job")
            elif n in order and order.index(m) > order.index(n):
                out.append(f"{n}: listed before {m!r}, which it follows; registry order is run order")
    if loop := _cycle(after):
        out.append("AFTER forms a cycle: " + " -> ".join(loop))
    return out


def check() -> list[str]:
    on_disk = modules()
    return problems(entries(), modules=on_disk, after=after_of(on_disk), declares=declares(on_disk))
