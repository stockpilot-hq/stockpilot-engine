# Signals: what to compute for every stock and every fund

Status: research note, 1 Dec 2026. Free sources only. No personal data.

## How to read this note

Each claim carries a confidence tag.

- **[V]** Verified against the source page in this pass (URL given).
- **[R]** Recalled from the primary paper; the citation is exact but this pass did not re-open the text. Re-check the number before it goes into product copy.
- **[I]** Inference or engineering judgement, not a published finding.

Two cautions up front. (1) Almost every published anomaly number is a gross, long-short, equal- or value-weighted result in a sample that ended years ago. A retail investor who buys the top of a ranked list pays costs, cannot short, and arrives after publication. Treat every number below as an upper bound. (2) "Used by top experts" is not evidence. Only out-of-sample, after-cost, point-in-time results count.

## 0. Two meta-findings that shape everything

1. **Most published anomalies do not replicate.** Hou, Xue and Zhang, "Replicating Anomalies", Review of Financial Studies 33(5), 2020: of 452 anomalies, 65% fail the usual t > 1.96 hurdle once microcaps are tamed (NYSE breakpoints, value weights), and 82% fail the multiple-testing hurdle of 2.78; replicated ones are much smaller than first reported [V: econpapers.repec.org/RePEc:oup:rfinst:v:33:y:2020:i:5:p:2019-2133., nber.org/papers/23394]. The survivors are mostly momentum, a few profitability and investment variables, and some value measures [R].
2. **Predictability decays after publication.** McLean and Pontiff, Journal of Finance 71(1), 2016, 97 characteristics: returns are lower out of sample and lower again after publication [V: citation and design at econpapers.repec.org/RePEc:bla:jfinan:v:71:y:2016:i:1:p:5-32]. The headline magnitudes are about 26% lower out of sample and 58% lower post-publication [R; abstract not re-opened]. Planning rule [I]: assume at most about half of any backtested edge survives, and less in liquid large caps.

Consequence: the v1 set must be small, each member must have a documented survival story, and the app must grade itself (section 5).

## 1. Stock signals

Horizon is the holding period the signal has been shown to predict. "Layer" says whether it can be drawn on a chart.

