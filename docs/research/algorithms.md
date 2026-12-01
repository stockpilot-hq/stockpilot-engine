# Algorithms: libraries and published methods for many scores, one mechanical rank

Status: research note, 1 Dec 2026. Free sources only. No personal data. Builds on `docs/research/signals.md` (branch `research/signals`); read that first. Where this note disagrees with it, section 9 says so.

## How to read this note

Same tags as signals.md.

- **[V]** Opened or queried in this pass (repo file, PyPI JSON, GitHub API, paper abstract). URL or file named.
- **[R]** Recalled from the primary paper or docs; citation exact, text not re-opened this pass.
- **[I]** Inference or engineering judgement.

Library facts (licence, version, last release, wheel kinds, dependencies) come from the PyPI JSON API and the GitHub API on 1 Dec 2026. Versions will move; re-check at pin time.

## 0. Findings that shape the design

1. **Most "methods" are the same few bets.** Feng, Giglio, Xiu (NBER w25481): most newly published factors are redundant given existing ones; a few, such as profitability, add information [V: nber.org/papers/w25481]. Gu, Kelly, Xiu (NBER w25398): best out-of-sample methods are trees and neural nets, because they allow nonlinear predictor interactions [V: nber.org/papers/w25398]; the leading raw inputs there were momentum, liquidity and volatility families [R]. Kakushadze's 101 alphas have an average pairwise correlation of only 15.9% and holding periods of 0.6 to 6.4 days [V: arxiv.org/abs/1601.00991]; that is a short-horizon, high-turnover set built for a trading desk, not a monthly retail rank. Planning rule [I]: forty scores collapse to about six to eight independent families. Count the families, not the scores.
2. **More methods means a higher bar, not a better rank.** Harvey, Liu, Zhu: after hundreds of tried factors, a new factor needs t > 3.0, not 2.0 [V: nber.org/papers/w20592]. signals.md already carries Hou-Xue-Zhang's 2.78 hurdle. Every method added to the catalogue is a trial that must be logged and charged for (section 6).
3. **Edge decays after publication** (McLean and Pontiff, signals.md section 0). Published Qlib numbers are on China A-shares (CSI300), a retail-dominated market with a different structure from India. They show the ceiling of the tooling, not an Indian expectation.
4. **ML adds interactions, at a price.** The Qlib benchmark table (CSI300, Alpha158, 20 seeds) shows rank IC of about 0.045 to 0.054 for the best models, daily label, and the plain linear model at 0.047 [V: github.com/microsoft/qlib/blob/main/examples/benchmarks/README.md]. LightGBM 0.047 versus linear 0.047 rank IC is not a gap worth a model-management burden at stockpilot's scale [I].

## 1. Recommended stack (smallest set)

Everything below installs from binary wheels on Linux x86_64 and aarch64, so a GitHub Actions job installs it with `pip` in well under a minute and needs no compiler [V: PyPI wheel listings].

| Role | Library | Licence | Latest / last release | Weight | Why |
|---|---|---|---|---|---|
| Arrays, frames, tests | numpy, pandas, scipy | BSD | current | scipy wheel about 34 MB | Rank IC (`scipy.stats.spearmanr`), cross-sectional z-scores, hierarchical clustering (`scipy.cluster.hierarchy`) are already here. |
| Regression, Carhart alpha, quantile regression, ARIMA baseline | **statsmodels** 0.15.0 | BSD-3 | 30 Aug 2026 | wheel about 12 MB, numpy/scipy/pandas/patsy/formulaic | OLS with Newey-West errors for four-factor fund alpha; `QuantReg`; ARIMA only as a baseline to beat. |
| Volatility forecast for ranges | **arch** 9.0.0 | NCSA (permissive, BSD-like) | 11 Nov 2026 | 1.4 MB wheel; needs statsmodels | GARCH, GJR, EGARCH, with forecasts; maintained (push 21 Nov 2026) [V]. |
| ML ranker, quantile model | **LightGBM** 4.7.0 | MIT | 18 Jul 2026 | 3.3 MB wheel; needs numpy, scipy, narwhals | The model Qlib's benchmark uses; supports `objective="quantile"`. Alternative: scikit-learn `HistGradientBoostingRegressor` to avoid one dependency [I]. |
| Shared ML plumbing | scikit-learn 1.9.1 | BSD | current | about 9 MB wheel | Isotonic calibration, PCA for effective-bets, clustering. Already a transitive dependency of most things here. |

Everything else is **own code**, because the logic is short and the libraries add weight or licence risk [I]:

