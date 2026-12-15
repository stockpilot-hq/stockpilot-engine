# Forecast factors for Indian stocks: what to add to the price-only rank, and in what order

Status: research note, 11 Dec 2026. Free sources only. No personal data. Builds on `docs/research/signals.md` (factor catalogue), `docs/research/algorithms.md` (methods, validation code) and `docs/research/llm-vs-quant.md` (rank vs ML vs LLM); it does not repeat them. Context: the rank in `py/stockpilot/jobs/rank/families.py` already scores six price-only Families (momentum, low_volatility, near_high, sector_leader, sector_tide, market_mood), and `py/stockpilot/analysis/method.py` turns price inputs into a 3-month beat-the-Nifty chance.

## Evidence tags and an honest gap

- **[S]** Confirmed only through a search-engine summary of the primary page (paper abstract, NSE or SEBI document). The full text was not opened.
- **[T]** Measured in this repo (`docs/research/trial-libs.md`).
- **[I]** Inference or engineering judgement.

This session's network blocked every primary host it tried: niftyindices.com, archives/nsearchives.nseindia.com, sebi.gov.in, ssrn.com, repec, nber, arxiv, doi.org, crossref, openalex. So no claim here is [V]. Before any number below goes into code as a constant, open the cited PDF and confirm it. The NSE methodology details are consistent across several search summaries, which makes them the safest.

## 1. What NSE's own factor indices compute

These are a free, audited recipe for each family in Indian data. Copying the definitions costs nothing and makes our scores explainable ("built like the Nifty Quality index").

| Index | Factor definition | Rebalance |
|---|---|---|
| Nifty200 Momentum 30 | Normalised Momentum Score: 6-month and 12-month price return each divided by daily-return volatility, z-scored across the eligible stocks, blended 50/50; score = 1+z if z>=0, else 1/(1-z). Top 30 of Nifty 200, weight = free-float cap x score, buffer at rank 45 [S: NSE whitepaper and methodology via search; freefincal restates]. | Semi-annual (Jun, Dec) |
| Nifty200 Quality 30 | Z-scores of ROE (latest year), debt/equity (latest year, skipped for financials) and EPS growth variability (5 years); about one-third each, D/E and variability negative; financials 50/50 ROE and variability. Excludes any stock with negative EPS in the last 6 fiscal years. Weight = sqrt(free-float cap) x score, capped [S: Method_NIFTY200_Quality30.pdf via search, dated 2019]. | Semi-annual |
| Nifty500 Value 50 | Equal 25% each of E/P, B/P, S/P and dividend yield, z-scored; fundamentals from annual reports, latest price [S: NSE whitepaper via search]. Nifty50 Value 20 moved from ROCE/PE/PB/DY at 40/30/20/10 to the same four-ratio equal scheme [S: DSIJ report]. | Semi-annual / annual |
| Nifty Alpha Low-Volatility 30 | 50% Jensen's alpha, 50% low volatility; the related Low Volatility 30 uses one-year standard deviation of daily log returns [S: 2020 whitepaper via search; exact alpha lookback not confirmed]. | Semi-annual |

Two lessons. (a) NSE scales momentum by volatility; our `rise_12_1` and `rise_6_1` use raw returns, so test the scaled version first. (b) Every NSE factor index is a z-score composite on a liquid universe, not a model.

**Decay warning.** A study of nine NSE factor indices finds performance "falls considerably" after each index's launch date (Applied Finance Letters, 2022) [S]. The momentum index is now big enough to move prices at rebalance: a Dec 2025 reconstitution was reported to shift about sixteen thousand crore rupees (Business Standard) [S]. Expect crowding around June and December reviews [I].

## 2. Factor families, India evidence beyond signals.md

signals.md already records the IIMA library premia (momentum WML 10.65% a year, value HML 6.61%, size SMB negative, 1994 to 2025). New here:

