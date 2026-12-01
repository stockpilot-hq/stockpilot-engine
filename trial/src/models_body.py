"""Security master, model tables (parquet), two methods, red flags, cross-checks."""
import glob, gzip, io, json, os, re, sys, zipfile, datetime as dt
import time
import numpy as np
import pandas as pd
from tlib import Fetcher

inp, out = sys.argv[1], sys.argv[2]
T0 = time.time(); TM = {}
def mark(k):
    TM[k] = round(time.time() - T0, 1)
os.makedirs(f"{out}/tables", exist_ok=True)
S = {}  # summary

def find(pat):
    return sorted(glob.glob(f"{inp}/**/{pat}", recursive=True))
def rd(path):
    b = open(path, "rb").read()
    return gzip.decompress(b) if path.endswith(".gz") else b
def csv_(path, **kw):
    df = pd.read_csv(io.BytesIO(rd(path)), skipinitialspace=True, **kw)
    df.columns = [str(c).strip() for c in df.columns]
    return df
def load_json(pat):
    ps = find(pat)
    return json.loads(rd(ps[0])) if ps else None
def num(s): return pd.to_numeric(s, errors="coerce")
def dtp(s, fmt): return pd.to_datetime(s, format=fmt, errors="coerce")

uni = pd.read_csv(find("universe.csv")[0])
prices = pd.read_parquet(find("prices_raw.parquet")[0])
latest = prices["date"].max()
S["latest_day"] = str(latest.date())

# ---------------- security master ----------------
eq = csv_(find("N8/EQUITY_L.csv.gz")[0])
sm = eq.rename(columns={"SYMBOL": "symbol", "NAME OF COMPANY": "name", "SERIES": "series", "ISIN NUMBER": "isin", "FACE VALUE": "face_value", "DATE OF LISTING": "listing_date"})[["symbol", "name", "series", "isin", "face_value", "listing_date"]]
sm["exchange_nse"] = True
b1p = find("N*/../B1/bse_bhav.csv.gz") or find("B1/bse_bhav.csv.gz")
b1 = csv_(b1p[0]) if b1p else None
if b1 is not None:
    b1s = b1.rename(columns={"FinInstrmId": "bse_code", "ISIN": "isin", "TckrSymb": "bse_ticker", "SctySrs": "bse_group", "FinInstrmNm": "bse_name"})
    b1s = b1s[["bse_code", "isin", "bse_ticker", "bse_group", "bse_name"]].drop_duplicates("isin")
    sm = sm.merge(b1s, on="isin", how="left")
sm["yahoo_nse"] = sm["symbol"] + ".NS"
sm["yahoo_bse"] = sm["bse_code"].map(lambda x: f"{int(x)}.BO" if pd.notna(x) else None) if "bse_code" in sm else None
# ---------------- AMFI NAVAll ----------------
navall_p = find("F1/NAVAll.txt.gz")
funds = []
if navall_p:
    cat = amc = None; header = None
    for line in rd(navall_p[0]).decode("utf8", "replace").splitlines():
        line = line.strip()
        if not line: continue
        if ";" not in line:
            if line.lower().startswith(("open ended", "close ended", "interval")): cat = line
            else: amc = line
            continue
        parts = line.split(";")
        if parts[0].lower().startswith("scheme code"): header = [h.strip() for h in parts]; continue
        funds.append(dict(zip(header, parts)) | {"category_raw": cat, "amc": amc})
fm = pd.DataFrame(funds)
S["navall_columns"] = list(fm.columns)
isin_cols = [c for c in fm.columns if c.startswith("ISIN")]
fm["amfi_code"] = fm["Scheme Code"]
fm["nav"] = num(fm["Net Asset Value"]); fm["nav_date"] = dtp(fm["Date"], "%d-%b-%Y")
fm["isin_main"] = fm[isin_cols[0]].where(fm[isin_cols[0]].str.startswith("IN", na=False))
name = fm["Scheme Name"].str.lower()
pl_ = fm["Plan"].fillna("").str.lower() if "Plan" in fm else name
op_ = fm["Option"].fillna("").str.lower() if "Option" in fm else name
fm["plan"] = np.where(pl_.str.contains("direct") | name.str.contains("direct"), "direct", np.where(pl_.str.contains("regular") | name.str.contains("regular"), "regular", "other"))
fm["option"] = np.where(op_.str.contains("growth") | name.str.contains("growth"), "growth", np.where(op_.str.contains("idcw|dividend|payout|reinvest") | name.str.contains("idcw|dividend"), "idcw", "other"))
S["plan_raw_values"] = fm["Plan"].value_counts().head(6).to_dict() if "Plan" in fm else None
S["option_raw_values"] = fm["Option"].value_counts().head(6).to_dict() if "Option" in fm else None
fm["category"] = fm["category_raw"].str.extract(r"\((.*)\)")[0]
amfi_isins = set(fm["isin_main"].dropna()) | set(fm[isin_cols[1]].dropna()) if len(isin_cols) > 1 else set(fm["isin_main"].dropna())
sm["amfi_code"] = sm["isin"].map(fm.drop_duplicates("isin_main").set_index("isin_main")["amfi_code"])
sm.to_parquet(f"{out}/tables/security_master.parquet", index=False)
u = uni.merge(sm.drop(columns=["name"]), on=["symbol", "isin"], how="left")
S["master"] = dict(
    nse_listed=len(sm), universe=len(uni), universe_isin=int(uni["isin"].notna().sum()),
    universe_with_bse_code=int(u["bse_code"].notna().sum()) if "bse_code" in u else 0,
    universe_with_amfi_code=int(u["amfi_code"].notna().sum()), nse_with_bse_code=int(sm["bse_code"].notna().sum()) if "bse_code" in sm else 0,
    etf_like_isins=int(sm["isin"].str.startswith("INF", na=False).sum()), amfi_schemes=len(fm),
    amfi_codes_unique=int(fm.amfi_code.nunique()), amfi_isin_missing=int(fm.isin_main.isna().sum()),
    universe_symbols_not_in_equity_l=int((~uni.symbol.isin(sm.symbol)).sum()))