- Rank-IC, decile spreads, coverage checks: about 40 lines (alphalens-reloaded does the same but pulls matplotlib, seaborn, IPython, and empyrical-reloaded [V: PyPI requires_dist]).
- Purged and embargoed walk-forward splits: about 40 lines (section 6). skfolio ships `CombinatorialPurgedCV` with `purged_size` and `embargo_size`, and `WalkForward` [V: skfolio `model_selection/_combinatorial.py`], but skfolio pulls cvxpy-base, clarabel and plotly [V]; take it only if portfolio optimisation is ever wanted.
- Deflated Sharpe ratio and probability of backtest overfitting: closed-form, about 30 lines of scipy (section 6).
- The indicator formulas (SMA, EMA, ATR, RSI, 52-week range, return windows): a few lines each in pandas; a chart layer needs no indicator library.
- Alpha158-style rolling features and a chosen subset of the 101 alphas: reimplement as vectorised pandas (section 3, F9).

Optional, not in the minimum:

- **TA-Lib** 0.8.3.post1, BSD-2: since 0.6.5 binary wheels include the C library, so no compile step [V: TA-Lib/ta-lib-python README]. Only worth it if candlestick patterns are wanted for display; signals.md rejects those. Skip.
- **MAPIE** 1.6.0, BSD-3, pure Python, needs numpy/scikit-learn/scipy [V]: conformal wrappers. A hand-written split-conformal step on rolling residuals does the same job and its coverage can be monitored the way signals.md section 4 prescribes. Take MAPIE only if the EnbPI time-series interval is wanted [I]. **crepes** 0.9.1 (BSD-3, pure, three dependencies) is the lighter alternative [V].
- **skfolio** 1.15.7 (BSD-3): see above.

## 2. Library verdicts (all candidates examined)

Maintenance = last release and last push seen on 1 Dec 2026.

### Factor, alpha, tear-sheet libraries

| Library | Licence | Maintenance | Install weight | Fit for a batch job | Verdict |
|---|---|---|---|---|---|
| **Microsoft Qlib** (`pyqlib` 0.9.7) | MIT | Release 15 Aug 2025; repo push 4 Nov 2026; 50k stars [V] | 1.4 MB wheel, but requires mlflow, redis, pymongo, loguru, fire, dill, ruamel.yaml, lightgbm (43 dependencies) [V: PyPI] | Own binary data format; own config system; built to be the whole pipeline, not a part of one. | **Do not depend on it. Borrow the ideas.** Alpha158 and Alpha360 are public definitions (below); the model zoo is PyTorch research code. |
| alphalens-reloaded 0.5.1 | Apache-2.0 | Fork maintained: release 26 Oct 2026 [V]; original `quantopian/alphalens` last pushed Feb 2024 [V] | Pure Python; needs matplotlib, seaborn, IPython, statsmodels, empyrical-reloaded | Built for notebooks and plots. | Use only in a dev notebook to cross-check our IC code. Not in the job. |
| empyrical-reloaded 0.7.3, pyfolio-reloaded 0.10.2 | Apache-2.0 | Maintained forks (Nov 2026) [V] | Pure Python, 30 to 39 dependencies | Tear-sheets for notebooks. | Reject for the job. Sharpe, Sortino, capture ratios are one-liners. |
| quantstats 0.0.86 | Apache-2.0 | Release 27 Sep 2026 [V] | Pure; requires yfinance, seaborn, matplotlib | HTML report generator; the yfinance dependency is a network client we do not want in a batch. | Reject. |
| WorldQuant 101 alphas (Kakushadze, "101 Formulaic Alphas", Wilmott 2016, arXiv 1601.00991 [V]) | The formulas are in the paper. Third-party code is thin: `yli188/WorldQuant_alpha101_code` has no licence and was last pushed in 2019; `lvlh2/alpha101` MIT, 3 stars [V: GitHub API] | n/a | n/a | Many alphas need `vwap`, industry neutralisation and daily cross-sectional ranks; they were built on US data and 0.6 to 6.4 day holds. | **Reimplement a chosen subset** (price/volume ones only, about 15 to 25) in pandas. Do not install third-party packages. |

**What Qlib's feature sets are** [V: `qlib/contrib/data/handler.py`, `loader.py`]:

- *Alpha158*: a tabular set of 158 hand-built features: 9 K-bar shape features (candle body, shadows), 4 price ratios (open, high, low, vwap over close), and about 145 rolling features over windows 5, 10, 20, 30, 60 days: ROC, MA, STD, BETA (slope), RSQR (trend fit R²), RESI, MAX, MIN, QTLU/QTLD, RANK, RSV, IMAX/IMIN/IMXD (time since high/low), CORR/CORD (price-volume correlation), CNTP/CNTN/CNTD, SUMP/SUMN/SUMD, VMA, VSTD, WVMA, VSUMP/VSUMN/VSUMD. The default label is `Ref($close,-2)/Ref($close,-1)-1`, the next-day return, so the benchmarks measure a one-day horizon.
- *Alpha360*: 60 days of normalised OHLCV laid out as 360 raw columns, meant for sequence models.
- *Data format*: Qlib stores per-instrument binary files (`.bin`) under `~/.qlib/qlib_data/<region>`, converted from CSV by `scripts/dump_bin.py`. Its data scripts accept regions `cn`, `us`, `in` for Yahoo data, with a README warning that Yahoo data "might not be perfect" [V: `scripts/data_collector/yahoo/README.md`]. Collectors for `fund` and `pit` (point-in-time) exist in the repo [V: directory listing]; their coverage for India is not checked here. stockpilot keeps its own adjusted-price store (signals.md section 6), so the Qlib format brings no benefit.
- *Models* in `qlib/contrib/model`: LightGBM, XGBoost, CatBoost, linear, MLP, and about 25 PyTorch models (LSTM, GRU, GATs, TCN, Transformer, TabNet, DoubleEnsemble and others) [V].

