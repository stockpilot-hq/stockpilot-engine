"""The chance model of v2's mechanical forecast, rebuilt on numpy: for every stock, the chance of beating the Nifty over the horizon
by more than a cost hurdle, and the price range it implies. Method (the rules, not the code, are v2's):

- six number-only inputs read only the rows up to the day: 6-1 and 12-1 month momentum (ranked across the stocks), nearness to
  the 52-week high, low volatility (ranked), trend (above its 200-day average, 50-day above 200-day) and the market regime
  (the Nifty above its own 200-day average);
- a training row is one stock on one start day, a month apart; its outcome is whether it beat the Nifty by the hurdle;
- the chance blends a smoothed bucket base rate with a regularised logistic regression in log-odds, then a Platt calibration,
  clipped to 15%-85%;
- the range is the empirical 10th-90th percentile of volatility-normalised returns of similar setups, widened or narrowed by
  adaptive-conformal steps so its observed coverage tracks 80%;
- it is tested walk-forward with a purge gap, and a file whose range misses its coverage or whose universe is thin is refused."""
import warnings
from dataclasses import dataclass, field

import numpy as np

CLIP = (0.15, 0.85)
FIRST_DAY = 252  # the 12-1 month momentum needs a year of closes
SKIP = 21  # the last month is skipped in the momentum
MIN_HISTORY = 240  # closes a stock needs in its last 252 days
N_BUCKETS = 5 * 2 * 2 * 2  # momentum fifth x regime x volatility half x liquidity half
FEATURES = 7
ACI_GAMMA = 0.05  # one step per start day (monthly), so larger than a daily-data step
FOLDS = 5


@dataclass(frozen=True)
class Settings:
    horizon: int = 63
    step: int = 21  # trading days between start days
    hurdle: float = 0.01  # beat the Nifty by this much over the horizon (round-trip cost and tax allowance)
    target: float = 0.8  # the range should hold this share of outcomes
    min_fit_rows: int = 300  # fewer training rows than this and the history is too thin to fit
    min_cal_rows: int = 50
    min_stocks: int = 1500  # fewer forecast stocks than this is a broken source, not a quiet day
    coverage: tuple[float, float] = (0.6, 0.95)  # the observed share of outcomes inside the range; outside it the file is not trusted


V2 = Settings()


@dataclass
class Panel:
    dates: list[str]  # (T,) trading days, oldest first
    symbols: list[str]  # (N,)
    close: np.ndarray  # (T, N) split-adjusted close, NaN where not trading
    value: np.ndarray  # (T, N) traded value, NaN where not trading
    bench: np.ndarray  # (T,) the Nifty 50, filled forward, NaN before its first day


@dataclass
class Rows:
    t: np.ndarray
    stock: np.ndarray
    X: np.ndarray
    bucket: np.ndarray
    vol: np.ndarray
    y: np.ndarray | None = None
    ret: np.ndarray | None = None

    def take(self, mask) -> "Rows":
        return Rows(*(None if a is None else a[mask] for a in (self.t, self.stock, self.X, self.bucket, self.vol, self.y, self.ret)))


def rank01(x: np.ndarray) -> np.ndarray:
    """Percentile rank 0..1 across the finite values; NaN stays NaN."""
    out = np.full(x.shape, np.nan)
    ok = np.isfinite(x)
    n = int(ok.sum())
    if n:
        out[ok] = np.argsort(np.argsort(x[ok], kind="stable"), kind="stable") / (n - 1) if n > 1 else 0.5
    return out