# symbols in bhavcopy but absent from EQUITY_L (renamed/delisted/SME)
lastday = prices[(prices.date == latest) & (prices.series == "EQ")]
S["master"]["bhav_eq_symbols_latest"] = int(lastday.symbol.nunique())
S["master"]["bhav_eq_not_in_equity_l"] = sorted(set(lastday.symbol) - set(sm.symbol))[:15]
# index list vs master
n500 = csv_(find("N9/nifty500.csv.gz")[0])
S["master"]["nifty500_in_my_top500"] = int(n500["Symbol"].isin(uni.symbol).sum())
S["master"]["nifty500_isin_matches_equity_l"] = int((n500.merge(sm, left_on="Symbol", right_on="symbol")["ISIN Code"] == n500.merge(sm, left_on="Symbol", right_on="symbol")["isin"]).sum())
tm = csv_(find("N9/totalmarket.csv.gz")[0]); uni["industry"] = uni.symbol.map(tm.drop_duplicates("Symbol").set_index("Symbol")["Industry"])
S["master"]["universe_with_industry_from_total_market"] = int(uni.industry.notna().sum())
# ---------------- UDiFF vs BSE ----------------
x2 = find("N2/udiff.zip")
if x2 and b1 is not None:
    z = zipfile.ZipFile(x2[0]); ud = pd.read_csv(z.open(z.namelist()[0]), skipinitialspace=True)
    S["udiff_columns"] = list(ud.columns)[:30]
    ud = ud[ud["SctySrs"].isin(["EQ", "BE", "BZ"])] if "SctySrs" in ud else ud
    mm = ud.merge(sm[["symbol", "isin"]], left_on="TckrSymb", right_on="symbol", how="inner")
    S["master"]["udiff_isin_differs_from_equity_l"] = int((mm["ISIN"] != mm["isin"]).sum()); S["master"]["udiff_rows_joined"] = len(mm)
    nse = ud[["ISIN", "TckrSymb", "ClsPric"]].rename(columns={"ClsPric": "nse_close"}).drop_duplicates("ISIN")
    bse = b1[b1["SctySrs"].isin(["A", "B", "T", "X", "XT", "Z", "M", "MT", "P", "R", "F", "IF", "IT", "W"]) if "SctySrs" in b1 else slice(None)][["ISIN", "FinInstrmId", "TckrSymb", "ClsPric"]].rename(columns={"ClsPric": "bse_close", "TckrSymb": "bse_tick"}).drop_duplicates("ISIN")
    m = nse.merge(bse, on="ISIN"); m["diff_pct"] = (m.bse_close / m.nse_close - 1) * 100
    S["nse_vs_bse"] = dict(dual_listed=len(m), within_0_5pct=int((m.diff_pct.abs() <= 0.5).sum()), within_1pct=int((m.diff_pct.abs() <= 1).sum()), over_5pct=int((m.diff_pct.abs() > 5).sum()),
                           worst=m.reindex(m.diff_pct.abs().sort_values(ascending=False).index).head(8)[["TckrSymb", "nse_close", "bse_close", "diff_pct"]].round(2).to_dict("records"),
                           nse_only_isin=int((~nse.ISIN.isin(bse.ISIN)).sum()), bse_only_isin=int((~bse.ISIN.isin(nse.ISIN)).sum()))
    S["master"]["bse_ticker_equals_nse_symbol_share"] = round(float((m.TckrSymb == m.bse_tick).mean()), 3)
    extra = ud[~ud["TckrSymb"].isin(sm["symbol"])][["TckrSymb", "ISIN", "FinInstrmNm", "SctySrs"]].rename(columns={"TckrSymb": "symbol", "ISIN": "isin", "FinInstrmNm": "name", "SctySrs": "series"}).drop_duplicates("symbol")
    extra["exchange_nse"] = True; extra["source"] = "udiff"
    sm = pd.concat([sm, extra], ignore_index=True)
    sm["amfi_code"] = sm["isin"].map(fm.drop_duplicates("isin_main").set_index("isin_main")["amfi_code"])
    sm.to_parquet(f"{out}/tables/security_master.parquet", index=False)
    S["master"]["added_from_udiff_not_in_equity_l"] = len(extra); S["master"]["etf_or_fund_units_with_amfi_code"] = int(sm.amfi_code.notna().sum()); S["master"]["master_rows"] = len(sm)
    uidx = set(uni["isin"].dropna())
    mu = m[m.ISIN.isin(uidx)]
    S["nse_vs_bse"]["universe_dual_listed"] = len(mu); S["nse_vs_bse"]["universe_within_0_5pct"] = int((mu.diff_pct.abs() <= 0.5).sum()); S["nse_vs_bse"]["universe_over_2pct"] = int((mu.diff_pct.abs() > 2).sum())
    S["nse_vs_bse"]["universe_worst"] = mu.reindex(mu.diff_pct.abs().sort_values(ascending=False).index).head(5)[["TckrSymb", "nse_close", "bse_close", "diff_pct"]].round(2).to_dict("records")
