"""Every source in the map, once, for the latest published day (plus dated windows for the JSON feeds)."""
import datetime as dt, json, sys
from tlib import *

out = sys.argv[1]
today = dt.date.today()
fa = Fetcher("latest-arch", out, threads=4, interval=0.0, stop_after=4)
fj = Fetcher("latest-json", out, threads=1, interval=1.1, json_api=True, stop_after=4)
# latest published day: newest weekday whose N1 file exists
L = None
for d in weekdays(today, 8)[::-1]:
    st, b = fa.get("N1", d.isoformat(), f"{ARCH}/products/content/sec_bhavdata_full_{ddmmyyyy(d)}.csv", stub_check=html_stub)
    if b:
        fa.save(f"N1/{d.isoformat()}.csv", b); L = d; break
print("latest", L)
json.dump({"latest": str(L)}, open(f"{out}/latest.json", "w"))
A = ARCH
dd, d6, d8, y8 = ddmmyyyy(L), ddmmyy(L), yyyymmdd(L), L.strftime("%d-%b-%Y")
static = {
 "N8": (f"{A}/content/equities/EQUITY_L.csv", "N8/EQUITY_L.csv"),
 "N8s": (f"{A}/emerge/corporates/content/SME_EQUITY_L.csv", "N8/SME_EQUITY_L.csv"),
 "N9": (f"{A}/content/indices/ind_nifty500list.csv", "N9/nifty500.csv"),
 "N9t": (f"{A}/content/indices/ind_niftytotalmarket_list.csv", "N9/totalmarket.csv"),
 "N9a": (f"{A}/content/indices/ind_nifty50list.csv", "N9/nifty50.csv"),
 "N9b": (f"{A}/content/indices/ind_niftymidcap150list.csv", "N9/midcap150.csv"),
 "N9c": (f"{A}/content/indices/ind_niftysmallcap250list.csv", "N9/smallcap250.csv"),
 "N7": (f"{A}/content/equities/sec_list_{dd}.csv", "N7/sec_list.csv"),
 "N7b": (f"{A}/content/equities/eq_band_changes_{dd}.csv", "N7/band_changes.csv"),
 "N12b": (f"{A}/archives/slbs/seclist/SLB_ELG_SEC_{dd}.csv", "N12b/slb.csv"),
 "N14": (f"{A}/content/fo/fo_mktlots.csv", "N14/fo_mktlots.csv"),
 "N15": (f"{A}/archives/fo/sec_ban/fo_secban_{dd}.csv", "N15/secban.csv"),
 "N2": (f"{A}/content/cm/BhavCopy_NSE_CM_0_0_0_{d8}_F_0000.csv.zip", "N2/udiff.zip"),
 "N3": (f"{A}/archives/equities/bhavcopy/pr/PR{d6}.zip", "N3/PR.zip"),
 "N5": (f"{A}/content/CM_52_wk_High_low_{dd}.csv", "N5/52wk.csv"),
 "N6": (f"{A}/archives/nsccl/volt/CMVOLT_{dd}.CSV", "N6/cmvolt.csv"),
 "N16": (f"{A}/archives/equities/mto/MTO_{dd}.DAT", "N16/mto.dat"),
 "N11": (f"{A}/archives/equities/mkt/MA{d6}.csv", "N11/market_activity.csv"),
 "N4": (f"{A}/content/indices/ind_close_all_{dd}.csv", "N4/ind_close_all.csv"),
 "N17": (f"{A}/content/indices/top10nifty50_{d6}.csv", "N17/top10.csv"),
 "N10b": (f"{A}/content/equities/bulk.csv", "N10/bulk.csv"),
 "N10k": (f"{A}/content/equities/block.csv", "N10/block.csv"),
 "N19": (f"{A}/content/nsccl/fao_participant_oi_{dd}.csv", "N19/participant_oi.csv"),
 "N19v": (f"{A}/content/nsccl/fao_participant_vol_{dd}.csv", "N19/participant_vol.csv"),
 "N13": (f"{A}/content/fo/BhavCopy_NSE_FO_0_0_0_{d8}_F_0000.csv.zip", "N13/fo_udiff.zip"),
 "N21": (f"{A}/archives/nsccl/volt/FOVOLT_{dd}.csv", "N21/fovolt.csv"),
 "N23": (f"{A}/content/debt/Corporate_bond_report_{y8}.csv", "N23/corpbond.csv"),
 "B1": (f"https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{d8}_F_0000.CSV", "B1/bse_bhav.csv"),
 "B2": ("https://www.bseindia.com/data/xml/announcements.xml", "B2/announcements.xml"),
 "B4": ("https://www.bseindia.com/data/xml/notices.xml", "B4/notices.xml"),
 "F1": ("https://portal.amfiindia.com/spages/NAVAll.txt", "F1/NAVAll.txt"),
 "F3": ("https://portal.amfiindia.com/DownloadSchemeData_Po.aspx?mf=0", "F3/scheme_master.csv"),
 "F6l": ("https://api.mfapi.in/mf/latest", "F6/mfapi_latest.json"),
 "O1": ("https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR", "O1/usdinr.json"),
 "W1a": ("https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", "W1/et.xml"),
 "W1b": ("https://www.livemint.com/rss/markets", "W1/mint.xml"),
 "W1c": ("https://www.business-standard.com/rss/markets-106.rss", "W1/bs.xml"),
 "W1d": ("https://www.thehindubusinessline.com/markets/feeder/default.rss", "W1/bl.xml"),
 "W1e": ("https://www.moneycontrol.com/rss/marketreports.xml", "W1/mc.xml"),
 "W2": ("https://news.google.com/rss/search?q=Sensex+Nifty+when:1d&hl=en-IN&gl=IN&ceid=IN:en", "W2/gnews.xml"),
}
def go_static(item):
    k, (u, rel) = item
    st, b = fa.get(k, rel, u, stub_check=(html_stub if rel.endswith(".csv") else None), retries=1)
    if b: fa.save(rel, b, compress=not rel.endswith(".zip"))