| Signal | Definition | Data needed | Evidence, India | After costs? | Decay / caveat | Horizon | Layer |
|---|---|---|---|---|---|---|---|
| **Momentum 12-1** | Return from t-12m to t-1m, skipping the last month. Rank cross-section. | Adjusted close, daily | Strongest Indian factor in the IIMA library: WML 10.65% a year geometric, Jan 1994 to Dec 2025, CMIE data, illiquid and penny names excluded [V: faculty.iima.ac.in/~iffm/Indian-Fama-French-Momentum/]. Method paper Agarwalla, Jacob, Varma (2013), IIMA WP 2013-09-05 [V]. Winner-minus-loser profit not explained by size, value or liquidity in an Indian study (snippet only) [V-weak]. Turnover is high; the long-only top bucket is what a retail user can hold. | Likely survives for monthly rebalance in large and mid caps; not tested here. Use a cost model (section 5). | Crashes in sharp rebounds (Daniel and Moskowitz 2016) [R]; the factor series is long-short and gross. | 3 to 12 months | Yes (rank band, or "return 12-1" line) |
| **Short-term reversal** | Return of the last 1 month; losers tend to bounce. | Adjusted close | Not verified for India in this pass. Mostly a small-cap, illiquid effect elsewhere [R]. | Usually dies after costs in liquid names [R]. | Concentrated in illiquid stocks, so fragile. | 1 to 4 weeks | Optional |
| **Value** | Book-to-market, earnings yield, cash-flow yield, sales yield. | Fundamentals, point-in-time, plus price | HML 6.61% a year in the same library [V]. Indian value-plus-F-score work: high-score value stocks beat the value pool by about 18% a year market-adjusted (a single Emerald paper) [V-weak: emerald.com/insight/content/doi/10.1108/IJLMA-09-2014-0055/full/html]. Value has been weak globally for a decade [R]. | Slow turnover, so costs are small. | Long dry spells; value traps. Needs an accounting-quality filter. | 1 to 3 years | Yes (multiples vs own history) |
| **Quality / profitability** | Gross profits over assets (Novy-Marx 2013), ROE, ROIC, margin stability. | Fundamentals, point-in-time | Part of the replicated survivor set in the US [R]. A BSE 500 smart-beta study (value, size, investment, momentum, profitability, low vol) reports 2.92% to 4.96% a year net of high assumed costs; cost assumptions not seen [V-weak: from search snippet, source not opened]. | Slow turnover, plausible. | Accounting definitions differ for banks and NBFCs; score them separately. | 6 to 24 months | Yes (ROE, margin trend) |
| **Investment (asset growth)** | Low asset growth beats high (Cooper, Gulen, Schill 2008; Fama-French CMA). | Fundamentals | Replicates in the US [R]. India: only inside the BSE 500 smart-beta study above [V-weak]. | Slow turnover. | Weaker in India than momentum [I]. | 1 to 2 years | Optional |
| **Low volatility / low beta** | Rank by 12-month daily volatility or beta. | Adjusted close, index | An NSE research paper finds low-risk positions earn positive excess return after size, value and momentum controls [V-weak: nsearchives.nseindia.com/research/content/RP_2_Feb2012.pdf, snippet only]. Baker, Bradley, Wurgler (2011) explain via leverage limits [R]. | Cheap to hold. | Behaves like a bond proxy; underperforms in sharp rallies. | 1 to 3 years | Yes (vol band) |
| **Size** | Market cap. | Price, shares | SMB is negative in India: -3.71% a year [V: IIMA library]. The size premium is absent or reversed in this sample. | Illiquidity makes small caps costly. | Do not rank on size. Use size only as a filter and a liquidity gate. | n/a | Filter |
| **Post-earnings drift (PEAD)** | Standardised unexpected earnings, or the announcement-day return, then drift. | Result date, results, prices | US evidence is the classic one (Bernard and Thomas 1989) [R]. Indian evidence not verified here. | Big in small caps, small in large. | Announcement-return version is easy with prices only. | 1 to 3 months | Yes (marker on result day) |
| **Accruals** | Sloan (1996): high accruals predict low returns. | Cash flow and earnings | Weak after microcaps are removed in HXZ [R]. | n/a | Likely not worth it. | 1 year | No |
| **Piotroski F-score** | Nine 0/1 tests: profitability, leverage and liquidity, efficiency. Piotroski, J. Accounting Research 2000 [R]. | Fundamentals, two years | Several Indian papers report high-score value stocks beat low-score, and the effect is stronger in smaller firms with less institutional cover [V-weak: ISB paper eprints.exchange.isb.edu/id/eprint/2415/; IIM Calcutta handle ir.iimcal.ac.in:8443/jspui/handle/123456789/4128]. These are sample-specific and none were verified for out-of-sample survival. | Slow turnover. | Works as a filter on value stocks, not a standalone alpha [I]. | 1 year | Yes (score 0 to 9) |
| **Altman Z** | Distress score, Altman 1968 [R]. | Fundamentals | Calibrated on US manufacturers; mis-fires for banks, NBFCs, services [R]. | n/a | Use as a risk flag, not return forecast. | risk | Flag |
| **Beneish M** | Eight-ratio earnings-manipulation score, Beneish 1999 [R]. | Fundamentals, two years | Detects manipulators better than chance in US samples [R]; not verified in India. | n/a | Red flag only; false positives common. | risk | Flag |
| **Delivery % / volume** | Delivery quantity over traded quantity from the NSE security-wise delivery file; volume spike vs 20-day average. | Daily bhavcopy with delivery | No peer-reviewed Indian evidence found in this pass. | Unknown. | Treat as unproven; useful as context ("heavy delivery on a rise"), not a ranker. | days | Yes (sub-panel) |
| **Promoter holding change** | Quarter-on-quarter change in promoter %, from the shareholding pattern. | BSE/NSE shareholding filings | Not verified in this pass. | Unknown. | Large open-market promoter buying is a plausible information signal [I]. | 3 to 12 months | Yes (step line) |
| **Promoter pledge** | Pledged % of promoter holding. | Shareholding pattern filings | No study found in this pass. | n/a | Treat as a risk flag with obvious mechanism (forced sales), not a return rank [I]. | risk | Flag |
| **Insider trades (SEBI PIT disclosures)** | Net open-market buys by insiders. | Exchange PIT disclosure feeds | US evidence strong for open-market purchases (Lakonishok and Lee 2001, Cohen, Malloy, Pomorski 2012 on "opportunistic" trades) [R]. India not verified here. | Unknown. | Filing delay and noisy parsing. Phase 2. | 1 to 6 months | Yes (markers) |