# ---------------- PR mcap vs computed ----------------
mc = find("N3/*/mcap*")
S["mcap_files"] = len(mc)
mcap_chk = None
prz = find("N3/PR.zip.gz") or find("N3/PR.zip")
if prz:
    z = zipfile.ZipFile(io.BytesIO(rd(prz[0])))
    S["pr_members"] = {i.filename: i.file_size for i in z.infolist()}
    mn = [n for n in z.namelist() if n.lower().startswith("mcap")]
    if mn:
        mdf = pd.read_csv(z.open(mn[0]), skipinitialspace=True); mdf.columns = [c.strip() for c in mdf.columns]
        S["mcap_columns"] = list(mdf.columns)
        cs = {c.lower(): c for c in mdf.columns}
        symc = next((cs[c] for c in cs if c.startswith("symbol")), None)
        capc = next((cs[c] for c in cs if "market cap" in c), None)
        issc = next((cs[c] for c in cs if "issue" in c and "size" in c), None) or next((cs[c] for c in cs if "issue" in c), None)
        clsc = next((cs[c] for c in cs if "close" in c), None)
        if symc and capc and issc:
            mdf = mdf.rename(columns={symc: "symbol"}); 
            lp = lastday.set_index("symbol")["close"]
            mdf["bhav_close"] = mdf["symbol"].map(lp)
            mdf["computed"] = num(mdf[issc]) * mdf["bhav_close"]
            mdf["listed"] = num(mdf[capc])
            ok = mdf.dropna(subset=["computed", "listed"]); ok = ok[ok.listed > 0]
            ratio = ok.computed / ok.listed
            # unit may be Rs or Rs crore/lakh: report median ratio and spread around it
            med = float(ratio.median()); rel = (ratio / med - 1).abs()
            mcap_chk = dict(rows=len(mdf), compared=len(ok), median_ratio_computed_over_listed=round(med, 4), within_1pct=int((rel <= 0.01).sum()), over_5pct=int((rel > 0.05).sum()),
                            examples=ok.assign(rel=rel).sort_values("rel", ascending=False).head(6)[["symbol", "computed", "listed"]].to_dict("records"), cols=dict(issue=issc, cap=capc, close=clsc))
S["mcap_check"] = mcap_chk

mark("master_done")
# ---------------- corporate actions ----------------
ca = []
for p in find("X4/*.json.gz"):
    j = json.loads(rd(p))
    if isinstance(j, list): ca += j
ca = pd.DataFrame(ca)
if len(ca):
    ca = ca.drop_duplicates()
    ca["ex_date"] = dtp(ca["exDate"], "%d-%b-%Y"); ca["record_date"] = dtp(ca["recDate"], "%d-%b-%Y")
    sj = ca["subject"].fillna("")
    def kind(s):
        l = s.lower()
        if "split" in l or "sub-division" in l or "sub division" in l: return "split"
        if "bonus" in l: return "bonus"
        if "dividend" in l: return "dividend"
        if "rights" in l: return "rights"
        if "buy" in l and "back" in l: return "buyback"
        if "demerger" in l or "spin" in l or "arrangement" in l: return "demerger"
        return "other"
    ca["kind"] = sj.map(kind)
    def factor(row):
        s = row["subject"] or ""
        if row["kind"] == "split":
            m = re.search(r"from\s*(?:rs\.?|re\.?|inr)?\s*([\d.]+).*?to\s*(?:rs\.?|re\.?|inr)?\s*([\d.]+)", s, re.I)
            if m and float(m.group(2)) > 0: return float(m.group(1)) / float(m.group(2))
        if row["kind"] == "bonus":
            m = re.search(r"(\d+)\s*:\s*(\d+)", s)
            if m and float(m.group(2)) > 0: return (float(m.group(1)) + float(m.group(2))) / float(m.group(2))
        return np.nan
    ca["factor"] = ca.apply(factor, axis=1)
    ca["dividend_per_share"] = np.where(ca.kind == "dividend", sj.str.extract(r"(?:rs\.?|re\.?|inr)\s*([\d.]+)", flags=re.I)[0].astype(float), np.nan)
    ca["announced_ts"] = pd.to_datetime(ca.get("caBroadcastDate"), errors="coerce")
    cat = ca[["symbol", "isin", "ex_date", "record_date", "kind", "factor", "dividend_per_share", "subject", "series", "faceVal", "announced_ts"]].rename(columns={"faceVal": "face_value"})
    cat.to_parquet(f"{out}/tables/corporate_actions.parquet", index=False)
    S["corporate_actions"] = dict(rows=len(cat), by_kind=cat.kind.value_counts().to_dict(), split_bonus_no_factor=int(((cat.kind.isin(["split", "bonus"])) & cat.factor.isna()).sum()),
                                  announced_ts_filled=int(cat.announced_ts.notna().sum()), ex_min=str(cat.ex_date.min().date()), ex_max=str(cat.ex_date.max().date()),
                                  unparsed_split_examples=cat[(cat.kind.isin(["split", "bonus"])) & cat.factor.isna()].subject.head(5).tolist())
