# Trial: library bake-off and environment timing (throwaway, nothing merged)

Run on GitHub Actions `ubuntu-latest` (workflow `.github/workflows/trial-libs.yml`, run 46608990853 plus a dispatch re-run). Code: `trial-libs/bakeoff/*.py` (286 lines in total). No secrets, no Cloudflare, no model calls.

## Data and caveats
- Release `history-prices`, `prices-NSE-2021..2026.parquet`, `source <> 'yahoo'`, `series = 'EQ'`. 3,388 symbols, 1,335 days (Jul 2021 to Nov 2026). Evaluation window is the last 3 years (36 monthly periods); earlier days are warm-up for 12-month signals and ML training.
- Universe per date: top 500 by 126-day mean traded value.
- Corporate actions: not adjusted. NSE's `prev_close` is already re-based on ex-dates, so `close/prev_close` was chained into a price index (daily moves over 60% dropped). Price return only, no dividends. A proper adjustment table is still needed for production.
- Costs: 15 bp per side. Top-50 equal weight, monthly rebalance, month-end close.

## 1. Environment timing (ubuntu-latest, 2 runs)
| Item | Result |
|---|---|
| `uv sync --frozen` cold (fresh uv cache dir) | 1.5 s, venv 475 MB (8 packages in the lockfile resolve to Python 3.12 wheels) |
| `uv sync` with warm local uv cache | 0.15 to 0.24 s |
| `uv sync` after actions cache restore (setup-uv) | 1.6 s: no gain, because cold is already near the cache-restore cost |
| Docker image on GHCR: build + push | 36 to 45 s, 208 MB. Needed `libgomp1` (apt) for LightGBM; first image failed to import it. |
| Docker pull + start/import | pull 9.6 s, start + import 6.3 s (about 16 s total, slower than `uv sync`) |
| TA-Lib 0.6+ (wheel) | 0.3 s, +36 MB, 1 package, imports. No compiler needed. |
| pandas-ta | 0.4 to 0.7 s, +150 MB (5 packages), imports |
| pandas-ta-classic (fork) | 0.3 s, +2 MB, imports |
| vectorbt | 1.3 to 1.6 s, +399 MB (56 packages: numba, plotly, ...). Import fine, but runtime failed with plotly 7.x (`scattermapbox` template error). Fixed by pinning `plotly<6`. |
| alphalens-reloaded | 7.7 to 8.7 s, +136 MB (29 packages, matplotlib/seaborn/ipython). Works. |
| pyqlib 0.9.7 | 3.6 s, +672 MB (177 packages). Imports, Python 3.12 only (no cp313 wheel; lockfile pinned to `<3.13`). |

Take-away: with uv, a lockfile install is a few seconds; Docker adds nothing for speed and costs a build step plus a GHCR pull. Use `uv sync` in the job.

## 2. Bake-off (same data, same universe)
(i) Hand-written numpy/pandas, 3 signals, top-50 monthly, 15 bp/side, 36 months. Runtime 0.14 s for backtest + IC of all three (data load 5 s).
| signal | total | CAGR | vol | Sharpe | maxDD | turnover/mo | mean rank IC | t |
|---|---|---|---|---|---|---|---|---|
| momentum 12-1 | 60.5% | 17.1% | 25.1% | 0.75 | -28.5% | 32% | 0.025 | 1.1 |
| low-vol | 28.1% | 8.6% | 13.4% | 0.68 | -16.6% | 11% | 0.057 | 1.6 |
| 52w-high | 16.8% | 5.3% | 18.0% | 0.38 | -26.9% | 62% | 0.035 | 1.3 |
No signal clears t > 2 in three years; treat all as unproven (consistent with the research notes' higher bar).

(ii) vectorbt (same momentum backtest, `from_orders`, targetpercent, daily): total 59.7% vs hand 60.5%, monthly-return correlation 0.999, mean abs monthly diff 13 bp (drift and rounding). Runtime 10.7 s vs 0.05 s hand (200x slower), +399 MB install, plotly pin needed. About 25 lines vs about 25 lines hand-written: no code saved.

(iii) alphalens-reloaded, momentum, 5 quantiles, 21d: mean IC 0.024 (t 1.0) vs hand 0.025; Q1 -0.31%, Q5 +0.41%, spread 0.73% per 21d. Runtime 0.13 s. Agrees with hand rank IC; adds quantile tables and plots at a cost of +136 MB (matplotlib, seaborn, IPython). Own IC/quantile code is about 15 lines.

(iv) Alpha158-style features (61, hand-built subset, not the pyqlib handler) + LightGBM, expanding walk-forward, 6-month test blocks, purge 21d + embargo 5d, 143 test dates, rank IC vs 21d return:
| model | mean rank IC | t (overlap-adjusted) |
|---|---|---|
| momentum 12-1 alone | 0.023 | 1.0 |
| ridge, same features | 0.034 | 1.5 |
| LightGBM, same features | 0.031 | 1.9 |
Features 14 s, fit + predict 7 s, peak RAM 3.5 GB. LightGBM beats plain momentum by +0.008 IC, not significant, and no better than ridge: matches the research note (trees add little over linear). Real pyqlib Alpha158 needs its own binary data store; not run (it installs and imports only).

(v) Chart layers, 500 symbols x 1,335 days (SMA50, Bollinger 20/2, 52w hi/lo):
| lib | runtime | max abs diff vs plain pandas |
|---|---|---|
| plain pandas | 0.26 s | n/a (4 lines) |
| TA-Lib | 0.19 s | 2.4e-11 |
| pandas-ta | 0.79 s | 2.4e-11 |
All three agree to float noise. Speed is irrelevant at this size (under 1 ms per symbol). pandas-ta has no 52w range; used rolling max/min.

## 3. Recommendation
Keep: numpy, pandas, scipy, pyarrow, scikit-learn (all in the 475 MB base, 1.5 s via `uv sync --frozen`, pin Python 3.12). Keep lightgbm only if the ML ranker is built (needs libgomp1 in any image); keep statsmodels and arch for fund alpha and vol ranges (installed, unused in this trial).
Drop: vectorbt (200x slower than our 25 lines, 399 MB, plotly breakage, same answer), alphalens-reloaded (same IC as our code, 136 MB), pyqlib (672 MB, own data format, benchmarks are China A-shares; the Alpha158 idea is copied in 60 lines), pandas-ta (4x slower, 150 MB, no gain), Docker/GHCR (slower than uv sync, extra build step).
Optional: TA-Lib wheel (36 MB, clean install, fastest, identical numbers) is harmless for chart layers, but plain pandas is 4 lines and just as correct, so adding a dependency is not required.
ML verdict for the spec: hand-written signals plus ridge/LightGBM walk-forward are enough; none of the signals is significant over 3 years, so the spec should log trials and use a high bar before showing any call.