- **Momentum and cash-flow yield.** A 1994 to 2018 Indian cross-section study finds momentum and cash-flow-to-price reliable; total volatility, idiosyncratic volatility and beta are not consistent predictors (SSRN 3838938) [S]. That cuts against our low_volatility Family as a return ranker, though NSE's low-vol indices have delivered good risk-adjusted returns as indices [S: smallcase price-return comparison, which understates low-vol because it ignores dividends].
- **Quality.** No peer-reviewed Indian out-of-sample number found. The only evidence is the NSE index recipe and its performance since launch. Treat quality as a filter that stops value traps and weak balance sheets, and as a risk reducer, not as a proven return source [I].
- **Earnings surprise and post-earnings drift.** Drift exists in Indian samples: 469 firms, 2002 to 2011, with abnormal returns spread over a long window after results (Vision, 2015) [S]. An NSE-IGIDR paper with over 18,000 quarterly announcements finds insiders trade in the direction of unexpected earnings after the announcement, consistent with drift worth exploiting [S]. Horizon (1 to 3 months) matches ours exactly.
- **Analyst revisions.** Worked in India 2005 to 2016 but mostly vanished when cap-weighted (S&P DJI) [S]. No free point-in-time estimates. Skip.
- **Promoter pledging.** Peer-reviewed: heavy pledging raises volatility and lowers firm value (Chauhan, Mishra and Spahr, Financial Management 50(1), 2021, 1,452 firms) [S]. Pledging predicts higher crash risk and weaker future performance (Kalia, J. Advances in Management Research, 2024) [S]. Mechanism is mechanical: margin calls force sales. Use it as a **risk flag and rank cap**, not a return score.
- **Promoter and insider buying.** Net insider open-market purchases predict positive future returns in India, 2006 to 2014 (NSE research paper); insider block purchases show positive 3-day returns (NSE-IGIDR 2015-16 WP4) [S]. Profit falls once individual insider skill is controlled (AEA 2022 paper on the 2015 PIT rules) [S]. Plausible but unproven at a 3-month horizon from quarterly shareholding alone.
- **FII and DII flows.** At stock level, FII trades relate negatively to future returns around results (Krishnan and Rangan, IIMB) [S]. Foreign investors predict returns worse than domestic institutions (Gopikumar, Nair and Krishnan, 2020) [S]. FII flows create temporary price pressure (Acharya, Anshuman and Kumar, IGC WP 2015) [S]. Do not rank on "FII buying". Our market_mood use of aggregate flows is a regime tilt only.
- **Delivery %.** One study, 13 bank stocks, no predictive power (2017) [S]. Chart context only.

## 3. Combining: equal-weight composite or LightGBM

Evidence that trees beat simple composites out of sample is weak where it matters to us.

- US: trees and nets win via nonlinear interactions (Gu, Kelly, Xiu; see algorithms.md). But ML profits come mostly from hard-to-arbitrage stocks; dropping microcaps and distressed firms cuts them sharply, and turnover costs cut them further (Avramov, Cheng and Metzker, Management Science 69(5), 2023) [S].
- China: ML works, liquidity is the top predictor, and retail-driven predictability is mostly short-horizon and small-cap (Leippold, Wang and Zhou, JFE 145(2), 2022) [S]. India's retail-heavy small caps may resemble this, which is exactly the illiquid tail our liquidity gate removes [I].
- India: 35 characteristics, survivorship-free sample 1994 to 2019, ML one-month forecasts beat OLS (Lalwani and Meshram, Applied Economics 54(16), 2022) [S]. Abstract only; whether gains survive a liquidity gate and costs is unknown.
- This repo: LightGBM rank IC 0.031 vs ridge 0.034 vs momentum alone 0.023 on 21-day returns, purged walk-forward; not significant [T].

**Decision [I]:** keep the equal-weight percentile composite as the live rank. Run LightGBM on the same features as a shadow challenger. Promote it only if it beats the composite on all four tests below, over at least 5 years of folds.

**Validation standard** (algorithms.md section 6 has the code):
1. Expanding walk-forward, retrain monthly; purge training rows whose 63-day label overlaps the test window; embargo about 5 days (López de Prado).
2. Monthly cross-sectional Spearman rank IC at 21 and 63 days, with overlap-adjusted t-statistic.
3. Top-25 (the Ideas list) equal-weight return minus the benchmark, after costs. Use **Nifty 500 TRI** for "beat the market" and the equal-weight liquid universe for "does the rank add anything".
4. Turnover and the hit rate of top-25 vs universe median, by year, so a single good year cannot carry it.