### Indicator libraries (chart layers)

| Library | Licence | Maintenance | Weight | Verdict |
|---|---|---|---|---|
| TA-Lib 0.8.3.post1 | BSD-2 | Release 21 Nov 2026; push 28 Nov 2026 [V] | Binary wheels include the C library [V] | Best-maintained, fastest, 150+ indicators. Only worth it if indicator breadth is wanted. |
| pandas-ta 0.4.71b0 | Not stated on PyPI | Beta from 14 Sep 2025; requires Python 3.12+ and pins `numba==0.61.2` [V: PyPI requires_dist]; the repository link in PyPI metadata returned Not Found from the GitHub API [V] | Pure, but the numba pin conflicts with current numba (0.68.1) | Reject: unclear upstream, hard pin. |
| pandas-ta-classic 0.9.0 | MIT | Release 28 Oct 2026; push 27 Nov 2026 [V] | Pure, numpy and pandas only | Acceptable fallback if a library is wanted. |
| ta 0.11.0 | MIT | Last release 2 Nov 2023; repo push 18 Mar 2026 [V]; sdist only | Pure, zero dependencies | Stale; fine but unnecessary. |
| tulipy 0.4.0 | LGPL-3.0 | Last release 2019; last push 2021 [V] | Native, sdist plus wheels | Reject: abandoned and LGPL. |

Recommendation: **write the six chart layers by hand** (adjusted price, 50 and 200 day mean, 52-week range, volume, rank history, result markers). They are one-liners and avoid a dependency [I].

**Which indicators have any evidence, and which are display only** (extends signals.md section 2):

| Indicator | Status |
|---|---|
| Return windows 12-1, 6-1 (momentum) | Evidence (signals.md). Scored. |
| 52-week-high proximity | Evidence: George and Hwang 2004 [R]. Scored inside momentum. |
| Price above 200-day mean | Nearly the same information as 12-1 momentum; trend gate and display. Not a separate score. |
| Realised volatility, beta, downside beta | Risk measures with evidence for the low-risk anomaly (signals.md). Scored in the risk family. |
| ATR, Bollinger width | Volatility restated; display. |
| Amihud illiquidity (mean of absolute return over traded value) | A cost and liquidity proxy (Amihud 2002) [R]. Gate and cost input, not a ranker (illiquidity premium sits in untradable small caps). |
| RSI, MACD, stochastic, candlesticks, ADX, Ichimoku | No reliable after-cost evidence for individual stocks [R]. Display only, or drop. Neely, Rapach, Tu, Zhou (2010 working paper, later Management Science 2014) find technical indicators carry out-of-sample information about the **market** equity premium [V: title and year via Crossref; finding R]; that is a market-timing result, not a stock-ranking one. Do not use it to justify stock-level RSI scores. |

### Forecast and risk models

