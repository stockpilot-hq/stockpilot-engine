"""The Forecast as a Replay configuration (GLOSSARY: Replay), walk-forward by calendar year.

    wf = WalkForward(levels, results=rows, dividends=divs, shareholdings=held)   # `levels`: the sector indices' closes by day (`families.sector_levels`); {} where there are none; `rows`: the `results` rows; `divs`: the dividend rows; `held`: the `shareholding` rows
    measure = replay(inputs, wf.config(), ...)      # the top 25 of each replayed day
    wf.reliability(first_year)                      # the out-of-sample reliability table

For a test year, `fit` sees only the days up to `train_end` (the purge and the embargo before the year):
- the Factor families that count are the registry's (`counting_of`): the Replay's pass rule decided them (`pass_rule`); each family's past-data result on those days
  (total returns, delisted names booked to their last price) is kept beside them as a published fact;
- the calibration is fitted on the percentile and outcome of every earlier year's replayed days, each scored by what was known at its own year's
  `train_end` and kept only when its outcome was known by this year's: so the chance told for a year was never fitted on it.
The days a family test and a year's pairs read are scored once and kept (`_scores`): a family's score does not depend on which families count.
"""
from __future__ import annotations

import numpy as np

from stockpilot.analysis import method
from . import family_test as backtest
from .families import FAMILIES, context_of
from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR
from stockpilot.replay import FILL_WAIT, MAIN, STEP, Config, Scorer, Tape, View, Window, excess_of, windows

from . import BINS, Calibration, ReliabilityBin, combine, counting_of, day_scores, fit_calibration, rank_pct
from .fit import Fit