def inputs_at(panel: Panel, t: int) -> dict[str, np.ndarray] | None:
    """The unranked numbers behind the model's inputs for every stock on day `t`; NaN where a stock lacks the history."""
    if t < FIRST_DAY:
        return None
    c = panel.close
    window = c[t - 251 : t + 1]
    with np.errstate(invalid="ignore", divide="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # an all-NaN column is a stock with no history: it stays NaN
        recent = c[t - 62 : t + 1]
        daily = recent[1:] / recent[:-1] - 1
        vol = np.where(np.isfinite(daily).sum(axis=0) >= 55, np.nanstd(daily, axis=0, ddof=1), np.nan)
        dma200, dma50 = np.nanmean(c[t - 199 : t + 1], axis=0), np.nanmean(c[t - 49 : t + 1], axis=0)
        out = {"mom6": c[t - SKIP] / c[t - 126] - 1, "mom12": c[t - SKIP] / c[t - 252] - 1,
               "near": c[t] / np.nanmax(window, axis=0), "vol": vol, "dma50": dma50, "dma200": dma200, "over200": c[t] / dma200,
               "liq": np.nanmedian(panel.value[t - 62 : t + 1], axis=0)}
    ok = (np.isfinite(window).sum(axis=0) >= MIN_HISTORY) & np.isfinite(c[t])
    return {k: np.where(ok, v, np.nan) for k, v in out.items()}


def regime_at(panel: Panel, t: int) -> float:
    """1 when the Nifty sits above its own 200-day average, else 0; NaN before 200 days."""
    return float(panel.bench[t] > panel.bench[t - 199 : t + 1].mean()) if t >= 199 else float("nan")


def rows_at(panel: Panel, t: int, vol_ref: np.ndarray | None = None) -> Rows | None:
    """Model inputs for every stock with the full history on day `t` (no outcomes), or None when no stock has it. `vol_ref` ranks each
    stock's volatility against those numbers instead of against the stocks of this call (one stock moved, the others held: `chance_curve`)."""
    r = inputs_at(panel, t)
    if r is None or not np.isfinite(panel.bench[t - 199 : t + 1]).all():
        return None
    regime = regime_at(panel, t)
    if vol_ref is None:
        lowvol = 1 - rank01(r["vol"])
    else:
        ref = np.sort(vol_ref[np.isfinite(vol_ref)])
        lowvol = 1 - np.where(np.isfinite(r["vol"]), np.minimum(np.searchsorted(ref, r["vol"]) / max(len(ref) - 1, 1), 1.0), np.nan)
    mom, liq = rank01(r["mom6"]), rank01(r["liq"])
    trend = np.where(np.isfinite(r["over200"]), ((r["over200"] > 1).astype(float) + (r["dma50"] > r["dma200"]).astype(float)) / 2, np.nan)
    cols = [mom, rank01(r["mom12"]), np.clip(r["near"], 0, 1), lowvol, trend, np.full_like(mom, regime), regime * (mom - 0.5)]
    X = np.column_stack(cols)
    idx = np.flatnonzero(np.isfinite(X).all(axis=1) & np.isfinite(r["vol"]) & (r["vol"] > 0) & np.isfinite(liq))
    if not len(idx):
        return None
    q = np.minimum((mom[idx] * 5).astype(int), 4)
    bucket = ((q * 2 + int(regime)) * 2 + (lowvol[idx] >= 0.5)) * 2 + (liq[idx] >= 0.5)
    return Rows(np.full(len(idx), t), idx, X[idx], bucket.astype(int), r["vol"][idx])


def dataset(panel: Panel, s: Settings) -> Rows | None:
    """Every start day a `step` apart whose outcome is known: one row per stock with its inputs, return and whether it beat the Nifty."""
    parts = []
    for t in range(FIRST_DAY, len(panel.dates) - s.horizon, s.step):
        rows = rows_at(panel, t)
        if rows is None:
            continue
        ret = panel.close[t + s.horizon, rows.stock] / panel.close[t, rows.stock] - 1
        beat = ret - (panel.bench[t + s.horizon] / panel.bench[t] - 1) > s.hurdle
        keep = np.isfinite(ret)  # a stock gone by the end of the horizon has no outcome: survivorship, as v2 notes
        rows.y, rows.ret = beat.astype(float), ret
        parts.append(rows.take(keep))
    if not parts:
        return None
    return Rows(*[np.concatenate([getattr(p, f) for p in parts]) for f in ("t", "stock", "X", "bucket", "vol", "y", "ret")])


# -- the chance --------------------------------------------------------------------------------------------------------

def logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def sigmoid(z):
    return 1 / (1 + np.exp(-np.clip(z, -30, 30)))


def _newton(z, y, pen, prior, steps=60):
    """Penalised logistic loss by Newton steps with step halving, so a long first step cannot overshoot."""
    def loss(w):
        zw = z @ w
        return np.sum(np.logaddexp(0, zw) - y * zw) + 0.5 * (w - prior) @ pen @ (w - prior)

    w, cur = prior.copy(), loss(prior)
    for _ in range(steps):
        q = sigmoid(z @ w)
        step = np.linalg.solve((z * (q * (1 - q))[:, None]).T @ z + pen + 1e-9 * np.eye(len(w)), z.T @ (q - y) + pen @ (w - prior))
        scale = 1.0
        while scale > 1e-6 and loss(w - scale * step) > cur:
            scale /= 2
        w = w - scale * step
        new = loss(w)
        done = cur - new < 1e-10 * max(1.0, abs(cur))
        cur = new
        if done:
            break
    return w


@dataclass
class Fitted:
    horizon: int
    parent: float
    rates: np.ndarray  # smoothed base rate per bucket
    mean: np.ndarray
    scale: np.ndarray
    coef: np.ndarray
    bias: float
    platt: tuple[float, float]
    z_all: np.ndarray
    z_bucket: dict

    def chance(self, X, bucket) -> np.ndarray:
        """The final chance: the bucket rate and the logistic chance blended in log-odds, then calibrated, clipped to 15%-85%."""
        lg = sigmoid(((X - self.mean) / self.scale) @ self.coef + self.bias)
        blend = np.clip(sigmoid((logit(self.rates[bucket]) + logit(lg)) / 2), *CLIP)
        return np.clip(sigmoid(self.platt[0] * logit(blend) + self.platt[1]), *CLIP)

    def band(self, rows: Rows, alpha: float) -> np.ndarray:
        """(low, likely, high) returns of the rows: normalised quantiles scaled by each stock's own volatility."""
        out = np.empty((len(rows.t), 3))
        for b in np.unique(rows.bucket):
            z = self.z_bucket.get(int(b), self.z_all)
            out[rows.bucket == b] = np.quantile(z, [alpha / 2, 0.5, 1 - alpha / 2])
        return out * (rows.vol * np.sqrt(self.horizon))[:, None]


def fit(rows: Rows, s: Settings, cal_share: float = 0.25) -> Fitted | None:
    """Fit on early start days, calibrate (Platt) on the latest ones; both use only rows whose outcome is known."""
    days = np.unique(rows.t)
    cal_start = days[int(len(days) * (1 - cal_share))]
    fit_m, cal_m = rows.t + 2 * s.horizon <= cal_start, rows.t >= cal_start
    if fit_m.sum() < s.min_fit_rows or cal_m.sum() < s.min_cal_rows:
        return None
    overlap = max(s.horizon / s.step, 1.0)  # neighbouring start days share outcomes, so a sample counts for less
    y = rows.y[fit_m]
    parent = float(y.mean())
    n = np.bincount(rows.bucket[fit_m], minlength=N_BUCKETS)
    hits = np.bincount(rows.bucket[fit_m], weights=y, minlength=N_BUCKETS)
    rates = (hits / overlap + 30.0 * parent) / (n / overlap + 30.0)
    mean, scale = rows.X[fit_m].mean(axis=0), rows.X[fit_m].std(axis=0)
    scale = np.where(scale < 1e-12, 1.0, scale)
    z = np.hstack([(rows.X[fit_m] - mean) / scale, np.ones((len(y), 1))])
    pen = np.eye(FEATURES + 1) * 5.0
    pen[-1, -1] = 0  # the bias is not penalised
    w = _newton(z, y, pen, np.zeros(FEATURES + 1))
    lg = sigmoid(((rows.X[cal_m] - mean) / scale) @ w[:-1] + w[-1])
    blend = np.clip(sigmoid((logit(rates[rows.bucket[cal_m]]) + logit(lg)) / 2), *CLIP)
    pw = _newton(np.column_stack([logit(blend), np.ones(len(blend))]), rows.y[cal_m], np.diag([1e-3, 1e-3]), np.array([1.0, 0.0]))
    zr = rows.ret / (rows.vol * np.sqrt(s.horizon))
    z_bucket = {b: zr[rows.bucket == b] for b in range(N_BUCKETS) if (rows.bucket == b).sum() >= 100}
    return Fitted(s.horizon, parent, rates, mean, scale, w[:-1], float(w[-1]), (max(float(pw[0]), 0.05), float(pw[1])), zr, z_bucket)


def walk_forward(rows: Rows, s: Settings) -> dict:
    """Test the method as it would have run: each fold trains only on rows whose outcome was known a horizon (plus a purge gap of
    one more) before its first test day. Returns the cases tested, their hit rate, and the range's observed coverage and
    adaptive level."""
    days = np.unique(rows.t)
    alpha, pending, covered, hits = 1 - s.target, [], [], []
    for block in np.array_split(days[int(len(days) * 0.4) :], FOLDS):
        if not len(block):
            continue
        train = rows.take(rows.t + 2 * s.horizon <= block[0])
        fitted = fit(train, s) if len(train.t) else None
        if fitted is None:
            continue
        test = rows.take(np.isin(rows.t, block))
        hits.append(test.y)
        for d in block:
            for _, miss in [p for p in pending if p[0] <= d]:
                alpha = float(np.clip(alpha + ACI_GAMMA * ((1 - s.target) - miss), 0.02, 0.6))
            pending = [p for p in pending if p[0] > d]
            day = test.take(test.t == d)
            if not len(day.t):
                continue
            lo, _, hi = fitted.band(day, alpha).T
            inside = (day.ret >= lo) & (day.ret <= hi)
            covered.append(inside)
            pending.append((int(d) + s.horizon, 1 - float(inside.mean())))
    if not hits:
        return {"n_test": 0}
    y, cov = np.concatenate(hits), np.concatenate(covered)
    return {"n_test": int(len(y)), "hit_rate": float(y.mean()), "coverage": float(cov.mean()), "alpha": alpha}


MOVE_STEP = 1.015
MOVES = np.array(sorted([MOVE_STEP ** -k for k in range(1, 48)] + [MOVE_STEP ** k for k in range(1, 48)]))  # the newest price x 0.5 ... 2: the prices tried


def chance_curve(panel: Panel, fitted: Fitted, now: Rows, vol_ref: np.ndarray, moves: np.ndarray = MOVES) -> np.ndarray:
    """(len(now), len(moves)): each stock's chance had its newest close been `moves[k]` times what it is, the others held (so the
    cross-section ranks do not move). NaN where the model cannot score that price. The panel is put back as it was."""
    t = len(panel.dates) - 1
    held = panel.close[t].copy()
    out = np.full((len(now.stock), len(moves)), np.nan)
    where = {int(s): k for k, s in enumerate(now.stock)}
    try:
        for j, m in enumerate(moves):
            panel.close[t] = held * m
            rows = rows_at(panel, t, vol_ref)
            if rows is None:
                continue
            chance = fitted.chance(rows.X, rows.bucket)
            for s, c in zip(rows.stock, chance):
                if int(s) in where:
                    out[where[int(s)], j] = c
    finally:
        panel.close[t] = held
    return out


@dataclass
class Forecast:
    as_of: str
    cases: int  # walk-forward cases behind the base rate
    base_rate: float
    coverage: float
    stocks: dict[str, tuple[float, tuple[float, float, float]]]  # symbol -> (chance, price at the 10th, 50th and 90th percentile)
    moves: np.ndarray = field(default_factory=lambda: MOVES)  # the prices tried, as multiples of the newest close
    curve: dict[str, np.ndarray] = field(default_factory=dict)  # symbol -> its chance at each tried price (`chance_curve`)


def forecast(panel: Panel, s: Settings = V2) -> Forecast | None:
    """The newest day's chance and price range for every stock with the history, or None when the history is too thin to fit
    and test (a handful of stocks, or under about two years)."""
    train = dataset(panel, s)
    if train is None:
        return None
    report = walk_forward(train, s)
    fitted = fit(train, s)
    t = len(panel.dates) - 1
    now = rows_at(panel, t)
    if fitted is None or now is None or report["n_test"] == 0:
        return None
    price = panel.close[t, now.stock][:, None] * (1 + fitted.band(now, report["alpha"]))
    chance = fitted.chance(now.X, now.bucket)
    stocks = {panel.symbols[i]: (round(float(c), 3), tuple(round(float(v), 2) for v in p)) for i, c, p in zip(now.stock, chance, price)}
    curve = chance_curve(panel, fitted, now, inputs_at(panel, t)["vol"])
    curves = {panel.symbols[i]: c for i, c in zip(now.stock, curve)}
    return Forecast(panel.dates[t], report["n_test"], report["hit_rate"], report["coverage"], stocks, MOVES, curves)


def refusal(f: Forecast, s: Settings = V2) -> str | None:
    """Why a forecast is not trusted (a thin universe, or a range that missed its coverage in the test), or None."""
    if len(f.stocks) < s.min_stocks:
        return f"only {len(f.stocks)} stocks forecast (need {s.min_stocks}): the price files are incomplete"
    if not s.coverage[0] < f.coverage < s.coverage[1]:
        return f"price range held {f.coverage:.3f} of outcomes in the test, outside {s.coverage}: the forecast is not trusted"
    return None