| Method | Library | Licence / maintenance | Evidence for ranking or ranges | Verdict |
|---|---|---|---|---|
| ARIMA | statsmodels | BSD | Daily and monthly returns are near-unforecastable by their own past; ARIMA on prices fits a random walk [I]. | Baseline only. Not a score. |
| GARCH(1,1) and variants | arch 9.0.0 | NCSA; maintained | Volatility is the one predictable moment. Hansen and Lunde, "Does Anything Beat a GARCH(1,1)?" (2001) found nothing consistently did for exchange rates, but leverage-aware models beat it for IBM returns [R; title V via Crossref]. | **Use** for return ranges and a risk score: forecast daily variance, scale the empirical quantiles of standardised residuals to the horizon (filtered historical simulation), check coverage. Challenge it with EWMA and a plain 60-day realised volatility; keep whichever has the best coverage and sharpness out of sample [I]. |
| Prophet 1.5.0 | prophet | MIT; repo is now `meta/prophet`, pushed 24 Nov 2026 [V] | Built for business series with seasonality, holidays and changepoints (Taylor and Letham, "Forecasting at Scale", 2017) [V: title/year]. This pass found **no primary study showing it beats a random walk on stock prices** (a web search for one returned none) [V: absence, not refutation]. Needs cmdstanpy; wheel about 12 MB. | **Reject.** No evidence, heavy, and invites a point forecast, which signals.md forbids. |
| Quantile regression | statsmodels `QuantReg`, LightGBM `objective="quantile"` | BSD / MIT | Direct models of the 10th and 90th percentile of forward return from features. Quantiles can cross; sort them [I]. | Phase 2 challenger to the GARCH range. Calibration must be checked. |
| Conformal prediction | MAPIE 1.6.0 (BSD-3), crepes 0.9.1 (BSD-3) | Maintained (Oct 2026, Jun 2026) [V] | Distribution-free coverage under exchangeability; returns are not exchangeable, so coverage can drift. MAPIE's time-series route is EnbPI (Xu and Xie, 2021) [R]. | Use the idea, not necessarily the library: split-conformal scaling on rolling out-of-sample residuals, plus the rolling coverage monitor. |
| LightGBM cross-sectional ranking | lightgbm | MIT | Gu-Kelly-Xiu: trees and nets win out of sample, via interactions [V]. Qlib: LightGBM and linear tie on rank IC in China [V]. | One family member (F8), admitted only after it beats the simple families out of sample, after costs. |
| Hidden Markov regime detection | hmmlearn 0.3.3 | BSD-3; last release 31 Oct 2024; README says "limited-maintenance mode" [V] | No primary study found in this pass showing HMM regimes improve stock selection out of sample. Regimes are fitted in hindsight and flip unstably [I]. | Reject as a score. Use a plain rule for a market-state label (index versus 200-day mean, volatility percentile) as display. |
| Kalman filter | filterpy 2.0.0 (MIT), pykalman 0.11.2 | Maintained | Useful for time-varying beta and pair spreads [I]; no evidence for single-stock return ranking found. | Display-only trend smoother or a beta estimator inside F5. Not a score. |

### Portfolio and fund tools

| Library | Licence | Maintenance | Weight | Verdict |
|---|---|---|---|---|
| PyPortfolioOpt 1.6.0 | MIT | Release 26 Feb 2026; push 7 Jul 2026 [V] | Pure; needs cvxpy | The product is a research companion for the father's own calls, not a portfolio constructor; signals.md forbids order slips. Reject for v1. |
| riskfolio-lib 7.4.1 | BSD-3 | Release 4 Nov 2026 [V] | 15 dependencies including cvxpy, astropy, pybind11, matplotlib | Reject: heavy, not needed. |
| skfolio 1.15.7 | BSD-3 | Release 29 Nov 2026 [V] | Pure; cvxpy-base, clarabel, plotly | Only for its validation splitters if wanted; see section 1. |
| Fund alpha (Carhart with IIMA factors) | statsmodels OLS | BSD | Regress monthly fund excess return on market, SMB, HML, WML from the IIMA library (signals.md section 3, 6). Use Newey-West (HAC) errors; report the interval; shrink the t-statistic toward zero for ranking. Carhart (1997) found persistence mostly momentum plus costs [V: citation via Crossref; finding R]. | **Use.** About 30 lines. |

### Backtest and validation frameworks

| Library | Licence | Verdict |
|---|---|---|
| vectorbt 1.2.2 | Apache-2.0 **with Commons Clause**, which bars selling a service whose value comes substantially from the software [V: repo LICENSE.md]; "pro" is the paid tier | The open version is source-available with a commercial restriction; the pro tier is paid and fails the free-only rule. It also now requires pandas 3 and numba (43 dependencies) [V]. Reject. |
| backtesting.py 0.6.6 | AGPL-3.0 [V] | Copyleft, single-asset event loop. Reject. |
| zipline-reloaded 3.2.1 | Apache-2.0 | Maintained (push 30 Nov 2026) but 56 dependencies, its own data bundles and calendars [V]. Reject: a monthly rank backtest is a pandas groupby. |
| bt 1.4.1 | MIT | Algo-tree portfolio backtester, maintained [V]. Not needed. |
| mlfinlab (Hudson and Thames) | Proprietary ("Copyright Protection Notice and Licensing Agreement", 2021); GitHub licence "Other"; repo last pushed Oct 2023 [V] | Reject. The López de Prado techniques are public in his book, so write them ourselves. |
| Own backtest (monthly rebalance, top-N, cost model) | n/a | **Use.** About 80 lines of pandas with the cost model from signals.md section 4. |

## 3. Method catalogue

One row per method. "Layer?" says whether it can be drawn on a chart. "E" = evidence grade: **A** published, replicated, with Indian data; **B** published, replicated outside India; **C** plausible mechanism, little or no evidence; **D** display only. Every method also logs its own out-of-sample IC; evidence grades are priors, the scoreboard is the verdict.

Inputs always come from the daily adjusted-price store, the point-in-time fundamentals, or the monthly fund files (signals.md section 6). Output is always a cross-sectional score (one number per stock per day), later converted to a within-universe rank percentile.