Indian anomaly breadth: one 2000 to 2020 study found only 5 of 12 anomalies predicted next-month returns in Indian index stocks (snippet only, source not opened) [V-weak]. Read that as "many do not work", which fits HXZ.

## 2. Technical layers: display aids, not predictors

| Layer | Honest status |
|---|---|
| Moving averages (50/200 day) | Useful to see trend and as a gate. Brock, Lakonishok, LeBaron (1992) found US rule profits [R]; later work finds they vanish out of sample and after costs (Bessembinder and Chan 1998; Sullivan, Timmermann, White 1999) [R]. A "price above 200-day average" rule is nearly the same information as 12-1 momentum. Display only. |
| 52-week high proximity | The only technical item with a peer-reviewed predictive result: George and Hwang (2004), stocks near their 52-week high keep outperforming [R]. Cheap to compute. Candidate for a sub-signal inside momentum, not a separate one. |
| Support/resistance lines | No credible out-of-sample evidence [R]. Draw them only as the plain recent high and low. Never claim they predict. |
| RSI, MACD, candlestick patterns | No reliable evidence after costs [R]. Reject. |
| Volume bars, delivery bars | Context, see delivery row above. |

## 3. Mutual fund evaluation

**What is evidenced**

- Active equity funds in India mostly trail their benchmark over long periods: SPIVA India year-end 2025 shows 92.0%, 87.0%, 75.6% underperforming over 3, 5, 10 years, and 27% of funds did not survive the sample; the mid-2026 scorecard has more than 70% lagging over 10 years in every category [V: spglobal.com/spdji/en/documents/spiva/spiva-india-scorecard-year-end-2025.pdf, ...mid-year-2026.pdf; figures from search summary]. Outperformance is cyclical: mid/small-cap funds had a strong 2025, 2019 was kind, 2020 was brutal [V].
- Persistence is weak. Carhart (1997) found hot hands in US funds are mostly momentum plus expenses, and the persistent part is the worst funds [R]. SPIVA publishes persistence tables for India too; **this pass did not read them** and the owner should treat Indian persistence as open until the tables are checked [I]. Do not tell the reader that past winners keep winning.
- Expenses are the one reliable predictor of net return (Carhart 1997; Fama and French 2010 on active fund alpha) [R]. Direct plans carry lower TER than regular plans.
- SEBI replaced the TER limit with a "base expense ratio" and carved statutory levies and brokerage out of it (board decision 17 Dec 2025, effective from the new regulations) [V: business-standard.com/amp/markets/news/sebi-revamps-mf-expense-ratio-framework-125121700968_1.html; slab table not verified]. Store TER as published daily by AMFI per scheme; do not hard-code slabs.

**Method set to compute** (all deterministic from NAV, AMFI and benchmark TRI)

| Method | Definition | Honest use |
|---|---|---|
| Rolling returns vs benchmark | 1, 3, 5 year rolling, share of windows beating the TRI, median excess | Primary view; plain-English and robust. Use the total-return index, not the price index. |
| Sharpe, Sortino | Excess over a risk-free proxy (91-day T-bill or overnight rate) over stdev or downside deviation | Fine for ranking within one category; do not compare across categories. |
| Alpha and beta | Regress fund excess return on market, optionally the four IIMA factors (monthly) | Four-factor alpha is the credible one (Carhart-style). CAPM alpha on a large-cap fund mostly measures style. Report the confidence interval; most are not significant. |
| Information ratio, tracking error | Active return over tracking error | Meaningful for benchmark-hugging funds. |
| Downside capture | Fund return in benchmark-down months over benchmark return | Intuitive for the reader. Needs at least 36 months. |
| Consistency | Share of rolling windows beating category median | Descriptive, not predictive. |
| TER drag | TER and its trend, plus the direct/regular gap | Strongest actionable input. |
| AUM effects | Size relative to category; rapid AUM growth in small and mid-cap funds | Chen, Hong, Huang, Kubik (2004) show diseconomies of scale in US funds [R]. Small/mid-cap capacity is a plausible Indian concern; flag, do not forecast. |
| Style drift | Holdings-weighted cap bucket and sector tilt from monthly portfolio disclosures vs category label | Returns-based and holdings-based checks both feasible from free AMFI portfolio files. Flag only. |

**Ranking rule for funds** [I]: rank within the SEBI category, never across; require at least 3 years of NAV; build the rank from net-of-cost rolling excess return, four-factor alpha t-stat (shrunk), downside capture and TER, and show "no evidence of skill" as the default state. Funds are not forecast-ranked on return; they are screened for cost and quality.

