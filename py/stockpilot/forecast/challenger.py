"""The LightGBM challenger (GLOSSARY: Challenger): a gradient-boosted model on the same Factor family scores the average votes over, fitted walk-forward on the
Replay's windows and measured beside the average over the same tape.

    wf = LightGbmWalkForward(levels, results=..., dividends=..., shareholdings=...)
    measure = replay(inputs, wf.config(), ...)                  # the challenger's top 25, as the average's `WalkForward(...).config()`
    decide(average_measure, measure, holdout_from=2021)         # the switch: only on a win on years it never saw
    save(CHALLENGER_JSON, wf.challenger_fit(tape))              # what the live Job runs on when the registry's `forecast` entry says `"score": "lightgbm"`

The inputs are the ten-plus family scores of a stock on a day (a family with nothing to say about a stock is a gap the trees handle as missing); the label is
the stock's percentile among that day's stocks by 63-day excess return over the TRI. A year is scored by a model fitted on the days whose outcome was known
`PURGE + EMBARGO` days before it starts, so no year is ever scored by a model that saw it; its chance is the same ten-bin calibration of out-of-sample
percentiles the average's is. Pure numpy and lightgbm over built tables: no source, no clock."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import lightgbm as lgb
import numpy as np

from stockpilot.analysis import method
from stockpilot.replay import FILL_WAIT, MAIN, STEP, Config, Measure, Tape

from . import Calibration, ReliabilityBin
from .families import FAMILIES
from .walk_forward import WalkForward, Window

CHALLENGER_JSON = Path(__file__).resolve().parents[3] / "data" / "forecast_challenger.json"
FEATURES = tuple(f.name for f in FAMILIES)
ANCHOR = "momentum"  # the family every stock the challenger scores has a score from: the one with no filings behind it
MIN_ROWS = 1000  # (stock, day) cases a model needs to be fitted on; fewer and a year has no challenger score
ROUNDS = 100
SEED = 7


def params(rows: int) -> dict:
    """Small trees, strong shrinkage and a leaf of at least a hundredth of the cases: a stock's 63-day excess is mostly noise, and the days overlap."""
    return {"objective": "regression", "learning_rate": 0.05, "num_leaves": 8, "min_data_in_leaf": max(50, rows // 100), "feature_fraction": 0.8, "bagging_fraction": 0.7,
            "bagging_freq": 1, "lambda_l2": 10.0, "seed": SEED, "deterministic": True, "force_row_wise": True, "num_threads": 4, "verbose": -1}


LABEL_POWER = 4  # the label weighs the best cases most: the top 25 is what is measured, and a plain percentile fitted the middle (chosen on the years to 2020 alone)


def label_of(excess: np.ndarray) -> np.ndarray:
    """What the model learns for a day's cases: each one's percentile among them by excess return (so a day of rising markets teaches no more than a day of
    falling ones), raised to `LABEL_POWER`."""
    return method.rank01(excess) ** LABEL_POWER


def matrix(scores: dict[str, np.ndarray]) -> np.ndarray:
    """The families' scores as one row a stock (columns in `FEATURES`' order)."""
    return np.column_stack([scores[n] for n in FEATURES]).astype(np.float32)


class Model:
    def __init__(self, booster: lgb.Booster):
        self.booster = booster

    @classmethod
    def train(cls, x: np.ndarray, y: np.ndarray) -> "Model":
        """Fits on `x` (rows of `matrix`) against `y`, each case's percentile among its day's stocks by excess return."""
        return cls(lgb.train(params(len(y)), lgb.Dataset(x, label=y, feature_name=list(FEATURES)), num_boost_round=ROUNDS))

    @classmethod
    def loads(cls, text: str) -> "Model":
        return cls(lgb.Booster(model_str=text))

    def dumps(self) -> str:
        return self.booster.model_to_string()

    def score(self, scores: dict[str, np.ndarray]) -> np.ndarray:
        """Each stock's score, higher is better; NaN for a stock the anchor family gave no score."""
        x = matrix(scores)
        out = np.full(len(x), np.nan)
        speaks = np.isfinite(x[:, FEATURES.index(ANCHOR)])
        if speaks.any():
            out[speaks] = self.booster.predict(x[speaks])
        return out

    def contributions(self, scores: dict[str, np.ndarray]) -> np.ndarray:
        """Each family's share of each stock's score, one column a family (`FEATURES`' order): the trees' own attribution of the prediction, with the part
        no family owns (the base level, and what a gap in a family added) shared equally among the families that spoke. NaN for a family with nothing to say
        about the stock, and rows add up to the score."""
        x = matrix(scores)
        out = np.full(x.shape, np.nan)
        speaks = np.isfinite(x[:, FEATURES.index(ANCHOR)])
        if not speaks.any():
            return out
        owned = self.booster.predict(x[speaks], pred_contrib=True)
        said = np.isfinite(x[speaks])
        share = np.where(said, owned[:, :-1], 0.0)
        extra = (owned.sum(axis=1) - share.sum(axis=1)) / said.sum(axis=1)
        out[speaks] = np.where(said, share + extra[:, None], np.nan)
        return out


@dataclass(frozen=True)
class ChallengerFit:
    """What the live Job runs on when the challenger is the score source: the model fitted on every day whose outcome is known, and the chance it told out of sample."""

    as_of: str
    model: str
    calibration: Calibration | None
    reliability: tuple[ReliabilityBin, ...]


def save(path: Path, fit: ChallengerFit) -> None:
    c = fit.calibration
    body = {"as_of": fit.as_of, "calibration": {"hit": list(c.hit), "n": list(c.n)} if c else None, "reliability": [b.__dict__ for b in fit.reliability], "model": fit.model}
    path.write_text(json.dumps(body, indent=1, sort_keys=True) + "\n")


def load(path: Path = CHALLENGER_JSON) -> ChallengerFit | None:
    if not path.exists():
        return None
    b = json.loads(path.read_text())
    c = b["calibration"]
    return ChallengerFit(b["as_of"], b["model"], Calibration(tuple(c["hit"]), tuple(c["n"])) if c else None, tuple(ReliabilityBin(**r) for r in b["reliability"]))


class LightGbmWalkForward(WalkForward):
    """The challenger as a Replay configuration: the average's walk-forward with the score taken from a model fitted before each test year."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._models: dict[int, Model | None] = {}  # train_end -> its model (None: too little to fit on)

    def config(self) -> Config:
        return Config("lightgbm", self._fit)

    def challenger_fit(self, tape: Tape, first_year: int = 2010) -> ChallengerFit:
        """What the live Job runs on, fitted as of the tape's last day exactly as a test year is. Run after `replay`, it also holds the reliability table told before each year."""
        tape = self._bind(tape)
        end = len(tape.dates) - 1
        model = self._model_at(tape, end)
        if model is None:
            raise ValueError("too little history to fit the challenger on")
        calibration = self._calibration_at(tape, Window(int(tape.dates[-1][:4]) + 1, end, end + 1, end + 1))
        return ChallengerFit(tape.dates[-1], model.dumps(), calibration, tuple(self.reliability(first_year)))

    def _note_fit(self, tape: Tape, w: Window) -> None:
        pass  # there are no counting families to note

    def _combine(self, tape: Tape, t: int, train_end: int) -> np.ndarray:
        model = self._model_at(tape, train_end)
        return model.score(self._scores(tape, t)) if model else np.full(len(tape.isins), np.nan)

    def _model_at(self, tape: Tape, train_end: int) -> Model | None:
        if train_end not in self._models:
            x, y = [], []
            for t in range(method.FIRST_DAY, train_end - FILL_WAIT - MAIN + 1, STEP):  # days whose outcome was known by `train_end`
                scores = self._scores(tape, t)
                got = self._outcomes(tape, t, scores[ANCHOR])
                if got is None:
                    continue
                cols, ex = got
                ok = np.isfinite(ex)
                x.append(matrix(scores)[cols[ok]])
                y.append(label_of(ex[ok]))
            rows = sum(len(v) for v in y)
            self._models[train_end] = Model.train(np.concatenate(x), np.concatenate(y)) if rows >= MIN_ROWS else None
        return self._models[train_end]


@dataclass(frozen=True)
class Decision:
    """The switch: whether the challenger beat the average on the years it was never tuned on, and the figures behind it."""

    years: tuple[int, ...]  # the held-out years both have a result for
    average: float | None  # the average's mean 63-day excess over them
    challenger: float | None
    ahead: int  # the years the challenger's excess was higher
    positive: int  # the years it was above zero
    switch: bool


MIN_YEARS = 3  # held-out years a win must stand on


def decide(average: Measure, challenger: Measure, holdout_from: int) -> Decision:
    """The challenger replaces the average only on a win on whole years from `holdout_from` on, which nothing was chosen on: a higher mean 63-day excess,
    higher in most of those years, and above zero in at least half of them (the pass rule's second leg). Fewer than `MIN_YEARS` years prove nothing."""
    years = tuple(y for y in sorted(set(average.years) & set(challenger.years)) if y >= holdout_from)
    a = [average.years[y].excess63 for y in years]
    c = [challenger.years[y].excess63 for y in years]
    if len(years) < MIN_YEARS:
        return Decision(years, None, None, 0, 0, False)
    ahead, positive = sum(x > y for x, y in zip(c, a)), sum(x > 0 for x in c)
    mean_a, mean_c = float(np.mean(a)), float(np.mean(c))
    return Decision(years, mean_a, mean_c, ahead, positive, mean_c > mean_a and 2 * ahead > len(years) and 2 * positive >= len(years))