| ID | Method | Inputs | Output | Horizon | E | Layer? |
|---|---|---|---|---|---|---|
| **F1 Momentum and trend** | | | | | | |
| M1 | 12-1 return | adj. close | score | 3 to 12 m | A | yes |
| M2 | 6-1 return | adj. close | score | 3 to 6 m | B | yes |
| M3 | 52-week-high proximity | adj. close | score | 3 to 12 m | B | yes |
| M4 | Residual (market- and size-adjusted) momentum, after Blitz, Huij, Martens (2011) [R] | adj. close, index | score | 3 to 12 m | B | no |
| M5 | Industry momentum (Moskowitz and Grinblatt 1999) [V: title/year/journal] | adj. close, industry map | score | 1 to 12 m | B | yes (sector line) |
| M6 | Trend quality: slope and R² of log price over 60 and 120 days (Alpha158 BETA, RSQR) | adj. close | score | 1 to 3 m | C | yes |
| **F2 Reversal (short horizon)** | | | | | | |
| R1 | 1-month return, sign flipped | adj. close | score | 1 to 4 w | C (signals.md: dies after costs in liquid names) | optional |
| R2 | Selected price-volume alphas from Kakushadze 2016 (e.g. correlation of volume rank and close rank) | OHLCV | score | 1 to 10 d | C (built for US, 0.6 to 6.4 d holds [V]) | no |
| **F3 Value** | | | | | | |
| V1 | Earnings yield | PIT fundamentals, price | score | 1 to 3 y | B (A for HML in India, signals.md) | yes (vs own history) |
| V2 | Book to market (not for asset-light) | same | score | 1 to 3 y | B | yes |
| V3 | Cash-flow or sales yield | same | score | 1 to 3 y | B | yes |
| **F4 Quality and investment** | | | | | | |
| Q1 | Gross profitability over assets (Novy-Marx 2013) | PIT fundamentals | score | 6 to 24 m | B; Feng-Giglio-Xiu keep profitability as a non-redundant factor [V] | yes |
| Q2 | ROE or ROIC level and trend | same | score | 6 to 24 m | C | yes |
| Q3 | Piotroski F-score, 0 to 9 | same, two years | score | 1 y | B (Indian papers weak-source, signals.md) | yes |
| Q4 | Asset growth, sign flipped | same | score | 1 to 2 y | B | optional |
| **F5 Risk and low volatility** | | | | | | |
| K1 | 12-month realised volatility, inverted | adj. close | score | 1 to 3 y | B (NSE paper, signals.md) | yes |
| K2 | Beta to index, inverted | adj. close, index | score | 1 to 3 y | B | yes |
| K3 | Idiosyncratic volatility, inverted (Ang et al. 2006) [R] | adj. close, index | score | 1 to 12 m | B | no |
| K4 | MAX effect: highest daily return in the last month, inverted (Bali, Cakici, Whitelaw 2011) [R] | adj. close | score | 1 m | B | no |
| K5 | GARCH-forecast volatility | adj. close, arch | volatility and range | 1 to 3 m | B | yes (range band) |
| **F6 Liquidity and flow (mostly gates and context)** | | | | | | |
| L1 | Amihud illiquidity | adj. close, traded value | gate and cost | n/a | B | no |
| L2 | Delivery percentage change; volume spike | bhavcopy with delivery | score (context) | days | C (no Indian study found, signals.md) | yes |
| **F7 Events and ownership** | | | | | | |
| E1 | Announcement-day return and post-result drift | result dates, adj. close | score | 1 to 3 m | B | yes (result marker) |
| E2 | Standardised unexpected earnings | PIT results | score | 1 to 3 m | B (not verified for India) | yes |
| E3 | Promoter holding change | shareholding filings | score | 3 to 12 m | C | yes |
| E4 | Insider net buying | PIT disclosures | score | 1 to 6 m | B (US) / C (India) | yes |
| **F8 Learned composite** | | | | | | |
| G1 | LightGBM on an Alpha158-lite feature set (about 40 to 60 non-redundant columns from F1 to F6), label = forward-horizon rank percentile | features above | score | 1 or 3 m | C until shown out of sample | no |
| G2 | Linear (ridge) on the same features | same | score | same | C | no |
| **F9 Network spillover** (for event updates, section 7) | | | | | | |
| N1 | Peer-cluster return: recent return of the stock's top-correlated peers, residualised on the market | adj. close | score | days to weeks | C | no |
| N2 | Fund co-holding peer return (Anton and Polk 2014 "Connected Stocks" [V: title/journal]) | monthly fund holdings, adj. close | score | 1 to 3 m | B (US) | no |
| **Flags (never ranked, cap the rank)** | | | | | | |
| X1 | Altman Z, Beneish M, promoter pledge, surveillance stage, thin liquidity | per signals.md | flag | risk | n/a | flag |