else:
    cat = pd.DataFrame(columns=["symbol", "ex_date", "kind", "factor"])

# ---------------- fundamentals (XBRL) ----------------
from lxml import etree
idxrows = []
for p in find("xbrl-index-*.json"): idxrows += json.load(open(p))
idx = pd.DataFrame(idxrows)
FIELDS = {"RevenueFromOperations": "revenue", "OtherIncome": "other_income", "Expenses": "expenses", "FinanceCosts": "finance_costs", "ProfitBeforeTax": "pbt",
          "TaxExpense": "tax", "ProfitLossForPeriod": "pat", "ProfitOrLossAttributableToOwnersOfParent": "pat_owners", "PaidUpValueOfEquityShareCapital": "paid_up", "FaceValueOfEquityShareCapital": "face_value",
          "Assets": "assets", "Borrowings": "borrowings", "Equity": "equity", "CurrentLiabilities": "current_liab"}
def parse_xbrl(b, to_date):
    root = etree.fromstring(b)
    ctx = {}
    for c in root.iter("{http://www.xbrl.org/2003/instance}context"):
        if c.find(".//{http://www.xbrl.org/2003/instance}segment") is not None: continue
        cid = c.get("id"); sd = c.findtext(".//{http://www.xbrl.org/2003/instance}startDate"); ed = c.findtext(".//{http://www.xbrl.org/2003/instance}endDate") or c.findtext(".//{http://www.xbrl.org/2003/instance}instant")
        ctx[cid] = (sd, ed)
    vals = {}
    for el in root.iter():
        if not isinstance(el.tag, str) or el.text is None: continue
        ln = etree.QName(el).localname; cr = el.get("contextRef")
        if cr not in ctx: continue
        sd, ed = ctx[cr]
        if ed != to_date: continue
        key = FIELDS.get(ln)
        if key is None and "EarningsLossPerShare" in ln and "Basic" in ln and "eps_basic" not in vals: key = "eps_basic"
        if key is None and "EarningsLossPerShare" in ln and "Diluted" in ln and "eps_diluted" not in vals: key = "eps_diluted"
        if key is None: continue
        try: v = float(el.text)
        except ValueError: continue
        if sd and key not in ("assets", "borrowings", "equity", "current_liab", "paid_up", "face_value"):
            days = (dt.date.fromisoformat(ed) - dt.date.fromisoformat(sd)).days
            if key.startswith("eps") or key in ("revenue", "pat", "pbt"): vals.setdefault(key + "_days", days)
        vals.setdefault(key, v)
    return vals
fund_rows = []; parse_fail = 0; xml_n = 0
if len(idx):
    for r in idx.itertuples():
        to_iso = dt.datetime.strptime(r.toDate, "%d-%b-%Y").date().isoformat()
        ps = find(f"N12/{r.symbol}_{r.per}_{r.toDate}.xml.gz")
        if not ps: continue
        xml_n += 1
        try: v = parse_xbrl(rd(ps[0]), to_iso)
        except Exception as e: parse_fail += 1; continue
        fund_rows.append(dict(symbol=r.symbol, isin=r.isin, period_end=pd.Timestamp(to_iso), period_type=r.per, consolidated=r.cons == "Consolidated", audited=r.audited,
                              announced_ts=pd.to_datetime(r.filed, format="%d-%b-%Y %H:%M:%S", errors="coerce")) | v)
fu = pd.DataFrame(fund_rows)
if len(fu):
    fu.to_parquet(f"{out}/tables/fundamentals.parquet", index=False)
    S["fundamentals"] = dict(index_rows=len(idx), xml_found=xml_n, parsed=len(fu), parse_fail=parse_fail, symbols=int(fu.symbol.nunique()),
                             eps_basic_filled=int(fu.get("eps_basic", pd.Series(dtype=float)).notna().sum()), revenue_filled=int(fu.get("revenue", pd.Series(dtype=float)).notna().sum()), pat_filled=int(fu.get("pat", pd.Series(dtype=float)).notna().sum()),
                             latest_period_end=str(fu.period_end.max().date()), period_end_counts=fu[fu.period_type == "Quarterly"].period_end.dt.strftime("%Y-%m").value_counts().sort_index().tail(8).to_dict(),
                             announced_ts_filled=int(fu.announced_ts.notna().sum()), columns=list(fu.columns))
else:
    S["fundamentals"] = dict(index_rows=len(idx), xml_found=xml_n, parsed=0)

# ---------------- shareholding + pledge ----------------
sh = []
for p in find("X2/*.json.gz"):
    j = json.loads(rd(p))
    if isinstance(j, list): sh += j
