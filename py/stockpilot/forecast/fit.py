"""The Forecast's fit (GLOSSARY: Forecast): what the Replay decided and the live Job runs on, kept in `data/forecast_fit.json`.

    fit = load(FIT_JSON)           # None while no fit was written
    save(FIT_JSON, fit)            # `python -m stockpilot.forecast --write-fit`, run locally on Real local history

It holds the Factor families that count (those whose past-data test passed on the days before the fit's day), each family's result, the ten-bin
`Calibration` of out-of-sample predictions and the published reliability table: the chance told before each year against what that year showed.
Numbers only; no name, amount or holding."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from . import Calibration, ReliabilityBin
from .family_test import Result

FIT_JSON = Path(__file__).resolve().parents[3] / "data" / "forecast_fit.json"


@dataclass(frozen=True)
class Fit:
    as_of: str  # the last day of the history it was fitted on
    counting: tuple[str, ...]
    calibration: Calibration | None
    families: tuple[Result, ...]
    reliability: tuple[ReliabilityBin, ...]

    @property
    def cases(self) -> int:
        """The out-of-sample cases behind the calibration."""
        return sum(self.calibration.n) if self.calibration else 0

    @property
    def base_rate(self) -> float | None:
        """The share of those cases that beat the TRI."""
        c = self.calibration
        return sum(h * n for h, n in zip(c.hit, c.n)) / sum(c.n) if c and sum(c.n) else None


def save(path: Path, fit: Fit) -> None:
    c = fit.calibration
    body = {"as_of": fit.as_of, "counting": list(fit.counting), "calibration": {"hit": list(c.hit), "n": list(c.n)} if c else None,
            "families": [r.__dict__ for r in fit.families], "reliability": [b.__dict__ for b in fit.reliability]}
    path.write_text(json.dumps(body, indent=1, sort_keys=True) + "\n")


def load(path: Path = FIT_JSON) -> Fit | None:
    if not path.exists():
        return None
    b = json.loads(path.read_text())
    c = b["calibration"]
    return Fit(b["as_of"], tuple(b["counting"]), Calibration(tuple(c["hit"]), tuple(c["n"])) if c else None,
               tuple(Result(**r) for r in b["families"]), tuple(ReliabilityBin(**r) for r in b["reliability"]))
