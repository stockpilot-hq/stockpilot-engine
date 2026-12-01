# Source map: every free, parseable fact about Indian listed stocks and mutual fund schemes

Research note, 1 Dec 2026. Scope (widened by the owner): gather every freely available fact about each NSE and BSE listed stock and each mutual fund scheme that could feed prediction or that a user may ask to see later, organised by **data family**, with the identifiers each source carries (so entities can be joined and cross-checked), point-in-time depth (for backtests), size per pull, rate limits, terms and library needs. The five screens' fields are a short appendix (section 9).

How this was checked: every URL marked **tested** was fetched on 1 Dec 2026 from the Claude cloud sandbox (a shared datacentre IP) with a browser User-Agent and the bytes were read. "Not tested" says why. Behaviour seen in one IP's probe may differ on a GitHub Actions runner. No owner data was used.

## 1. Summary

1. **Most families are static files** on `nsearchives.nseindia.*`, `bseindia.com/download` and `portal.amfiindia.com`: no cookie, a few MB a day. NSE publishes its own catalogue of its daily report files (`/api/merged-daily-reports?key=favCapital|favDerivatives|favDebt`, tested), so the file list does not have to be guessed.
2. **NSE's website JSON API has the only whole-market feeds for results, shareholding, pledges, insider trades, SAST disclosures, credit ratings, announcements and dividends.** All were answered whole-market with no symbol. All sit under NSE's clause banning "systematic or automated data collection" (verified, section 3). Their history reaches back years (section 4).
3. **BSE's JSON API (`api.bseindia.com`) is 403** from this IP, so BSE-only companies get prices, announcements (RSS) and notices but no results, shareholding, pledge, insider or corporate-action data.
4. **Joining entities:** the NSE ISIN-bearing files (UDiFF bhavcopy, EQUITY_L, results, shareholding, announcements, credit ratings) and the BSE UDiFF bhavcopy (ISIN + scrip code + ticker) give an ISIN spine; AMFI NAVAll/scheme master carries ISINs of fund units and AMFI codes; mfapi carries the same codes. Section 2 lists identifiers per source.
5. **Blocked from this IP:** Yahoo (HTTP 429 on both hosts), Stooq (JavaScript proof-of-work), Nasdaq API, `api.bseindia.com`, SEC with a generic User-Agent.
6. **Unavoidable per-stock volume:** quarterly and annual XBRL (about 20 KB and 63 KB a filing), per-insider-trade XBRL (about 5 KB, optional because the JSON already carries the figures), per-AMC portfolio files. Everything else is bulk.
7. **yfinance and duckdb are not required** for any source here (section 8).

## 2. Identifier spine

| Identifier | Carried by | Notes |
|---|---|---|
| ISIN | NSE: UDiFF bhavcopy (N2), EQUITY_L (N8), Nifty list files (N9), results index (X1), shareholding master (X2), announcements (X9 `sm_isin`), credit ratings (X10), corporate actions (X4), PR `mcap`? (no). BSE: UDiFF bhavcopy (B1). AMFI: NAVAll (F1), scheme master (F3), mfapi meta (F6). | The join key for stocks. Older bhavcopies (pre-2012 NSE, BSE 2006-2019 legacy) have none, so symbol/scrip-code maps must be built from later files. |
| NSE symbol | Every NSE file; XBRL (`Symbol`, `MSEISymbol`); announcements; F&O bhavcopy (`TckrSymb`). | Changes on renames (X4 lists symbol changes); not a stable key over time. |
| BSE scrip code | B1 `FinInstrmId`; XBRL (`ScripCode`); BSE announcements (title carries it). | Joins to ISIN through B1. |
| BSE ticker | B1 `TckrSymb` (often the NSE symbol). | Not unique across exchanges. |
| AMFI scheme code | F1, F2, F3, F5, F6 (mfapi `schemeCode`). | The risk-parameter feed (F8) uses its own `SchemeID` and a category id, with the scheme name only; join by name. |
| Yahoo ticker | NSE symbol + `.NS`, BSE scrip code + `.BO` (convention, not a source). | Yahoo is unreachable here, so no cross-check from it. |
| Company name | All sources, spelled differently. | Last-resort join only. |

## 3. Terms and rate limits (all families)