Fund catalogue is signals.md section 3, unchanged. Inputs: NAV, TER, benchmark total-return index, IIMA factors. Methods F-A to F-G: rolling excess return, four-factor alpha with HAC interval, downside capture, information ratio, TER and direct/regular gap, AUM flag, style drift. Ranked within SEBI category only. The combination design below is for stocks; funds use equal-weight z-scores of the same six items and no ML.

Count: 28 stock methods in 9 families. Expect 6 to 8 independent bets after correlation (section 5).

## 4. Chartable versus not

Draw only what a person can verify by eye: M1 to M3, M5, M6, V1 to V3 (own history), Q1 to Q3, K1 to K2, K5 (range band), L2 (delivery sub-panel), E1 (markers), E3, E4. Everything in F8 and F9, M4, K3, K4, R2 is shown as a one-line reason in words ("ranks high on 6 and 12 month strength and on profitability"), never as a line on a chart.

## 5. Combination design

Goal: one rank per stock per horizon, mechanical, honest about correlation, auditable.

1. **Score hygiene per method.** Winsorise cross-sectionally at the 1st and 99th percentile, rank-transform to a normal score (inverse normal of the percentile) so that outliers cannot dominate and every method has the same scale, neutralise by sector where definitions are sector-biased (signals.md section 4.1). Gate first: liquidity, surveillance stage, listing age. Missing is missing: if a method cannot score a stock (no point-in-time fundamentals), the family score uses the remaining methods; the rank records which were present.
2. **Within a family: simple average** of the member scores. Family members are near-duplicates (M1, M2, M3), and fitted weights among them mostly fit noise [I].
3. **Family-level weights.** Start with **equal weights across families with evidence grade A or B**. Candidates graded C enter at zero weight in a shadow rank, scored on the scoreboard but not shown in the headline rank.
4. **Move to out-of-sample information-coefficient weights only after 12 months of scoreboard.** Then family weight = max(0, shrunk trailing out-of-sample rank IC at the family's own horizon), shrunk toward the equal weight by a fixed factor (for example half and half), capped at 2.5 times the mean weight, floor of zero. Re-estimate monthly from live graded scores, not from a backtest. This matches signals.md section 7 ("no fitted weights until a year of graded calls") and the DeMiguel-Garlappi-Uppal result that naive weights are hard to beat out of sample [R: cited in signals.md].
5. **Correlation guard.** Each month compute the correlation matrix of family scores and its eigenvalues; report the **effective number of independent bets** (the participation ratio, (sum of eigenvalues) squared over the sum of squared eigenvalues) [I]. If two families correlate above 0.7 on a rolling basis, merge them and give the pair a single weight. This stops a momentum-heavy catalogue from silently becoming a pure momentum bet.
6. **Per-horizon ranks.** Compute one blended score per horizon bucket (short: up to 4 weeks, medium: 3 months, long: 12 months), each with families weighted by their own-horizon IC. The headline rank for the top-20 review is the medium bucket; the others appear as the "for now / for later" sub-labels [I].
7. **Admission rule for a new method** (the multiple-testing brake): log the trial in a registry; compute its out-of-sample rank IC on purged walk-forward folds; compute the **deflated Sharpe ratio** of its top-minus-universe return series, using the number of logged trials; admit only if deflated Sharpe probability is above 0.95 **and** the IC t-statistic exceeds 3.0 [V: Harvey-Liu-Zhu threshold; DSR is Bailey and López de Prado, SSRN 2460551, title V via Crossref]; keep it alive only while its rolling IC keeps its sign (signals.md section 4).
8. **Machine-learned family (G1, G2).** Train monthly on an expanding window, label = forward-horizon rank percentile, **purge** training rows whose label window overlaps the test start and **embargo** an extra gap (at least the label horizon) after it [R: López de Prado, *Advances in Financial Machine Learning*, 2018, chapter 7]. Admission as in step 7, plus it must beat the equal-weight family blend on after-cost rank IC. If it does not, it stays in the shadow rank. A model that only ties linear (as in Qlib's own table [V]) is not worth keeping.
9. **Output for the LLM.** The model sees only: final rank, the family z-scores (about 8 numbers), flags, the top two contributing methods in words, and recent filings and news. Not 28 numbers. It may downgrade with a reason, per signals.md section 5.
10. **Everything stored.** Per date, stock, method and version: raw value, score, family, weight used. The scoreboard (signals.md section 4) grades the family blends and each method separately, which is also what feeds step 4.

Evidence that this is the right shape: Feng-Giglio-Xiu (redundancy) and Harvey-Liu-Zhu (hurdle) [V]; Qlib's own result that a hand-built feature set plus a linear model matches a boosted tree [V]; and signals.md's equal-weight default. What is **not** evidenced: that IC-weighting beats equal weighting for a retail-scale Indian universe. Treat step 4 as a hypothesis the scoreboard must confirm; keep equal weights as the live control and report both [I].

## 6. Validation toolkit (what to build, what to cite)

| Item | Source | Build |
|---|---|---|
| Walk-forward with purge and embargo | López de Prado 2018 [R]; skfolio `CombinatorialPurgedCV(purged_size, embargo_size)` as a reference implementation [V] | About 40 lines: for test block [t0, t1], drop training rows with label windows reaching into it, and rows within `embargo` days after t1. |
| Deflated Sharpe ratio | Bailey and López de Prado, "The Deflated Sharpe Ratio: Correcting for Selection Bias, Backtest Overfitting and Non-Normality" [V: SSRN 2460551 via Crossref; page itself returned 403 this pass] | Closed form: needs the Sharpe estimate, skewness, kurtosis, sample length, number of trials and the variance of trial Sharpes. Needs the trial registry from step 7. |
| Probability of backtest overfitting (CSCV) | Bailey, Borwein, López de Prado, Zhu, "The Probability of Backtest Overfitting" [V: title/year via Crossref] | Optional: run it once on the whole catalogue as a health check. |
| Multiple-testing control | Harvey, Liu, Zhu t > 3.0 [V]; Hou-Xue-Zhang 2.78 [V, signals.md]; Benjamini-Hochberg false-discovery control [R] | Report both the raw and adjusted statistic for every admitted method. |
| Costs and coverage | signals.md section 4 | Unchanged. |

Rule: a backtest run once on a frozen method list is evidence about those methods; the same data used to pick among 28 methods is not. The scoreboard (live, forward) is the only unbiased judge, so the backtest's job is to **reject**, not to **approve** [I].

## 7. Event-driven updates: from a news item to affected stocks

Question: a company announcement arrives; which other stocks does it plausibly move, and in which direction? The published ways to define "linked" are below. Only the first two are fully reproducible from free data stockpilot already holds [I].

| Link | Source | Data | Verdict |
|---|---|---|---|
| Same industry (sector map) | Hou, "Industry Information Diffusion and the Lead-Lag Effect" (2003) [V: title via Crossref]: big stocks' news leads small stocks in the same industry; Moskowitz-Grinblatt industry momentum [V title] | NSE sector and industry index constituents (free) | **Use.** Baseline set. |
| Return-correlation cluster | Standard hierarchical clustering on rolling 250-day residual returns (after removing the market and sector); `scipy.cluster.hierarchy`, no new library [I] | Adjusted prices | **Use.** Catches links the industry label misses (conglomerates, group companies). Recompute weekly; log cluster id so it is reproducible. |
| Fund co-holding | Anton and Polk, "Connected Stocks", *Journal of Finance* 2014 [V: title/journal/year]: stocks held by the same funds co-move and lead-lag; finding [R] | AMFI monthly portfolio files (free, signals.md section 6.7) | **Use**, monthly. Overlap = the share of funds holding both. |
| Shared analyst coverage | Ali and Hirshleifer, NBER w25201: a connected-stock momentum factor earns a monthly alpha of 1.68% (t = 9.67) and absorbs industry, geographic, customer and technology momentum factors [V] | Needs analyst-coverage data; no free Indian source found in this pass | Strongest published link, but the data is not free. Do not build. |
| Customer-supplier chain | Cohen and Frazzini, "Economic Links and Predictable Returns" (2008; Crossref lists a 2016 SSRN copy) [V: title] | Disclosed principal customers; Indian disclosures not checked | Not available free; skip. |
| Text similarity of business descriptions | Hoberg and Phillips, "Text-Based Network Industries and Endogenous Product Differentiation" (NBER w15991) [V: title/year] | Annual-report text | Heavy (embeddings); phase 3 at most. |

**Mechanical rule** [I]: affected set = same-industry names ∪ top-k residual-correlation peers ∪ top-k fund-overlap peers, each tagged with the reason. Direction and size are never estimated by code from the news; the LLM reads the item and the tags and writes a conditional ("if this is read as bad news for X, its supplier Y is exposed"), marked as unscored. Score the spillover: store each alert with the linked names and check, at the 5 and 20 day horizon, whether linked names moved in the stated direction beyond their peer median. If hit rate does not beat the base rate after two quarters, remove alerts for that link type. F9 methods N1 and N2 feed the daily rank only as shadow scores until then.

## 8. Rejects (with the reason)

| Item | Reason |
|---|---|
| Qlib as a dependency; its PyTorch model zoo | Pulls mlflow, redis, pymongo; own data format; CSI300 results do not transfer; LightGBM-equals-linear in its own table |
| Alpha360 and sequence nets (LSTM, GRU, Transformer, TabNet, GATs, TRA) | Qlib's own table shows Transformer and TabNet on Alpha360 near zero or negative annualised return, and large spread across models and seeds [V]; far too little Indian history for this capacity [I] |
| vectorbt (open and pro), backtesting.py, zipline-reloaded, bt, mlfinlab | Licence (Commons Clause, AGPL, proprietary), paid tier, or weight; section 2 |
| pyfolio, quantstats, alphalens in the job | Notebook and plotting dependencies; trivial to replace |
| PyPortfolioOpt, riskfolio-lib | Not a portfolio constructor; no order slips |
| Prophet | No evidence on prices; heavy; invites point forecasts |
| ARIMA as a score | Returns are not forecastable from their own past [I] |
| HMM regimes as a score; Kalman as a score | No primary evidence of out-of-sample ranking gain found; HMM library is in limited maintenance [V] |
| RSI, MACD, candlesticks, ADX, Ichimoku, support-resistance | No reliable evidence (signals.md section 2) |
| pandas-ta (upstream unclear, numba pin), tulipy (abandoned, LGPL), `ta` (stale) | Section 2 |
| Third-party WorldQuant 101 code | Unlicensed or tiny; reimplement the chosen subset from the paper |
| Shared-analyst-coverage and customer-supplier links | Best evidence, but data is not free |

## 9. What changes in signals.md

1. **A machine-learned family is now allowed to exist, in shadow.** signals.md section 7 rejects "fitted or machine-learned weights until the scoreboard has at least a year of graded calls". This note keeps that rule for *weights* (step 4) and for the headline rank, but lets G1 and G2 compute daily and be graded in the shadow rank from day one, so the year of evidence accumulates.
2. **Rank is by family, not by signal.** signals.md says "equal-weighted mean of a small number of z-scores (3 to 5)". With 28 methods that becomes equal-weight over families with grade A or B (step 3), average inside each family (step 2). Same spirit, larger catalogue, no fitted weights.
3. **Multiple-testing hurdle moves from 2.78 to 3.0 for admission** and adds the deflated Sharpe check, because the catalogue is larger (step 7). Both numbers verified [V].
4. **Technical indicators:** signals.md rejects RSI and MACD for stock ranking. That stands. New nuance: indicator evidence exists at the **market** level (Neely et al. [V title, finding R]), so a market-state label is acceptable as display; it still is not a stock score.
5. **New named hazards:** vectorbt's Commons Clause, backtesting.py's AGPL, mlfinlab's proprietary licence, and the pandas-ta upstream uncertainty. None were in signals.md.
6. **New evidence for the event path:** shared analyst coverage dominates the other spillover links (Ali and Hirshleifer, 1.68% a month, t = 9.67) [V], but the data is not free. signals.md had no event-to-stock mapping; section 7 here adds one built from free data.
7. **Prophet, HMM, Kalman, GARCH** were not covered. Only GARCH (for ranges) is adopted; its output feeds the range calibration of signals.md section 4, replacing "empirical quantiles of the signal bucket" as the first range method, with the bucket-quantile version kept as the challenger. Both must pass the coverage check.

## 10. Open items

- Replicate one pair end to end before building more: M1 (momentum) against G1 (LightGBM on Alpha158-lite) on the repo's own history, with purged walk-forward and cost model; if G1 does not beat M1 on after-cost rank IC, drop F8 from the plan.
- Re-open and quote: Bailey and López de Prado (SSRN returned 403); Hansen and Lunde 2001 abstract; Neely et al. 2014 abstract; Anton and Polk and Cohen and Frazzini findings; Blitz et al. 2011.
- Check licences of any NLP model before use in the event path (FinBERT, Araci 2019, is not covered here; the LLM already reads news).
- Check Qlib's `fund` and `pit` collectors only if the data-source work shows they cover India; they are Yahoo-based and unreliable per Qlib's own README.
- Read Indian evidence on 52-week-high and industry momentum: this pass found none and graded them B on non-Indian evidence.

## Sources opened in this pass

- Qlib: https://github.com/microsoft/qlib (benchmarks README; `qlib/contrib/data/handler.py`, `loader.py`; `qlib/contrib/model/`; `scripts/data_collector/`; Yahoo collector README)
- PyPI JSON API and GitHub API for every library named in section 2 (queried 1 Dec 2026)
- vectorbt LICENSE.md: https://github.com/polakowo/vectorbt/blob/master/LICENSE.md
- hmmlearn README: https://github.com/hmmlearn/hmmlearn
- TA-Lib README: https://github.com/TA-Lib/ta-lib-python
- skfolio model selection: https://github.com/skfolio/skfolio/tree/main/src/skfolio/model_selection
- Kakushadze, 101 Formulaic Alphas: https://arxiv.org/abs/1601.00991
- Gu, Kelly, Xiu: https://www.nber.org/papers/w25398
- Feng, Giglio, Xiu: https://www.nber.org/papers/w25481
- Harvey, Liu, Zhu: https://www.nber.org/papers/w20592
- Ali and Hirshleifer: https://www.nber.org/papers/w25201
- Crossref title, year and journal lookups for the remaining papers named as [V: title] above