## 4. Combining signals and validating

**Combination**

1. Winsorise each raw signal cross-sectionally (for example at the 1st and 99th percentile), z-score within the tradable universe, flip signs so high is good, and neutralise by sector where the definition is sector-biased (margins, leverage).
2. Composite = equal-weighted mean of a small number of z-scores (3 to 5). Equal weights are the honest default; fitted weights overfit with a few hundred names and short Indian history [I]. Arguments for simple combination: DeMiguel, Garlappi, Uppal (2009) on naive diversification beating optimised weights [R]. Multi-factor combos typically hold up better than single factors (Asness, Moskowitz, Pedersen 2013 "Value and Momentum Everywhere") [R].
3. Hard gates before ranking: minimum liquidity (median traded value over 60 days), not suspended or in a surveillance stage, minimum listing age, distress and manipulation flags raise a warning and cap the rank (do not zero it silently).
4. Stocks and funds never share one rank.

**Validation (mandatory before any rank is shown as a call)**

- **Walk-forward, not in-sample.** Choose parameters on years up to T, test on T+1, roll. Freeze signal definitions before looking at the test years; log every variant tried so the multiple-testing penalty (HXZ's 2.78 hurdle) can be applied [R/I].
- **Point-in-time inputs** only: a fundamental is usable from its filing timestamp, never from the quarter end. Use the announcement date plus a safety lag.
- **Survivorship bias.** Keep delisted, merged and suspended names. The IIMA library itself had to adjust for "vanishing companies" in the mid-1990s [V]. SPIVA shows 27% of funds disappearing [V].
- **Costs.** Model brokerage, STT, exchange and stamp charges, plus a spread and impact term by traded value. Report gross and net. Drop any signal whose net rank-IC is not clearly positive [I].
- **Out-of-sample horizon-matched scoring.** Rank information coefficient (Spearman) at the signal's own horizon; decile spreads; hit rate of top bucket vs universe median.
- **Calibration of predicted return ranges.** If the app shows "typical 3-month range", derive it from the realised distribution of that signal bucket (empirical quantiles), and check coverage: the 10 to 90% band must contain about 80% of outcomes. Report coverage drift. Never display a point forecast.
- **Scoreboard.** Every published call is stored with date, price, rank, bucket and horizon; at the horizon the system grades it against the index and against its universe median, and the scoreboard shows rolling hit rate, IC and coverage. This is the owners' own judging mechanism and the decay monitor (a signal whose rolling IC loses its sign for two windows is switched off).

## 5. What the LLM adds, and must not do

Evidence: LLMs show some ability to read text for sentiment and filings (for example, Lopez-Lira and Tang, "Can ChatGPT Forecast Stock Price Movements?", 2023) [R], but replication and look-ahead concerns are real: models trained on text that includes the outcome period cannot be backtested honestly on that period (Sarkar and Vafa 2024, "Lookahead bias in pretrained language models") [R]. Numeric forecasting by LLMs has no robust out-of-sample record that beats a simple factor rank [I].

Recommended role for the top-20 review [I]:

- Read the structured facts the code already computed (signals, flags, filing dates, recent filings and news headlines) and write a short plain-English call: why it ranks high, what could go wrong, what would change the call.
- Surface things code cannot see: a pending merger, a governance event in a filing, a result that reverses the quantitative story.
- May downgrade or flag a name with a stated reason. May not upgrade a name the code rejected on a hard gate, and may not invent numbers: every number in its text must come from the input.
- Must not produce price targets, expected returns or probabilities. Ranges come only from section 4 calibration.
- Its calls enter the scoreboard like any other, and the model's flag is scored too, so it can be measured against the code-only rank. If the review adds no hit-rate lift over 6 months, drop it.

## 6. Data-model requirements

1. **Adjusted prices.** Keep raw bhavcopy plus a corporate-action table (splits, bonuses, dividends, rights, demergers, symbol changes, mergers); derive adjusted series from it, so a correction re-derives everything. Never overwrite raw.
2. **Point-in-time fundamentals.** Every row carries period end, filing/announcement timestamp, restated flag and source document; queries take an "as of" date. Keep original and restated values.
3. **Security master with history.** Stable internal id across symbol and ISIN changes; listing, suspension, delisting dates; delisted names kept. Do not publish ISIN values from this repo's docs.
4. **Universe snapshots.** The tradable universe on each date (liquidity, surveillance stage), stored not recomputed.
5. **Shareholding and pledge** by quarter with filing date; insider (PIT) disclosures with transaction and filing dates.
6. **Delivery and volume** per day, stored as delivered by the exchange.
7. **Fund data.** Daily NAV per scheme (direct/regular, growth/IDCW separately), TER time series with effective date, AUM monthly, category history (recategorisation matters), monthly portfolio holdings, benchmark TRI series, scheme merger and closure history.
8. **Signal store.** Per date, security, signal version: raw value, z-score, input timestamps. Signal definitions are versioned; changing one makes a new version, never an overwrite.
9. **Prediction log** (the scoreboard source): immutable, with model/code version and input hash.
10. **Benchmarks and risk-free proxy** as dated series; IIMA factor files for fund alpha (annual updates, may be revised retroactively [V]).

Free-source caveat: the IIMA factors are built on a paid database (CMIE Prowess) [V]; they are published free, but stockpilot cannot rebuild them. Fundamentals from free filings need their own parsing and a quality check before any quality or value signal is trusted ("prove the data parses" first).

## 7. Recommended v1

**Stock rank (five inputs, equal weight, large and mid caps gated by liquidity):**

1. **Momentum 12-1** (with 52-week-high proximity as its tie-breaker). Strongest verified Indian evidence (WML 10.65% a year gross, 1994 to 2025) [V].
2. **Value**, one robust measure (earnings yield or book-to-market, banks handled separately). HML 6.61% a year [V]; slow turnover.
3. **Quality**, gross profitability or ROE with Piotroski F as a sanity score. Indian F-score papers positive but weak-source [V-weak].
4. **Low volatility** (12-month volatility, inverse). NSE paper supports; cheap to hold [V-weak].
5. **Earnings-announcement reaction** (price-only post-result drift), phase 2 once point-in-time results exist [I].

**Flags, not rank inputs** (raise a visible warning, cap the rank): Altman Z (non-financials), Beneish M, promoter pledge, extreme delivery or volume spikes, surveillance stage, thin liquidity.

**Chart layers in v1:** adjusted price, 50 and 200 day average, 52-week range, volume with delivery %, result-day markers, promoter holding step line, rank history line. Support/resistance as plain recent high and low only.

**Funds in v1:** rolling-return share beating benchmark TRI, four-factor alpha with interval, downside capture, TER and direct/regular gap, AUM and style-drift flags. Within category only.

**Explicit rejects:**

- Size (negative premium in India [V]), accruals (fragile [R]), short-term reversal as a ranker (costs, illiquid), RSI/MACD/candlesticks/support-resistance as predictors, price targets or point return forecasts from the LLM, cross-category fund rankings, "past winners keep winning" fund claims, fitted or machine-learned weights until the scoreboard has at least a year of graded calls.
- Insider trades, delivery % as a ranker and promoter holding changes are held back: plausible, but no verified Indian evidence in this pass. Display as context first; admit them to the rank only after they pass the section 4 test on stockpilot's own history.

## 8. Gaps to close before building

- Re-open and quote: McLean and Pontiff abstract numbers; HXZ list of survivors; Hou, Xue, Zhang (2015) q-factor investment and profitability.
- Read SPIVA India persistence tables and an academic Indian fund-persistence paper (none confirmed here).
- Find Indian evidence, or confirm absence, for delivery %, pledge, insider trades, PEAD.
- Get the SEBI BER slab table from the SEBI circular itself, not press.
- Check Indian cost model: STT, stamp duty, exchange fees from NSE/SEBI circulars.

## Sources opened in this pass

- IIMA Indian Fama-French-Momentum data library: https://faculty.iima.ac.in/~iffm/Indian-Fama-French-Momentum/
- Hou, Xue, Zhang, Replicating Anomalies (RFS 2020): https://econpapers.repec.org/RePEc:oup:rfinst:v:33:y:2020:i:5:p:2019-2133. and https://www.nber.org/papers/23394
- McLean and Pontiff (JF 2016) record: https://econpapers.repec.org/RePEc:bla:jfinan:v:71:y:2016:i:1:p:5-32
- S&P SPIVA India scorecards: https://www.spglobal.com/spdji/en/documents/spiva/spiva-india-scorecard-year-end-2025.pdf
- SEBI expense-ratio overhaul coverage: https://www.business-standard.com/amp/markets/news/sebi-revamps-mf-expense-ratio-framework-125121700968_1.html
- Indian Piotroski study: https://www.emerald.com/insight/content/doi/10.1108/IJLMA-09-2014-0055/full/html