- **NSE terms (verified 1 Dec 2026, `https://www.nseindia.in/nse-terms-of-use`):** "User is prohibited to conduct any systematic or automated data collection activities (including scraping, data mining, data extraction and data harvesting) on or in relation to our Website / Mobile Application." `robots.txt` has `Allow: /`. Archive files are linked from the site's own report pages and are the intended download route; the JSON endpoints are the site's internal API and are the grey part. Owner rule: no proxies.
- **BSE terms:** `bseindia.com/terms.aspx` fetched (16 KB), clause not read. **Not verified.**
- **Rate limits:** none published by NSE, BSE or AMFI. This probe made about 110 requests over the hour with 0 to 1 s spacing and no refusal on archives; a few JSON paths returned 302 or 503 (wrong path or load, not a block). The engine's client spaces JSON calls 1.1 s apart; keep that.
- **Publish times:** NSE files appear in the evening IST (a day's file is 404 until then); AMFI NAVAll is often incomplete before about 23:00 IST (earlier project notes, not re-tested).
- **Python needed:** none of the sources below requires a Python-only library. Reading parquet (the price release), xlsx (TER, fund house files) and PDF (statements) needs a library in either language.

Legend: **Arch** = published file, no cookie. **JSON** = NSE website API with a `Referer` header, no cookie priming needed in this probe. **PIT** = point-in-time: does the source carry a time the fact became public, and how far back it reaches.

## 4. Data families

### 4.1 Reference data: who exists, under which names

| ID | Source | Data | Identifiers | History / PIT | Size per full pull | Tested |
|---|---|---|---|---|---|---|
| N8 | Arch `content/equities/EQUITY_L.csv`; `emerge/corporates/content/SME_EQUITY_L.csv` | Symbol, name, series, listing date, face value, lot, ISIN for ~2,630 main-board and ~580 SME stocks. | symbol, ISIN | Today's list only. Delisted names are absent; they remain in historical bhavcopies and the price release. | 186 KB | yes (main board) |
| N9 | Arch `content/indices/ind_niftytotalmarket_list.csv`, `ind_nifty500list.csv`, `ind_nifty50list.csv`, `ind_niftymidcap150list.csv`, `ind_niftysmallcap250list.csv`, `ind_niftylargemidcap250list.csv`, `ind_niftybanklist.csv`, `ind_niftyitlist.csv` (and the other sectoral and thematic lists) | Index membership with company, **industry**, symbol, series, ISIN. Total Market (~750 stocks) is the widest industry source; the microcap list path 404. | symbol, ISIN | **Current membership only. No history of additions or removals**, so backtests on index membership carry survivorship bias. NSE announces changes in circulars (X11). | 3 to 49 KB each | yes |
| B1 | Arch BSE UDiFF bhavcopy (4.3) | ~4,300 BSE scrips: scrip code, ISIN, ticker, group (A, B, X, M, MT...), name. | scrip code, ISIN, ticker | Daily file; a company that did not trade is missing from that day, so union 30 days. | 898 KB | yes |
| N7 | Arch `content/equities/sec_list_{DDMMYYYY}.csv`, `eq_band_changes_*.csv` | Price band per symbol, tomorrow's band changes. | symbol, series | Daily files, history by date in the URL. | 177 KB, 1 KB | yes |
| N12b | Arch `archives/slbs/seclist/SLB_ELG_SEC_{DDMMYYYY}.csv` | Securities eligible for securities lending. | symbol | Daily. | 629 KB | yes |
| N14 | Arch `content/fo/fo_mktlots.csv` | F&O underlyings, lot sizes by expiry month. | symbol | Current file. | 49 KB | yes |
| X7 | JSON `/api/reportASM`, `/api/reportGSM` | Stocks under additional or graded surveillance, with stage. | symbol | Today's list only. | 42 KB | yes (ASM) |
| N15 | Arch `archives/fo/sec_ban/fo_secban_{DDMMYYYY}.csv` | Securities in the F&O ban period. | symbol | Daily, URL carries date. | 71 B (empty day) | yes |
| X6 | JSON `/api/holiday-master?type=trading` | Trading holidays. | none | Current year. | 36 KB | yes |
| X12 | JSON `/api/ipo-current-issue`, `/api/all-upcoming-issues?category=ipo`, `/api/corporate-further-issues-qip?index=equities` | IPOs now open, upcoming issues, QIP and further issues. | symbol, ISIN (QIP) | Current and recent. | 1 KB, 1 KB, 82 KB | yes |

### 4.2 Prices and trading

| ID | Source | Data | Identifiers | History / PIT | Size per full pull | Tested |
|---|---|---|---|---|---|---|
| N1 | Arch `products/content/sec_bhavdata_full_{DDMMYYYY}.csv` | Every NSE symbol and series: previous close, open, high, low, last, close, average, volume, turnover, trades, **delivery quantity and %** ("-" for BE). | symbol, series | Works for 2 Jan 2020. Unadjusted. | 408 KB a day | yes |
| N2 | Arch UDiFF `content/cm/BhavCopy_NSE_CM_0_0_0_{YYYYMMDD}_F_0000.csv.zip` | Same prices plus ISIN, instrument name, series; also bonds. | symbol, ISIN | From 2024-01-02 (2020 is 404). | 212 KB a day | yes |
| N2l | Arch legacy `content/historical/EQUITIES/{YYYY}/{MON}/cm{DD}{MON}{YYYY}bhav.csv.zip` | Prices before UDiFF. | symbol, ISIN from ~2012 | Back to 1994-11-03 (earlier project probing; the release holds `prices-NSE-1994`). | ~100 to 300 KB a day | release listing read; file not re-fetched |
| B1 | Arch BSE UDiFF `.../BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{YYYYMMDD}_F_0000.CSV` | OHLC, previous close, volume, value, trades; plain CSV. A missing day returns **HTTP 200 with a 16,912-byte HTML stub**: test the first bytes. | scrip code, ISIN, ticker | From 2024-01-02 (legacy files back to 2006 per the release listing `prices-BSE-2006`). | 898 KB a day | yes |
| R1 | GitHub release `history-prices`: `prices-{NSE,BSE}-{year}.parquet` | The project's own daily price history, NSE 1994 to 2026 and BSE 2006 to 2026; delisted names included. 109 assets, 546 MB (NSE 2017 to 2026: 126 MB). NSE 2026 file updated 30 Nov 2026. | symbol / scrip code (inspect columns before use) | Full history, point-in-time by date. | 546 MB all, 126 MB ten years NSE | listing and sizes read; contents not opened |
| N3 | Arch `archives/equities/bhavcopy/pr/PR{DDMMYY}.zip` | 14 files in 671 KB: `mcap` (market cap, issue size, face value, category for ~3,260 symbols), `pd` (prices incl. index rows and 52-week range), `bc` (corporate actions, see 4.3), `an` (day's announcements text), `bm` (board meetings and results dates), `hl` (new highs/lows), `bh` (price-band hits), `gl` (gainers/losers), `etf`, `sme`, `corpbond`, `tt`. | symbol, series | Works for 2012-01-03 and 2016-01-04. | 671 KB a day | yes |
| N5 | Arch `content/CM_52_wk_High_low_{DDMMYYYY}.csv` | Adjusted 52-week high/low with dates, every symbol. | symbol | Works for 2 Jan 2020. | 326 KB a day | yes |
| N6 | Arch `archives/nsccl/volt/CMVOLT_{DDMMYYYY}.CSV` | Daily and annualised volatility per symbol. | symbol | Works for 2 Jan 2020. | 310 KB a day | yes |
| N16 | Arch `archives/equities/mto/MTO_{DDMMYYYY}.DAT` | Security-wise delivery positions (traded and deliverable quantity, %). A second source for delivery, cross-checks N1. | symbol, series | Works for 2015; 2010 is 404. | 134 KB a day | yes |
| N11 | Arch `archives/equities/mkt/MA{DDMMYY}.csv` | Market activity: traded value, quantity, advances/declines, top lists. | mixed | Works for 2 Jan 2020. | 242 KB a day | yes (not parsed) |
| N4 | Arch `content/indices/ind_close_all_{DDMMYYYY}.csv` | 170 indices: open, high, low, close, change, volume, turnover, **P/E, P/B, dividend yield**. | index name | Works for 4 Jan 2016; 2012 and earlier 404. | 18 KB a day | yes |
| N17 | Arch `content/indices/top10nifty50_{DDMMYY}.csv` | Top 10 Nifty 50 constituents with weights. | symbol | Daily. | 0.4 KB | yes |
| X13 | JSON `/api/allIndices` | Live index levels and stats. | index name | Latest only. | 114 KB | yes |
| N18 | Arch `AUB_{...}_{DDMMYYYY}.csv` (list of securities for auction) | Securities taken to auction. | symbol | Daily. | small | listed in catalogue, not fetched |

### 4.3 Corporate actions

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| X4 | JSON `/api/corporates-corporateActions?index=equities&from_date=&to_date=` | Whole market for a window: dividends (interim, final, special) with per-share text, splits, bonus, demergers, buy-backs, rights, interest; ex-date, record date, face value, series. `subject` is free text. | symbol, ISIN | Back to 1995 (earlier probing); 2016 Q1 window returned 388 rows today. Ex-date is the effective date; **announcement date is not in the row**, so for backtests use the announcements feed (4.6). | 80 KB for two months | yes |
| N3-bc | Arch PR `bc` | Forward-looking split, bonus, face value changes with ex-date, plus debt interest. Dividends not seen in today's file. | symbol, series | Daily file. | in N3 | yes |

### 4.4 Results and financials

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| X1 | JSON `/api/corporates-financial-results?index=equities&period=Quarterly` (also `Annual`; optional `from_date`, `to_date`) | The index of filings: symbol, company, ISIN, period start and end, consolidated or standalone, audited or not, **filing time**, whether Ind-AS, **XBRL link**. No numbers. | symbol, ISIN | Windows of Feb 2016 and Feb 2020 returned 1,726 and 1,943 filings; **Aug 2026 returned 3 and Nov 2026 returned 1** (cause unknown; to be checked on a real runner). The undated call returned one old quarter (3,816 filings). `Annual` returned 29. Filing time gives point-in-time. | 2.9 MB for 3,816 | yes, with the caveat |
| N12 | Arch `corporate/xbrl/INDAS_*.xml` | One XBRL per filing. Quarterly (~20 KB): revenue, other income, expenses, finance costs, tax, profit before and after tax, profit attributable, basic and diluted EPS, face value, paid-up capital, whether audited. Annual (~63 KB): adds balance sheet (assets, borrowings, equity, current liabilities) and cash flow. Fetchable on `nsearchives.nseindia.in` and `.com` with a plain User-Agent. | symbol, `MSEISymbol`, `ScripCode` inside the XML | As old as the index (2016 or earlier); filing time from X1. | 20 to 63 KB a filing | yes (two files read) |
| N3-bm | Arch PR `bm`; JSON `/api/event-calendar?index=equities` (5 KB) | Board meetings and results due dates, with purpose. | symbol | Forward-looking only; daily files give the history of announced dates. | 4 KB; 5 KB | yes |
| B-res | BSE results (`api.bseindia.com`) | Blocked (403). | | | | yes (blocked) |
| W-ann | See 4.6 (announcements carry results outcomes and press releases). | | | | | |

### 4.5 Ownership and informed trading

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| X2 | JSON `/api/corporate-share-holdings-master?index=equities` (+`symbol=`, `from_date`, `to_date`) | Shareholding pattern filings: promoter and promoter-group %, public %, employee trusts, the filing's XBRL link, revision flags. | symbol, ISIN | 2018 window returned 7,247 rows (every quarter filed in 2018, with `revisedData`), broadcast time and system date give point-in-time. | 2.6 MB for 2,380 (latest per company) | yes |
| X3 | JSON `/api/corporate-pledgedata?index=equities` | Promoter holding, shares pledged, **% pledged**, collateral, quarter, broadcast time. Only companies with a pledge appear. | company name (no symbol in the row read) | Current; the 2018 dated call returned 0 rows (history not available from this feed). | 973 KB for 1,559 | yes |
| X14 | JSON `/api/corporate-sast-reg29?index=equities` (+dates) | SAST Regulation 29 substantial acquisitions and disposals: acquirer, company, shares before and after, % , mode, regulation, attachment zip. | symbol, company | 712 rows for Q1 2016; 278 for Nov 2026. Has a disclosure date. | 53 KB undated, 209 KB for a month | yes |
| X15 | JSON `/api/corporate-sast-reg31?index=equities` (pledge encumbrance disclosures) | Redirected (302) on this path. | | | | path not working |
| X16 | JSON `/api/corporates-pit?index=equities&from_date=&to_date=` | **Insider trading (PIT Regulation 7)**: person, category (director, promoter, designated person), buy and sell quantity and value, before and after holdings and %, mode (market, ESOP, off-market), derivatives, intimation date, **broadcast time**, XBRL link (~5 KB). | symbol | Q1 2026 returned 4,056 rows, Q1 2024 returned 4,630, Q1 2016 returned data. Aug 2026 and Nov 2026 windows returned 0 (cause unknown, see 4.4). | ~2.5 MB a quarter (estimate from row count) | yes |
| N10 | Arch `content/equities/bulk.csv`, `block.csv` | Bulk and block deals with client name, buy/sell, quantity, weighted price. | symbol | **Latest day only**: the daily file must be saved each day. A date-range deals endpoint was not found. | 14 KB, 3 KB | yes |
| N19 | Arch `content/nsccl/fao_participant_oi_{DDMMYYYY}.csv`, `fao_participant_vol_*.csv` | Client, DII, FII, Pro positions: index and stock futures long/short, index and stock options calls/puts long/short (contracts). | none (market level) | Works for 2017 and 2020. | 1 KB a day | yes |
| N20 | Arch `content/fo/fii_stats_{DD-Mon-YYYY}.xls` | FII derivatives statistics. | none | Day file works. | 9 KB | yes |
| X8 | JSON `/api/fiidiiTradeReact` | FII and DII cash buy, sell, net. | none | **Latest day only.** | 0.2 KB | yes |
| X17 | NSDL FPI reports (`fpi.nsdl.co.in`) | FPI flows by day, month. | none | Page loads (HTML); tables not parsed. | 59 KB page | page only |
| F7p | Mutual fund portfolios per stock | Which funds hold a stock: derived from 4.8 fund portfolios. | ISIN | Monthly. | | derived |

### 4.6 Announcements, events and credit ratings

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| X9 | JSON `/api/corporate-announcements?index=equities&from_date=&to_date=` (+`symbol=`, `subject=`, `index=sme`) | Whole-market filings feed: `an_dt` (disclosure time), subject (`desc`: Credit Rating, Outcome of Board Meeting, Bagging/Receiving of orders, Change in Management, Analyst Meet, Spurt in Volume, ESOP...), industry, summary text (`attchmntText`), PDF link, whether XBRL exists. | symbol, ISIN (`sm_isin`) | Windows of Jun 2010 (1,596) and Jan 2016 (1,309) returned data. **Disclosure time gives point-in-time.** The `subject` filter works (7.6 KB for Credit Rating on one day). | 624 KB per day; **13.7 MB for a month** | yes |
| N3-an | Arch PR `an` | One day's announcements as text lines (company, symbol, subject, text). Cheaper than X9 but without PDF links. | symbol | Daily file, back to 2012 at least. | ~300 KB a day | yes |
| B2 | Arch `https://www.bseindia.com/data/xml/announcements.xml` (RSS) | All recent BSE announcements: title with scrip code, PDF link, time. | scrip code | Recent days only; archive it daily. | 1.8 MB (~7,300 items) | yes |
| B4 | `https://www.bseindia.com/data/xml/notices.xml` | BSE exchange notices. | | Recent. | 1.4 KB | yes |
| X10 | JSON `/api/corporate-credit-rating?index=equities` | **Credit ratings**: issuer, ISIN of the rated instrument, agency, rating, action (reaffirm, upgrade, downgrade), outlook, earlier rating and agency, date of rating, broadcast time. 225 rows now. | ISIN, issuer name (`Symbol` often "NOTLISTED") | Current window; depth not measured. The dated variant path returned a 302. Credit rating announcements in X9 give a deeper history. | 256 KB | yes |
| X18 | JSON `/api/corporate-voting-results?index=equities` | Shareholder meeting voting results. | symbol | Recent. | 55 KB | yes |
| X11 | JSON `/api/circulars?from_date=&to_date=` | Exchange circulars (index changes, surveillance, segment rules). | none | Month window works. | 60 KB a month | yes |

### 4.7 Derivatives (F&O)

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| N13 | Arch UDiFF `content/fo/BhavCopy_NSE_FO_0_0_0_{YYYYMMDD}_F_0000.csv.zip` | Every future and option contract: expiry, strike, option type, OHLC, settle price, underlying price, **open interest and change**, volume, value, trades, lot size. 37,000 rows. | symbol, ISIN column present but empty in the row read | From 2024-01-02; legacy `content/historical/DERIVATIVES/{YYYY}/{MON}/fo{DD}{MON}{YYYY}bhav.csv.zip` works for 2012-01-03 and 29 Dec 2023. | 1.2 to 1.7 MB a day | yes |
| N21 | Arch `archives/nsccl/sett/FOSett_prce_{DDMMYYYY}.csv`; `archives/nsccl/volt/FOVOLT_{DDMMYYYY}.csv` | Daily settlement prices; F&O volatility. | symbol | Daily. | 41 KB (FOVOLT) | FOVOLT yes; FOSett listed, not fetched |
| N19 | Participant OI (see 4.5) | | | | | |
| X19 | JSON `/api/option-chain-contract-info?symbol=`; `/api/live-analysis-oi-spurts-underlyings` | Expiry list per underlying; OI spurts. The option chain itself is per symbol and live. | symbol | Live. | 0.7 KB; 47 KB | yes |
| N22 | MWPL / combined OI files | Candidate paths 404. | | | | not found |
| | Currency, commodity, interest-rate derivatives bhavcopies | Listed in the NSE catalogue (`archives/cd/bhav/...`, `content/com/...`, `archives/ird/bhav/...`). | | UDiFF. | | catalogue only |

### 4.8 News

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| W1 | Publisher RSS: Economic Times markets, Mint markets, Business Standard markets, BusinessLine markets, Moneycontrol market reports (NDTV Profit not re-tested) | Title, link, time, usually image. Plain User-Agent. | none (match by name) | Latest 15 to 60 items only: archive daily for history. | 5 to 55 KB each | yes (5) |
| W2 | Google News RSS `news.google.com/rss/search?q=...+when:1d` | ~30 items a query; redirect links. Google's terms not read. | none | `when:` window up to the query limit; no archive. | ~118 KB a query | yes (fetch only) |
| W3 | Company filings | See 4.6. The highest-weight news. | | | | |

### 4.9 Mutual funds

AMFI `portal.amfiindia.com` files are stable download endpoints; `www.amfiindia.com/api/*` is the site's own API (can change; needs `Referer` for TER).

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| F1 | Arch `portal.amfiindia.com/spages/NAVAll.txt` | Latest NAV for every active scheme (14,486 lines): code, ISIN payout/growth, ISIN reinvestment, name, plan, option, NAV, date; AMC and category as header lines. | AMFI code, ISINs | Latest day only: archive daily. | 1.5 MB | yes |
| F2 | Arch `.../DownloadNAVHistoryReport_Po.aspx?frmdt=&todt=` | NAV history for **all schemes in one file**. | AMFI code, ISINs | 30 days = 23 MB; 90 days = 71 MB; 11 months returned a 302; one old window returned an empty page. Back to 2006 (earlier notes). | up to 71 MB | yes |
| F3 | Arch `.../DownloadSchemeData_Po.aspx?mf=0` | Scheme master: AMC, code, name, type, category, NAV name, minimum amount, launch date, closure date, ISINs. | AMFI code, ISINs | Current (closed schemes included). | 4.1 MB | yes |
| F4 | `www.amfiindia.com/api/populate-te-rdata-revised?MF_ID=All&Month=MM-YYYY&strCat=-1&strType=-1&excel=true` (Referer `https://www.amfiindia.com/ter-of-mf-schemes`) | **TER for every scheme**, regular and direct (xlsx; columns not parsed). Without `excel=true`: 10 rows. | scheme name (code not confirmed) | Nov, Oct and Sep 2026 each downloaded; older months not tried. | 4.4 MB a month | yes (download) |
| F5 | `www.amfiindia.com/api/average-aum-schemewise?strType=Categorywise&fyId=&periodId=&MF_ID=0` | Average AUM by scheme (quarterly, excluding and including fund-of-funds). | AMFI code, scheme name | `fyId` lists years back to at least 2019. | 2.1 MB a quarter | yes |
| F8 | `www.amfiindia.com/api/risk-parameter-data-revised?date=01-Oct-2026&strCatId=17` | Per scheme: AUM, stress-test result, concentration, **portfolio vs benchmark volatility and beta, trailing P/E vs benchmark P/E**, turnover, liquidity. The benchmark index name is not in the part read. | AMFI-internal `SchemeID`, `Cat_ID`, name | A dated month; per category call. | 25 KB per category (about 30 categories, estimate) | yes (one category) |
| F6 | `api.mfapi.in/mf/{code}`, `/mf/latest` | Community mirror: full NAV history per scheme in one call; meta (fund house, category, ISINs). `/mf/latest` is 11 MB. No stated terms or SLA. | AMFI code, ISINs | Full history (e.g. from 2013 or 2006 per scheme). | per scheme ~100 KB; 11 MB all latest | yes |
| F9 | Fund house portfolio files (monthly, Excel or CSV, ~40 formats) | Holdings per scheme with ISIN, quantity, value, % of NAV. No consolidated free source; AMFI does not publish it. | ISIN, scheme name | Monthly; houses keep a few months or years. | ~1 to 5 MB a house a month | not tested |
| F10 | AMFI monthly data (category flows, folios) | HTML/xlsx pages at `amfiindia.com/research-information/amfi-monthly`. | | | | not tested |
| | Fund manager name; fund benchmark name; exit load; riskometer | No free bulk file found. Fund house factsheets only. | | | | gap |

### 4.10 Bonds, rates, FX, other

| ID | Source | Data | Identifiers | History / PIT | Size | Tested |
|---|---|---|---|---|---|---|
| O1 | Frankfurter `api.frankfurter.dev/v1/latest?base=USD&symbols=INR` and `/v1/{start}..{end}` | USD/INR (ECB reference), weekdays, no key. | currency | Range endpoint, years. | 0.4 KB | yes |
| N23 | Arch `archives/debt/cbm/cbm_trd{YYYYMMDD}.csv`; `content/debt/Corporate_bond_report_{DD-Mon-YYYY}.csv`; PR `corpbond` | Corporate bond trades and security master. | ISIN | Daily. | 53 KB | yes |
| O4 | SEC EDGAR `data.sec.gov` | Filings and XBRL for US companies; 200 with a descriptive User-Agent, 403 with a generic one. **No prices.** | CIK | Decades. | 165 KB per company | yes |
| O2 | Yahoo chart / yfinance | 429 from this IP on both hosts. yfinance multi-ticker download is a thread pool of per-ticker calls, not a bulk endpoint. Terms: personal use. | Yahoo ticker | | | blocked |
| O3 | Stooq | JavaScript proof-of-work page. | | | | blocked |
| O5 | Alpha Vantage | `demo` key answered; a real key is a new secret and the free tier is a few dozen calls a day. | | | | demo only |

### 4.11 The owner's own broker (read-only)
Kite Connect Personal: holdings, positions, the day's trades, mutual fund holdings, funds. Not tested (needs the owner's login). Earlier project notes say Personal has no market data or history; not re-checked.

## 5. Overlaps for cross-checking and joins

| Fact | Source A | Source B | Join |
|---|---|---|---|
| Close, volume, previous close (NSE) | N1 | N2, N3 `pd`, N3 `mcap` close | symbol |
| Delivery quantity and % | N1 | N16 (MTO) | symbol + series |
| Prices, BSE vs NSE | B1 | N2 | ISIN |
| 52-week range | N5 | computed from R1 | symbol |
| Market cap | N3 `mcap` | computed price x issue size (N8 face value, X4 splits) | symbol |
| Index close, change | N4 | N3 `pd` index rows, X13 | index name |
| Promoter % | X2 | shareholding XBRL (via link), N3? (no) | symbol, ISIN |
| Pledge % | X3 | shareholding XBRL | company name, ISIN |
| Results due | N3 `bm` | X5 event calendar, announcements `Outcome of Board Meeting` | symbol |
| Results numbers | N12 XBRL | none free (BSE blocked) | symbol |
| Split, bonus | X4 | N3 `bc`, price discontinuities in R1 | symbol, ex-date |
| Dividend | X4 | announcements (X9) text | symbol |
| Credit rating | X10 | X9 `Credit Rating` announcements | ISIN, symbol |
| Insider/SAST | X16, X14 | X9 announcements (e.g. Trading Window, Acquisition) | symbol |
| Fund NAV | F1, F2 | F6 | AMFI code |
| Fund AUM | F5 | F8 | scheme name |
| BSE listings | B1 | B2 announcements | scrip code |

## 6. Point-in-time and backtest notes

- **Prices (R1, N1, B1, N2l):** deep and point-in-time by file date; delisted names present; prices unadjusted, so adjustment needs the X4 ratios.
- **Corporate actions (X4):** ex-date only, no announcement time. The announcement feed gives the disclosure moment.
- **Results (X1, N12):** filing time per filing; revisions overwrite? (not checked).
- **Shareholding (X2):** broadcast time and a revision flag per record; the dated call returns all revisions.
- **Index membership (N9):** **current only**; no free history found. Use circulars (X11) or approximate from rank by market cap (N3 `mcap`, daily).
- **Pledge (X3), bulk/block (N10), NAVAll (F1), FII/DII cash (X8), surveillance lists (X7), ban list:** latest only. **Start archiving them daily** or lose the history.
- **Insider (X16), SAST (X14), announcements (X9):** dated and deep.
- **F&O (N13):** deep (2012 onward legacy, 2024 onward UDiFF).
- **Funds:** NAV history to 2006 (F2/F6); TER and AUM by month and quarter; portfolios monthly; fund category and benchmark are current only.
- **Universe lists (N8, N9):** current only; the point-in-time universe has to be rebuilt from historical bhavcopies.

## 7. Proposed pull plan and size

**Daily after the NSE and BSE files appear (about 19:30 IST), all bulk archive files:**
N1 (0.4 MB), N2 (0.2), N3 PR (0.7), N4 (0.02), N5 (0.3), N6 (0.3), N16 MTO (0.1), N13 F&O bhavcopy (1.2 to 1.7), N19 participant OI (0.001), N10 bulk and block (0.02), N7 band and list files, B1 BSE bhavcopy (0.9), B2 BSE announcements (1.8, archive it), N15 ban list. **About 7 to 8 MB a day, 15 files, no per-stock calls.**

**Daily JSON (grey), one call each:** X9 announcements for the day (0.6 MB), X16 insider trades for the day, X14 SAST for the day, X10 credit ratings (0.26 MB), X3 pledges (1 MB), X8 FII/DII, X7 surveillance. About 8 calls, ~3 MB.

**Weekly or on change:** X2 shareholding master (2.6 MB, new filings appear in the quarter-end rush), X1 results index (2.9 MB), X4 corporate actions window (0.1 MB), X12 IPO and QIP, N8/N9 lists (0.3 MB), N14 lot sizes.

**Per filing, event driven:** N12 XBRL (about 4,300 quarterly filings a quarter market-wide, ~15 to 60 a day outside results season, up to ~400 on a peak day; about 4,000 annual filings a year at 63 KB). First fill of five quarters for a scoped set of ~900 stocks: ~4,500 files, ~90 MB; whole market ~21,500 files, ~430 MB.

**Funds:** F1 daily (1.5 MB); F3 monthly (4 MB); F4 monthly (4.4 MB); F5 quarterly (2 MB); F8 monthly (about 30 calls, ~0.8 MB); F2 for the one-time backfill (20 windows x 71 MB = 1.4 GB) or F6 per fund (~900 x ~100 KB = 90 MB); F9 per fund house monthly (~10 files, ~30 MB).

**News:** W1 5 feeds, B2, N3 `an`: 7 calls per refresh (~2 MB). W2 only for named stocks.

**History bootstrap:** R1 parquet (126 MB for ten NSE years), legacy F&O bhavcopies (~0.3 to 0.7 MB a day), N4 back to 2016 (18 KB a day), N5/N6/N16 as far back as they exist.

**Per-stock calls that remain unavoidable:** XBRL filings (above), optional insider XBRL (~5 KB each; the JSON already has the figures, so skip), per-AMC fund files (~10 a month), per-fund NAV history for the backfill (~900 once), US prices (fewer than 10 if any source is accepted), optional per-stock Google News queries (tens). Everything else is zero per-stock calls.

## 8. Gaps, and Python versus TypeScript

**Nothing free found for:** industry for ~2,500 stocks outside Nifty Total Market; BSE-only companies' results, shareholding, pledge, insider and corporate-action data (BSE API 403); index membership history; bulk/block deal history (latest day only); FII/DII cash history; pledge history; free keyless US prices; fund manager, benchmark name, exit load and riskometer in bulk; a consolidated fund-portfolio file; analyst estimates; live quotes; credit ratings from the agencies themselves beyond what issuers file with the exchange (agency sites not tested).

**Language:** every source is HTTP + CSV, zip, JSON, XML or xlsx, readable in TypeScript or Python. **yfinance is not needed** (blocked here and not a bulk endpoint). **duckdb is not needed** for sources; it is a convenient parquet/SQL reader (a pure-JS parquet reader exists for TypeScript). Python stays for the model Jobs (numpy walk-forward in `py/stockpilot/mechanical/`) and for PDF reading (`pypdf`). An xlsx reader is needed for TER and fund house files (the repo already has a stdlib one in `py/stockpilot/trades/xlsx.py`). Jobs run on GitHub Actions, so a Worker's lack of Python is not a constraint.

## 9. Open decisions for the owner

1. **Allow NSE's JSON API** (about 8 calls a day plus a weekly set, one polite session, no proxies) under the grey clause? Without it there is no free route to results (so no fundamentals), shareholding, pledge, insider, SAST, credit ratings, dividends or announcements with disclosure times. Strict alternative: archives only (prices, delivery, F&O, indices, market cap, announcement text from PR `an`, board meetings, split and bonus headlines).
2. **Fundamentals breadth:** about 900 scoped stocks (~5,400 files first fill) or the whole market (~25,000 files)?
3. **Archive the latest-only feeds daily** (pledge, bulk/block, FII/DII, surveillance, NAVAll, BSE announcements, RSS) starting now, since history cannot be fetched later?
4. **BSE-only companies:** accept "no data" beyond prices and announcements, or look for another route?
5. **US prices:** best-effort Yahoo, statement values, or a free key (a new secret, ask)?
6. **Index membership history:** accept current-only lists, or reconstruct from circulars?
7. **Fund portfolios:** how many fund houses by hand (format drift)?
8. **Drop yfinance and duckdb** from the requirements for the data side?
9. **Check on a real runner** why dated JSON windows for Aug and Nov 2026 return 0 to 3 rows while 2016 to 2026-Q1 windows return thousands, before relying on them.

## 10. What was not verified

- The cause of the empty recent windows (X1, X16); revisions in X1; whether the 90-day AMFI window can be exceeded.
- BSE terms; Google News and Yahoo terms; agency credit-rating sites; Kite fields.
- Parquet column layout of R1; TER xlsx column layout; per-AMC files; sectoral index lists beyond those fetched; AMFI monthly data.
- Per-host rate limits (none published).
- Whether GitHub Actions runner IPs are treated like this sandbox by Akamai.

## Appendix: fields the five screens and the calls use today (short)

- **Today:** call line, money left, market row, per-stock name/sector/spark/price/previous close/chance/held/change, news touching holdings, as-of and stale-held.
- **Holdings:** owner holdings (Kite, documents), per-holding price/previous close/call, outside-India holdings (US price, FX), plan mix, tax inputs (31 Jan 2018 close, actions), XIRR vs Nifty, risk (sector, beta), dividend calendar.
- **Watchlist:** per item name/sector/spark/price/added close/call/change; funds' NAV.
- **Market:** Nifty close/previous close/200-day trend, breadth among the largest stocks, index P/E and value band, news items and per-stock impact, lists (Top 10, Just missed, Has our view, Falling, Busy today).
- **Stock page:** entry and ISIN, last OHLCV and history, adjusted chart with 2- and 10-month averages, facts (P/E, sector P/E, P/B, dividend yield, market cap, growth, ROE, ROCE, D/E, promoter %, pledge %, similar stocks), the call and levels, news, owner trades.
- **Calls:** nine years of close/volume/value for every stock and the Nifty; momentum, 52-week distance, volatility, trend, liquidity, regime, quality, sector value, earnings growth, delivery %; ATR and swing levels; ten-year sales and profit; falls of 20%; ownership; results dates; bulk/block deals; ASM/GSM flag; news items; for funds: NAV history, TER, AUM, category peers.