class WalkForward:
    def __init__(self, levels: dict[str, dict[str, float]], floor: float = LIQUIDITY_FLOOR, results: list[dict] | None = None, dividends: list[dict] | None = None,
                 shareholdings: list[dict] | None = None):
        self.levels, self.floor, self.results, self.dividends, self.shareholdings = levels, floor, results, dividends, shareholdings
        self._tape: Tape | None = None
        self._scores_at: dict[int, dict[str, np.ndarray]] = {}  # day -> each family's score (float32)
        self._test_days: dict[int, list[tuple[float, float] | None]] = {}  # family-test day -> each family's (IC, best fifth minus worst fifth)
        self._counting: dict[int, tuple[str, ...]] = {}  # train_end -> the families that count
        self._results: dict[int, list] = {}  # train_end -> each family's past-data result
        self._pairs: dict[int, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}  # year -> the days, the percentiles and the hits of its replayed days
        self._calibration: dict[int, Calibration | None] = {}  # train_end -> its calibration
        self._told: dict[int, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}  # year -> percentile, the chance told before it, whether it hit
        self._counted: dict[int, tuple[str, ...]] = {}  # test year -> the families that counted in it

    def config(self) -> Config:
        return Config("forecast", self._fit)

    def counted(self) -> dict[int, tuple[str, ...]]:
        """The Factor families that counted in each test year the replay fitted."""
        return dict(self._counted)

    def reliability(self, first_year: int = 0) -> list[ReliabilityBin]:
        """The ten bins of the score's percentile over the years from `first_year`: the chance told for them before their year, and the share that hit."""
        told = [v for y, v in sorted(self._told.items()) if y >= first_year]
        if not told:
            return [ReliabilityBin(b + 1, 0, None, None) for b in range(BINS)]
        pct, chance, hit = (np.concatenate([v[i] for v in told]) for i in range(3))
        bin_of = np.minimum((pct * BINS).astype(int), BINS - 1)
        return [ReliabilityBin(b + 1, int((bin_of == b).sum()), float(chance[bin_of == b].mean()) if (bin_of == b).any() else None,
                               float(hit[bin_of == b].mean()) if (bin_of == b).any() else None) for b in range(BINS)]

    def live_fit(self, tape: Tape, first_year: int = 2010) -> Fit:
        """What the live Forecast runs on, fitted as of the tape's last day exactly as a test year is: the families that count, their results and the
        calibration of every earlier year's out-of-sample predictions. Run after `replay`, it also holds the reliability table told before each year."""
        tape = self._bind(tape)
        end = len(tape.dates) - 1
        last = windows(tape.dates, 0)[-1]
        calibration = self._calibration_at(tape, Window(last.year + 1, end, end + 1, end + 1))
        counting = self._counting_at(tape, end)
        return Fit(tape.dates[-1], counting, calibration, tuple(self._results[end]), tuple(self.reliability(first_year)))

    # -- the fit of a test year

    def _fit(self, view: View, train_end: int) -> Scorer:
        tape = self._bind(view.tape)
        window = next(w for w in windows(tape.dates, 0) if w.train_end == train_end)
        self._note_fit(tape, window)
        calibration = self._calibration_at(tape, window)
        if calibration:
            pct, hit = self._year_pairs(tape, window)[1:]
            self._told[window.year] = (pct, calibration.chance(pct), hit)
        return lambda day: self._combine(tape, day.t, train_end)

    def _note_fit(self, tape: Tape, w: Window) -> None:
        self._counted[w.year] = self._counting_at(tape, w.train_end)

    def _combine(self, tape: Tape, t: int, train_end: int) -> np.ndarray:
        """The score of every stock on day `t`, as `train_end` knew how to give it."""
        return combine(self._scores(tape, t), self._counting_at(tape, train_end), len(tape.isins))

    def _outcomes(self, tape: Tape, t: int, score: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
        """The stocks `score` speaks for on day `t` (their columns) and each one's 63-day excess return over the TRI from its fill; None when the window is
        incomplete, the day has too few stocks, or the TRI has no level yet."""
        if t + FILL_WAIT + MAIN > len(tape.dates) - 1 or not np.isfinite(tape.tri[t]):
            return None
        cols = np.flatnonzero(np.isfinite(score))
        if len(cols) < backtest.MIN_STOCKS:
            return None
        return cols, excess_of(tape, cols, tape.fill_day(cols, t), MAIN)

    def _bind(self, tape: Tape) -> Tape:
        if tape is not self._tape:  # a caller measuring another history starts clean
            self.__init__(self.levels, self.floor, self.results, self.dividends, self.shareholdings)
            self._tape = tape
            panel = method.Panel(tape.dates, tape.isins, tape.close, tape.value, tape.tri, tape.raw, tape.delivery)
            self._ctx = context_of(self.levels, panel, tape.sector, np.full(len(tape.dates), np.nan), self.results, dividends=self.dividends, shareholdings=self.shareholdings)
        return tape

    def _scores(self, tape: Tape, t: int) -> dict[str, np.ndarray]:
        if t not in self._scores_at:
            _, scores = day_scores(self._ctx, t, list(tape.sector))
            self._scores_at[t] = {n: s.astype(np.float32) for n, s in scores.items()}
        return self._scores_at[t]

    # -- which families count

    def _counting_at(self, tape: Tape, train_end: int) -> tuple[str, ...]:
        if train_end not in self._counting:
            days = [t for t in range(method.FIRST_DAY, train_end - backtest.HORIZON + 1, backtest.STEP)]
            tested = [self._test_day(tape, t) for t in days]
            results = []
            for i, f in enumerate(FAMILIES):
                got = [d[i] for d in tested if d[i] is not None]
                results.append(backtest.result_of(f, [g[0] for g in got], [g[1] for g in got]))
            self._counting[train_end] = counting_of()
            self._results[train_end] = results
        return self._counting[train_end]

    def _test_day(self, tape: Tape, t: int) -> list[tuple[float, float] | None]:
        """Each family's information coefficient and best-fifth-minus-worst on day `t` against the stocks' next 63 days, as `backtest.past_test` takes them."""
        if t not in self._test_days:
            with np.errstate(invalid="ignore", divide="ignore"):
                fwd = tape.tr[t + backtest.HORIZON] / tape.tr[t] - 1
            out = []
            for f in FAMILIES:
                score = self._scores(tape, t)[f.name].astype(float)
                ok = np.isfinite(score) & np.isfinite(fwd)
                if ok.sum() < backtest.MIN_STOCKS or np.ptp(score[ok]) == 0:
                    out.append(None)
                    continue
                out.append((float(np.corrcoef(method.rank01(score[ok]), method.rank01(fwd[ok]))[0, 1]), backtest.fifths(score[ok], fwd[ok])))
            self._test_days[t] = out
        return self._test_days[t]

    # -- the chance

    def _year_pairs(self, tape: Tape, w: Window) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """The replayed days of year `w` scored as its `train_end` knew how: the day of each (stock, day) pair, its score's percentile and whether it beat the TRI."""
        if w.year not in self._pairs:
            day, pct, hit = [], [], []
            for t in range(w.test_start, w.test_end + 1, STEP):
                score = self._combine(tape, t, w.train_end).astype(float)
                if (got := self._outcomes(tape, t, score)) is None:
                    continue
                cols, ex = got
                ok = np.isfinite(ex)
                day.append(np.full(int(ok.sum()), t))
                pct.append(rank_pct(score[cols])[ok])
                hit.append(ex[ok] > 0)
            cat = lambda parts, dtype: np.concatenate(parts).astype(dtype) if parts else np.zeros(0, dtype)  # noqa: E731
            self._pairs[w.year] = (cat(day, int), cat(pct, float), cat(hit, bool))
        return self._pairs[w.year]

    def _calibration_at(self, tape: Tape, w: Window) -> Calibration | None:
        if w.train_end not in self._calibration:
            known = [self._year_pairs(tape, e) for e in windows(tape.dates, 0) if e.year < w.year]
            keep = [(p[1][p[0] + FILL_WAIT + MAIN <= w.train_end], p[2][p[0] + FILL_WAIT + MAIN <= w.train_end]) for p in known]  # outcomes known by train_end
            pct = np.concatenate([k[0] for k in keep]) if keep else np.zeros(0)
            hit = np.concatenate([k[1] for k in keep]) if keep else np.zeros(0)
            self._calibration[w.train_end] = fit_calibration(pct, hit)
        return self._calibration[w.train_end]