shd = pd.DataFrame(sh)
if len(shd):
    shd = shd.drop_duplicates(["symbol", "date", "recordId"] if "recordId" in shd else None)
    shd = shd.assign(quarter_end=dtp(shd["date"], "%d-%b-%Y"), promoter_pct=num(shd["pr_and_prgrp"]), public_pct=num(shd["public_val"]),
                     filed_date=dtp(shd["submissionDate"], "%d-%b-%Y"), broadcast_ts=pd.to_datetime(shd["broadcastDate"], format="%d-%b-%Y %H:%M:%S", errors="coerce"), revised=shd["revisedData"].eq("Y"))
    shd = shd[["symbol", "isin", "quarter_end", "promoter_pct", "public_pct", "filed_date", "broadcast_ts", "revised", "xbrl"]]
pl = load_json("X3/latest.json.gz")
pld = pd.DataFrame(pl["data"]) if isinstance(pl, dict) and pl.get("data") else pd.DataFrame()
S["pledge_columns"] = list(pld.columns)[:30]
S["pledge_rows"] = len(pld)
if len(pld):
    pc, nc = "percSharesPledged", "comName"
    S["pledge_cols_used"] = dict(pct=pc, name=nc)
    pld["pledge_pct"] = num(pld[pc]); pld["_name"] = pld[nc].astype(str).str.strip().str.lower()
    pld["pledge_quarter"] = dtp(pld["shp"], "%d-%b-%Y"); pld["pledge_broadcast"] = pd.to_datetime(pld["broadcastDt"], format="%d-%b-%Y %H:%M:%S", errors="coerce")
    pld[["comName", "pledge_pct", "numSharesPledged", "percPromoterHolding", "pledge_quarter", "pledge_broadcast"]].to_parquet(f"{out}/tables/pledge.parquet", index=False)
shd.to_parquet(f"{out}/tables/shareholding.parquet", index=False)
S["shareholding"] = dict(rows=len(shd), symbols=int(shd.symbol.nunique()) if len(shd) else 0, quarters=shd.quarter_end.dt.strftime("%Y-%m").value_counts().sort_index().tail(6).to_dict() if len(shd) else {}, revised_rows=int(shd.revised.sum()) if len(shd) else 0)
# join pledge to universe by name (feed carries no symbol)
nm = uni.assign(_name=uni["name"].str.strip().str.lower())
if len(pld) and "pledge_pct" in pld and "_name" in pld:
    pj = nm.merge(pld[["_name", "pledge_pct"]].drop_duplicates("_name"), on="_name", how="left")
    uni["pledge_pct"] = pj["pledge_pct"].values
    S["pledge_join"] = dict(feed_rows=len(pld), universe_matched_by_name=int(uni.pledge_pct.notna().sum()))
uni.to_parquet(f"{out}/tables/universe.parquet", index=False)

# ---------------- price adjustment + momentum ----------------
px = prices[prices.series == "EQ"].copy()
px = px[px.symbol.isin(uni.symbol)]
adj = {}
facs = cat[cat.kind.isin(["split", "bonus"]) & cat.factor.notna()] if len(cat) else cat
for sym, g in px.groupby("symbol"):
    g = g.sort_values("date"); c = g["close"].to_numpy(float); d = g["date"].to_numpy()
    f = np.ones(len(g))
    if len(facs):
        for e in facs[facs.symbol == sym].itertuples():
            f[d < np.datetime64(e.ex_date)] *= e.factor
    a = c / f
    adj[sym] = pd.Series(a, index=g["date"])
mom = []
jumps = 0; jump_syms = []
for sym, s in adj.items():
    s = s[~s.index.duplicated()]
    r = s.pct_change().abs()
    if (r > 0.4).any(): jumps += 1; jump_syms.append(sym)
    t = s.index.max()
    if len(s) < 200: mom.append(dict(symbol=sym, mom_12_1=np.nan, obs=len(s))); continue
    p1 = s[s.index <= t - pd.DateOffset(months=1)].iloc[-1]
    t12 = t - pd.DateOffset(months=12)
    s12 = s[s.index >= t12]
    p12 = s12.iloc[0]; first_gap = (s12.index[0] - t12).days
    mom.append(dict(symbol=sym, mom_12_1=p1 / p12 - 1, obs=len(s), start_gap_days=first_gap))
mom = pd.DataFrame(mom)
mom["mom_rank_pct"] = mom.mom_12_1.rank(pct=True)
S["momentum"] = dict(computed=int(mom.mom_12_1.notna().sum()), of=len(uni), history_first=str(px.date.min().date()), obs_median=int(mom.obs.median()),
                     residual_jumps_over_40pct=jumps, jump_symbols=jump_syms[:10], top5=mom.sort_values("mom_12_1", ascending=False).head(5).round(3).to_dict("records"),
                     bottom5=mom.sort_values("mom_12_1").head(5).round(3).to_dict("records"))
# ---------------- earnings yield ----------------
ey = []
if len(fu) and "eps_basic" in fu:
    q = fu[fu.period_type == "Quarterly"].copy()
    q = q.sort_values(["symbol", "period_end", "consolidated"], ascending=[True, True, False]).drop_duplicates(["symbol", "period_end"], keep="first")
    q = q[q.get("eps_basic_days", 91).fillna(91) < 120] if "eps_basic_days" in q else q
    lastc = px.sort_values("date").groupby("symbol")["close"].last()
    for sym, g in q.groupby("symbol"):
        g = g.sort_values("period_end").tail(4)
        # need 4 consecutive quarters (~ 270-380 day span)
        span = (g.period_end.max() - g.period_end.min()).days if len(g) == 4 else None
        ttm = g.eps_basic.sum() if len(g) == 4 and span and 240 <= span <= 380 and g.eps_basic.notna().all() else np.nan
        price = lastc.get(sym)
        ey.append(dict(symbol=sym, quarters=len(g), ttm_eps=ttm, price=price, earnings_yield=ttm / price if price and pd.notna(ttm) else np.nan, last_filed=str(g.announced_ts.max())))