## 4. Pitfalls specific to Indian data

- **Survivorship.** Build each day's universe from that day's bhavcopy, never from today's listed symbols. Our NSE 1994+ and BSE 2006+ bhavcopies already hold names that later vanished. Symbol changes must map through corporate actions or a renamed stock looks like a delisting plus an IPO. Give a stock that stops trading a terminal return: the last close if it was a merger or buyback, and a heavy haircut for compulsory delisting or suspension [I].
- **Point-in-time fundamentals.** SEBI LODR Reg. 33: quarterly results within 45 days, Q4 and annual within 60 days; the integrated filing keeps the same deadlines [S]. A number is usable only from its XBRL filed-on timestamp. After-market filings become usable the next session. Use the first-filed figure, not a later restated one [I].
- **Total return.** SEBI has required mutual funds to benchmark against TRI since Feb 2018 (circular SEBI/HO/IMD/DF3/CIR/P/2018/04) [S]. Price indices understate the market by roughly the dividend yield. Our backtest compares adjusted stock closes, which include dividends only if they are adjusted for them, against a price-only Nifty 50. Use Nifty 50/500 TRI, or adjust both sides the same way [I].
- **Circuit limits.** Non-F&O stocks carry fixed price bands, in tiers reported as 2/5/10/20% [S: secondary source]. F&O stocks have dynamic bands starting at 10% (SEBI, May 2024) [S]. A stock locked at its upper circuit cannot be bought at the close. The backtest must skip fills on days when close equals the band limit with thin volume, or it will book returns no one could get [I].
- **Illiquid small caps.** Most published Indian anomaly returns live in stocks with little traded value (Avramov et al.'s point, applied here) [I]. Keep the existing `LIQUIDITY_FLOOR` and add a surveillance-list (ASM/GSM) exclusion for Ideas.
- **SME segment.** NSE Emerge and BSE SME trade in large price-linked lots, with a two-lakh-rupee minimum application since 2025; SEBI's Oct 2026 draft proposes one-share lots, not yet final [S]. Exclude SME series (bhavcopy series SM/ST) from Ideas until the lot rules change [I].

## 5. Recommended order to add families

Each step ships only if it lifts out-of-sample rank IC at 63 days and top-25 net return vs Nifty 500 TRI under section 3 tests; a failure goes to the shadow rank, as the framework already does.

| # | Step | Data (already in repo) | Why this order |
|---|---|---|---|
| 0 | Baseline hygiene: point-in-time universe with delisted names, TRI benchmark, circuit-day fill rule, SME and surveillance exclusion | Bhavcopy, corporate actions, surveillance lists, index levels | Every later test is wrong without it |
| 1 | Volatility-scaled momentum (NSE recipe) next to raw 12-1 and 6-1 | Bhavcopy | Strongest Indian factor; one-line test |
| 2 | Earnings drift, price version: abnormal return over the 3 days after the results filing | XBRL filed-on dates + bhavcopy | Horizon matches 1 to 3 months; prices only, no accounting parsing |
| 3 | Earnings surprise (SUE): quarterly EPS minus same quarter last year, scaled by its past volatility | XBRL quarterly results, filed-on dates | Same horizon; first use of fundamentals, simple fields |
| 4 | Quality (NSE recipe): ROE, D/E (non-financials), 5-year EPS growth variability; plus accruals (profit minus operating cash flow, over assets) | XBRL annual results | Cuts value traps and blow-ups; slow-moving, cheap |
| 5 | Value (NSE recipe): E/P, B/P, S/P, dividend yield, plus cash-flow yield | XBRL + price | Premium is real, but horizon is 1 to 3 years; give it a small weight at 3 months and require quality |
| 6 | Promoter pledge as rank cap and warning; promoter holding change as a shadow feature | Shareholding pattern | Strong risk evidence, weak return evidence |
| 7 | Delivery %, stock-level institutional holding change: shadow only | Bhavcopy delivery, shareholding | No credible return evidence found |
| — | Skip: size, analyst revisions | — | Size premium is negative; no free revision data |

LightGBM becomes worth trying after step 5, when there are enough distinct families for interactions to matter (for example, value only with high quality, momentum only above a liquidity level).

## Sources

- NSE Indices, Nifty200 Momentum 30 whitepaper and methodology: https://www.niftyindices.com/docs/default-source/indices/nifty200-momentum-30/momentum-strategy-whitepaper_2026.pdf
- NSE Indices, Method_NIFTY200_Quality30.pdf: https://archives.nseindia.com/content/indices/Method_NIFTY200_Quality30.pdf
- NSE Indices, Nifty500 Value 50 whitepaper: https://archives.nseindia.com/content/indices/WhitepaperNIFTY500Value50.pdf
- NSE Indices, Nifty Alpha Low-Volatility 30 whitepaper 2020: https://www.niftyindices.com/docs/default-source/indices/nifty-alpha-low-volatility-30/nifty-alpha-low-volatility-30-whitepaper_2020.pdf
- Applied Finance Letters (2022), NSE factor indices out of sample: https://ojs.aut.ac.nz/applied-finance-letters/article/download/604/159
- Cross-sectional return predictability in India, SSRN 3838938: https://dx.doi.org/10.2139/ssrn.3838938
- Lalwani and Meshram, Applied Economics 54(16), 2022: https://ideas.repec.org/a/taf/applec/v54y2022i16p1814-1828.html
- Avramov, Cheng, Metzker, Management Science 69(5), 2023: https://pubsonline.informs.org/doi/10.1287/mnsc.2022.4449
- Leippold, Wang, Zhou, JFE 145(2), 2022: https://econpapers.repec.org/RePEc:eee:jfinec:v:145:y:2022:i:2:p:64-82
- PEAD in India, Vision 19(1), 2015: https://ideas.repec.org/a/sae/vision/v19y2015i1p25-36.html
- NSE-IGIDR, insider trading and PEAD: https://nsearchives.nseindia.com/research/content/NSE-IGIDR-WP4-14-15.pdf
- NSE-IGIDR 2015-16 WP4, block trades: https://nsearchives.nseindia.com/research/content/NSE-IGIDR_CG_RPaper_2015-16_WP4.pdf
- Chauhan, Mishra, Spahr, Financial Management 50(1), 2021: https://econpapers.repec.org/RePEc:bla:finmgt:v:50:y:2021:i:1:p:261-280
- Kalia, J. Advances in Management Research, 2024: https://econpapers.repec.org/RePEc:eme:jamrpp:jamr-01-2023-0003
- Acharya, Anshuman, Kumar, foreign fund flows (IGC): https://www.theigc.org/collections/foreign-fund-flows-and-stock-returns-evidence-india
- Krishnan and Rangan (IIMB): https://repository.iimb.ac.in/bitstream/2074/14520/1/Rangan_ICFMCG_2016.pdf
- S&P DJI, earnings revisions in India: https://www.indexologyblog.com/2018/02/21/do-earnings-revisions-matter-in-india/
- SEBI, TRI benchmarking circular, Jan 2018: https://www.sebi.gov.in/legal/circulars/jan-2018/benchmarking-of-scheme-s-performance-to-total-return-index_37273.html
- NSE FAQ on LODR Reg. 33 results: https://nsearchives.nseindia.com/web/mediaattachment/2025-11/FAQs_on_submission_of_financial_results_as_per_Regulation_33_of_SEBI_LODR_Regulations_2015_20251117171024.pdf
- SEBI working group report on SME provisions, Oct 2026: https://www.sebi.gov.in/sebi_data/commondocs/oct-2026/WG%20Report%20for%20Review%20of%20SME%20Provisions_p.pdf
- Delivery % study: https://www.aminer.org/pub/61c754915244ab9dcb0da8bc/study-on-relationship-between-delivery-quantity-to-total-quantity-traded-and-stock