fa.map(go_static, static.items())
# AMFI: AUM and TER (own API, needs Referer)
amfi_h = {"Referer": "https://www.amfiindia.com/ter-of-mf-schemes"}
for k, u, rel in [
  ("F5", "https://www.amfiindia.com/api/average-aum-schemewise?strType=Categorywise&fyId=&periodId=&MF_ID=0", "F5/aum.json"),
  ("F4", f"https://www.amfiindia.com/api/populate-te-rdata-revised?MF_ID=All&Month={(L.replace(day=1)-dt.timedelta(days=1)).strftime('%m-%Y')}&strCat=-1&strType=-1&excel=true", "F4/ter.xlsx"),
]:
    st, b = fa.get(k, rel, u, headers=amfi_h, retries=1)
    if b: fa.save(rel, b, compress=False)
# F5 needs a financial year and a period id: probe a few combos and keep the first big answer
for fy in (1, 2):
    for per in (1, 2, 3, 4):
        st, b = fa.get("F5q", f"fy{fy}-p{per}", f"https://www.amfiindia.com/api/average-aum-schemewise?strType=Categorywise&fyId={fy}&periodId={per}&MF_ID=0", headers=amfi_h, retries=0)
        if b:
            fa.save(f"F5/aum_fy{fy}_p{per}.json", b)
# Yahoo sample (is it reachable from an Actions runner?)
for s in ["RELIANCE", "TCS", "INFY", "HDFCBANK", "SBIN"]:
    fa.get("O2", s, f"https://query1.finance.yahoo.com/v8/finance/chart/{s}.NS?range=1y&interval=1d", retry_throttle=False, retries=0)
# NSE JSON feeds
W = WWW + "/api"
def js(src, key, path, rel):
    st, b = fj.get(src, key, f"{W}/{path}", retry_throttle=False, retries=1)
    if b: fj.save(rel, b)
def month_windows(n):
    out_, end = [], L
    for i in range(n):
        a = end.replace(day=1)
        out_.append((a, end)); end = a - dt.timedelta(days=1)
    return out_[::-1]
for src, path in [("X2", "corporate-share-holdings-master?index=equities"), ("X3", "corporate-pledgedata?index=equities"),
    ("X10", "corporate-credit-rating?index=equities"), ("X7", "reportASM"), ("X7g", "reportGSM"), ("X8", "fiidiiTradeReact"),
    ("X13", "allIndices"), ("X6", "holiday-master?type=trading"), ("X5", "event-calendar?index=equities"),
    ("X12", "ipo-current-issue"), ("X12b", "all-upcoming-issues?category=ipo"), ("X18", "corporate-voting-results?index=equities"),
    ("X14", "corporate-sast-reg29?index=equities")]:
    js(src, "latest", path, f"{src}/latest.json")
js("X9", dmy(L), f"corporate-announcements?index=equities&from_date={dmy(L)}&to_date={dmy(L)}", f"X9/{L}.json")
js("X9", "credit-month", f"corporate-announcements?index=equities&from_date={dmy(L.replace(day=1))}&to_date={dmy(L)}&subject=Credit%20Rating", "X9/credit_month.json")
for a, b in month_windows(14):
    js("X4", a.strftime("%Y-%m"), f"corporates-corporateActions?index=equities&from_date={dmy(a)}&to_date={dmy(b)}", f"X4/{a:%Y-%m}.json")
for a, b in month_windows(12):
    js("X16", a.strftime("%Y-%m"), f"corporates-pit?index=equities&from_date={dmy(a)}&to_date={dmy(b)}", f"X16/{a:%Y-%m}.json")
    js("X14", a.strftime("%Y-%m"), f"corporate-sast-reg29?index=equities&from_date={dmy(a)}&to_date={dmy(b)}", f"X14/{a:%Y-%m}.json")
for a, b in month_windows(12)[::3]:
    js("X2", a.strftime("%Y-%m"), f"corporate-share-holdings-master?index=equities&from_date={dmy(a)}&to_date={dmy(b)}", f"X2/win-{a:%Y-%m}.json")
js("X11", "circulars", f"circulars?from_date={dmy(L.replace(day=1))}&to_date={dmy(L)}", "X11/circulars.json")
fa.dump(); fj.dump()