ey = pd.DataFrame(ey)
if len(ey):
    S["earnings_yield"] = dict(computed=int(ey.earnings_yield.notna().sum()), symbols_with_any_quarter=len(ey), of=len(uni), by_quarters=ey.quarters.value_counts().to_dict(),
                               median=float(ey.earnings_yield.median()), neg_share=float((ey.earnings_yield < 0).mean()), top5=ey.sort_values("earnings_yield", ascending=False).head(5).round(4).to_dict("records"))
else:
    S["earnings_yield"] = dict(computed=0)
meth = uni[["symbol", "isin"]].merge(mom, on="symbol", how="left").merge(ey[["symbol", "ttm_eps", "earnings_yield"]] if len(ey) else pd.DataFrame(columns=["symbol", "ttm_eps", "earnings_yield"]), on="symbol", how="left")
meth.to_parquet(f"{out}/tables/methods.parquet", index=False)
# ---------------- red flags ----------------
flags = pd.DataFrame({"symbol": uni.symbol})
asm = load_json("X7/latest.json.gz"); gsm = load_json("X7g/latest.json.gz")
asm_isins = set()
if isinstance(asm, dict):
    for k in ("longterm", "shortterm"):
        asm_isins |= {r.get("isin") for r in (asm.get(k) or {}).get("data", [])}
gsm_isins = {r.get("isin") for r in gsm} if isinstance(gsm, list) else set()
flags["surveillance_asm_gsm"] = uni["isin"].isin(asm_isins | gsm_isins).values
flags["pledge_ge_25"] = (uni.get("pledge_pct", pd.Series(np.nan, index=uni.index)) >= 25).values
if len(fu) and "pat" in fu:
    q2 = fu[fu.period_type == "Quarterly"].sort_values("period_end").drop_duplicates(["symbol", "period_end"], keep="last")
    last2 = q2.groupby("symbol").tail(2).groupby("symbol")["pat"].agg(lambda s: len(s) == 2 and bool((s < 0).all()))
    flags["loss_two_quarters"] = flags.symbol.map(last2).fillna(False).values
else: flags["loss_two_quarters"] = False
# deep drawdown with distress (price < 50% of 52w high AND loss) is an event, not a flag: not used
rule_cols = ["surveillance_asm_gsm", "pledge_ge_25", "loss_two_quarters"]
flags["any_flag"] = flags[rule_cols].any(axis=1)
flags.to_parquet(f"{out}/tables/red_flags.parquet", index=False)
sens = {}
pp = uni.get("pledge_pct", pd.Series(np.nan, index=uni.index))
for th in (25, 30, 40, 50): sens[f"pledge>={th}"] = int((pp >= th).sum())
sens["any_if_pledge_30"] = int((flags["surveillance_asm_gsm"] | (pp >= 30).values | flags["loss_two_quarters"]).sum())
sens["any_if_gsm_only"] = int((uni["isin"].isin(gsm_isins).values | (pp >= 25).values | flags["loss_two_quarters"]).sum())
S["red_flag_sensitivity"] = sens
S["red_flags"] = dict(universe=len(flags), per_rule={c: int(flags[c].sum()) for c in rule_cols}, any=int(flags.any_flag.sum()), share=round(float(flags.any_flag.mean()), 4), target_max=0.10,
                      rules="ASM/GSM surveillance list; promoter pledge >=25% of holding; net loss in each of the last 2 quarters")
# ---------------- funds: master, proving set, NAV tables ----------------
fm.to_parquet(f"{out}/tables/fund_master.parquet", index=False)
eqh = fm[fm["category_raw"].fillna("").str.contains(r"Equity Scheme|Hybrid Scheme", case=False)]
S["funds"] = dict(schemes=len(fm), amcs=int(fm.amc.nunique()), plans=fm.plan.value_counts().to_dict(), equity_hybrid_schemes=len(eqh), equity_hybrid_categories=int(eqh.category.nunique()))
aum = None; aum_name = None
cands = []
for pth in find("F5/aum_fy*.json.gz"):
    try:
        cand = json.loads(rd(pth)); n = len(cand.get("data") or []) if isinstance(cand, dict) else 0
        mm_ = re.search(r"fy(\d+)_p(\d+)", pth); cands.append((int(mm_.group(1)), -int(mm_.group(2)), n, pth, cand))
    except Exception: pass
cands = [c for c in cands if c[2] > 50]
cands.sort()  # fy1 (newest year) first, highest period first
if cands: aum, aum_name = cands[0][4], os.path.basename(cands[0][3])
S["aum_file"] = aum_name
proving = pd.DataFrame()
flat = []
if aum:
    for r in aum["data"]:
        for sc in (r.get("schemes") or []):
            av = (sc.get("AverageAumForTheMonth") or {})
            flat.append(dict(amfi_code=str(sc.get("AMFI_Code")), scheme=sc.get("SchemeNAVName"), amc=r.get("Mfname"), category=r.get("SchemeCat_Desc"), aum_cr=num(pd.Series([av.get("ExcludingFundOfFundsDomesticButIncludingFundOfFundsOverseas")]))[0]))
