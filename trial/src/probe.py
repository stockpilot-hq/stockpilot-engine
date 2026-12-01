"""Shape capture: one request per endpoint, log status, size, content-type, first bytes and JSON keys."""
import datetime as dt, json, sys
import tlib
from tlib import *

out = sys.argv[1]
today = dt.date.today()
days = weekdays(today, 10)[::-1]
fa = Fetcher("probe-arch", out, threads=2, interval=0.5)
fj = Fetcher("probe-json", out, threads=1, interval=1.1, json_api=True)
res = []
def rec(source, f, key, url, **kw):
    st, b = f.get(source, key, url, **kw)
    info = dict(source=source, key=key, url=url, status=st, bytes=len(b or b""))
    if b:
        info["head"] = b[:300].decode("utf8", "replace")
        try:
            j = json.loads(b)
            info["json_type"] = type(j).__name__
            if isinstance(j, dict):
                info["json_keys"] = list(j)[:20]
                for k, v in j.items():
                    if isinstance(v, list):
                        info["list_key"] = k; info["n"] = len(v)
                        if v: info["first"] = v[0]
                        break
            elif isinstance(j, list):
                info["n"] = len(j)
                if j: info["first"] = j[0]
        except Exception: pass
    res.append(info)
# find latest published day
latest = None
for d in days:
    st, b = fa.get("N1", ddmmyyyy(d), f"{ARCH}/products/content/sec_bhavdata_full_{ddmmyyyy(d)}.csv")
    if st == 200:
        latest = d; break
res.append(dict(latest=str(latest)))
L = latest or days[-1]
A = ARCH
for k, u in {
 "N8": f"{A}/content/equities/EQUITY_L.csv", "N9_500": f"{A}/content/indices/ind_nifty500list.csv",
 "N2": f"{A}/content/cm/BhavCopy_NSE_CM_0_0_0_{yyyymmdd(L)}_F_0000.csv.zip",
 "N3": f"{A}/archives/equities/bhavcopy/pr/PR{ddmmyy(L)}.zip",
 "N4": f"{A}/content/indices/ind_close_all_{ddmmyyyy(L)}.csv",
 "N5": f"{A}/content/CM_52_wk_High_low_{ddmmyyyy(L)}.csv",
 "N6": f"{A}/archives/nsccl/volt/CMVOLT_{ddmmyyyy(L)}.CSV",
 "N16": f"{A}/archives/equities/mto/MTO_{ddmmyyyy(L)}.DAT",
 "N10b": f"{A}/content/equities/bulk.csv", "N10k": f"{A}/content/equities/block.csv",
 "B1": f"https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{yyyymmdd(L)}_F_0000.CSV",
 "F1": "https://portal.amfiindia.com/spages/NAVAll.txt",
 "F3": "https://portal.amfiindia.com/DownloadSchemeData_Po.aspx?mf=0",
 "F6": "https://api.mfapi.in/mf/119551",
 "O2": "https://query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS?range=5d&interval=1d",
}.items():
    rec(k, fa, k, u, retry_throttle=False)
import sys as _s
for host in ("https://www.nseindia.in", "https://www.nseindia.com", "https://nseindia.com"):
    try:
        r = fj.client.get(host + "/api/holiday-master?type=trading")
        print("HOSTTEST", host, r.status_code, r.headers.get("location"), len(r.content), r.content[:100])
        r = fj.client.get(host + "/api/holiday-master?type=trading", follow_redirects=True)
        print("HOSTTEST-follow", host, r.status_code, str(r.url), len(r.content), r.content[:100])
    except Exception as e: print("HOSTTEST", host, "ERR", repr(e)[:150])
W = WWW + "/api"
fd = dmy(L - dt.timedelta(days=30)); td = dmy(L)
for k, u in {
 "X1_sym": f"{W}/corporates-financial-results?index=equities&symbol=RELIANCE&period=Quarterly",
 "X1_all": f"{W}/corporates-financial-results?index=equities&period=Quarterly",
 "X1_win": f"{W}/corporates-financial-results?index=equities&period=Quarterly&from_date={fd}&to_date={td}",
 "X2": f"{W}/corporate-share-holdings-master?index=equities",
 "X3": f"{W}/corporate-pledgedata?index=equities",
 "X4": f"{W}/corporates-corporateActions?index=equities&from_date={fd}&to_date={td}",
 "X9": f"{W}/corporate-announcements?index=equities&from_date={td}&to_date={td}",
 "X10": f"{W}/corporate-credit-rating?index=equities",
 "X14": f"{W}/corporate-sast-reg29?index=equities&from_date={fd}&to_date={td}",
 "X16": f"{W}/corporates-pit?index=equities&from_date={fd}&to_date={td}",
 "X7": f"{W}/reportASM", "X7g": f"{W}/reportGSM", "X8": f"{W}/fiidiiTradeReact",
}.items():
    rec(k, fj, k, u, retry_throttle=False)
fa.dump(); fj.dump()
json.dump(res, open(f"{out}/probe.json", "w"), indent=1, default=str)
for r in res:
    print(json.dumps({k: (v if k != "first" else str(v)[:400]) for k, v in r.items() if k != "head"}, default=str)[:900])
    if r.get("head"): print("   HEAD:", r["head"][:160].replace("\n", "\\n"))