ad = pd.DataFrame(flat)
S["aum"] = dict(period_file=aum_name, schemes=len(ad), with_aum=int(ad.aum_cr.notna().sum()) if len(ad) else 0, categories=int(ad.category.nunique()) if len(ad) else 0,
                codes_in_navall=int(ad.amfi_code.isin(fm.amfi_code).sum()) if len(ad) else 0, categories_sample=ad.category.value_counts().head(60).index.tolist() if len(ad) else [])
if len(ad):
    dg = ad[ad.scheme.str.contains("direct", case=False, na=False) & ad.scheme.str.contains("growth", case=False, na=False) & ad.category.str.contains("equity|hybrid", case=False, na=False)]
    catsum = dg.groupby("category").aum_cr.sum().sort_values(ascending=False)
    top_cats = catsum.head(20).index
    proving = dg[dg.category.isin(top_cats)].sort_values("aum_cr", ascending=False).groupby("category").head(5)
    proving = proving.rename(columns={"scheme": "Scheme Name", "aum_cr": "aum_v"}).merge(fm[["amfi_code", "category_raw"]], on="amfi_code", how="left")
    S["funds"]["proving_categories_list"] = list(top_cats)
if proving.empty:  # fallback: no AUM available: the first 5 direct-growth schemes per category by code (documented)
    j = eqh[(eqh.plan == "direct") & (eqh.option == "growth")]
    proving = j.sort_values("amfi_code").groupby("category").head(5).assign(aum_v=np.nan)
    S["funds"]["proving_basis"] = "FALLBACK: no AUM parsed; lowest AMFI code per category"
else:
    S["funds"]["proving_basis"] = "top 5 by average AUM (AMFI F5), direct-growth plan, per category"
cats = proving.category.value_counts()
keep = cats.index[:20]
proving = proving[proving.category.isin(keep)]
proving[["amfi_code", "Scheme Name", "category", "amc", "aum_v"]].to_csv(f"{out}/tables/proving_funds.csv", index=False)
S["funds"]["proving_funds"] = len(proving); S["funds"]["proving_categories"] = len(keep)
mark("before_nav")
# NAV history chunks
navs = []
for p in find("F2/*.txt.gz"):
    txt = rd(p).decode("utf8", "replace")
    lines = [l for l in txt.splitlines() if l.count(";") >= 7]
    if not lines: continue
    df = pd.read_csv(io.StringIO("\n".join(lines)), sep=";", dtype=str, on_bad_lines="skip")
    df.columns = [c.strip() for c in df.columns]
    df = df[pd.to_numeric(df["Scheme Code"], errors="coerce").notna()]
    navs.append(pd.DataFrame({"amfi_code": df["Scheme Code"].astype(str), "date": dtp(df["Date"], "%d-%b-%Y"), "nav": num(df["Net Asset Value"]).astype("float32")}))
if navs:
    nv = pd.concat(navs, ignore_index=True).dropna().drop_duplicates(["amfi_code", "date"])
    nv.to_parquet(f"{out}/tables/fund_nav.parquet", index=False)
    S["fund_nav"] = dict(rows=len(nv), schemes=int(nv.amfi_code.nunique()), first=str(nv.date.min().date()), last=str(nv.date.max().date()), schemes_in_navall_missing_history=int((~fm.amfi_code.isin(nv.amfi_code)).sum()),
                         nav_schemes_not_in_master=int((~nv.amfi_code.drop_duplicates().isin(fm.amfi_code)).sum()), zero_or_negative_nav=int((nv.nav <= 0).sum()))
    nvp = proving.amfi_code.tolist()
else:
    S["fund_nav"] = dict(rows=0)
mark("nav_parsed")
# mfapi cross-check for the proving set (full history per scheme, second source for NAV)
fa = Fetcher("mfapi", out, threads=4, interval=0.0)
cmp = []
def mf(code):
    st, b = fa.get("F6", code, f"https://api.mfapi.in/mf/{code}", retries=1)
    if not b: return
    j = json.loads(b); d = pd.DataFrame(j["data"]); d["date"] = dtp(d["date"], "%d-%m-%Y"); d["nav"] = num(d["nav"])
    fa.save(f"F6/{code}.json", b)
    if navs:
        a = nv[nv.amfi_code == str(code)].merge(d, on="date", suffixes=("", "_mf"))
        cmp.append(dict(code=code, rows_amfi=int((nv.amfi_code == str(code)).sum()), rows_mfapi=len(d), first_mfapi=str(d.date.min().date()), overlap=len(a), max_abs_diff=float((a.nav - a.nav_mf).abs().max()) if len(a) else None))
fa.map(mf, proving.amfi_code.astype(str).tolist()); fa.dump()
c = pd.DataFrame(cmp)
if len(c): S["mfapi_check"] = dict(funds=len(c), ok=int((c.max_abs_diff.fillna(1) < 0.01).sum()), median_rows_mfapi=int(c.rows_mfapi.median()), earliest=c.first_mfapi.min(), worst=c.sort_values("max_abs_diff", ascending=False).head(3).to_dict("records"))
mark("end"); S["build_secs"] = TM
json.dump(S, open(f"{out}/model-summary.json", "w"), indent=1, default=str)
sizes = {os.path.basename(p): os.path.getsize(p) for p in glob.glob(f"{out}/tables/*")}
json.dump(sizes, open(f"{out}/table-sizes.json", "w"))
print(json.dumps(S, indent=1, default=str)[:6000])
# ---------------- coverage of the universe per source ----------------
cov = {}
U_syms = set(uni.symbol); U_isin = set(uni["isin"].dropna()); nU = len(uni)
def cv(name, have, n=nU): cov[name] = dict(covered=len(have), of=n, pct=round(100 * len(have) / n, 1))
cv("N1 bhavdata (latest day)", U_syms & set(prices[prices.date == latest].symbol))
cv("N1 bhavdata (>=200 days)", U_syms & set(prices.groupby("symbol").date.nunique().loc[lambda s: s >= 200].index))
for name, pat, col in [("N5 52-week", "N5/52wk.csv.gz", "SYMBOL"), ("N6 volatility", "N6/cmvolt.csv.gz", "Symbol")]:
    try:
        txt_ = rd(find(pat)[0]).decode("utf8", "replace").splitlines()
        hi_ = next(i for i, l in enumerate(txt_[:10]) if "symbol" in l.lower())
        d_ = pd.read_csv(io.StringIO("\n".join(txt_[hi_:])), skipinitialspace=True); d_.columns = [str(c).strip() for c in d_.columns]
        c_ = next((c for c in d_.columns if c.strip().lower() == col.lower()), None)
        if c_: cv(name, U_syms & set(d_[c_].astype(str).str.strip()))
        else: cov[name] = dict(error="no symbol column", cols=list(d_.columns)[:8])
    except Exception as e: cov[name] = dict(error=repr(e)[:100])
try:
    t_ = rd(find("N16/mto.dat.gz")[0]).decode().splitlines()
    syms = {l.split(",")[2] for l in t_ if l.startswith("20,")}
    cv("N16 delivery (MTO)", U_syms & syms)
except Exception as e: cov["N16 delivery (MTO)"] = dict(error=repr(e)[:100])
if b1 is not None: cv("B1 BSE close (by ISIN)", U_isin & set(b1["ISIN"].dropna()), len(U_isin))
cv("N3 mcap (PR zip)", U_syms & set(mdf["symbol"]) if "mdf" in globals() and "symbol" in mdf else set())
cv("X2 shareholding (any quarter)", U_syms & set(shd.symbol) if len(shd) else set())
if len(shd): cv("X2 shareholding (latest quarter 2026-09)", U_syms & set(shd[shd.quarter_end >= "2026-09-01"].symbol))
cv("X3 pledge (name join)", set(uni[uni.get("pledge_pct", pd.Series(np.nan, index=uni.index)).notna()].symbol))
if len(fu): cv("N12 XBRL fundamentals (any quarter)", U_syms & set(fu.symbol)); cv("N12 XBRL with 4 consecutive quarters", set(ey[ey.quarters == 4].symbol) & U_syms if len(ey) else set())
if len(cat): cv("X4 corporate actions (12 months, any)", U_syms & set(cat.symbol)); cv("X4 dividend (12 months)", U_syms & set(cat[cat.kind == "dividend"].symbol))
pit = []
for p in find("X16/*.json.gz"):
    j = json.loads(rd(p)); pit += (j.get("data") or []) if isinstance(j, dict) else []
pitd = pd.DataFrame(pit)
if len(pitd): cv("X16 insider trades (12-month windows)", U_syms & set(pitd.symbol)); cov["X16 insider trades (12-month windows)"]["rows"] = len(pitd); cov["X16 insider trades (12-month windows)"]["last_date"] = str(pd.to_datetime(pitd["date"], format="%d-%b-%Y %H:%M", errors="coerce").max())
sast = []
for p in find("X14/2*.json.gz"):
    j = json.loads(rd(p)); sast += (j.get("data") or []) if isinstance(j, dict) else []
sd = pd.DataFrame(sast)
if len(sd): cv("X14 SAST reg29 (12 months)", U_syms & set(sd.symbol)); cov["X14 SAST reg29 (12 months)"]["rows"] = len(sd)
try:
    a9 = json.loads(rd(find("X9/20*.json.gz")[0])); cv("X9 announcements (latest day)", U_syms & {r["symbol"] for r in a9}); cov["X9 announcements (latest day)"]["rows"] = len(a9)
except Exception as e: cov["X9 announcements (latest day)"] = dict(error=repr(e)[:100])
for nm, pt in (("N10 bulk deals (latest day)", "N10/bulk.csv.gz"), ("N10 block deals (latest day)", "N10/block.csv.gz")):
    try:
        d_ = csv_(find(pt)[0]); cv(nm, U_syms & set(d_["Symbol"].astype(str).str.strip())); cov[nm]["rows"] = len(d_)
    except Exception as e: cov[nm] = dict(error=repr(e)[:100])
cv("N8 EQUITY_L", U_syms & set(sm.symbol))
S["coverage"] = cov
