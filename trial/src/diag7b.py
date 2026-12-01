"""Issue 7 follow-up: find where the dated feeds stop and what replaces them."""
import json, sys
from tlib import *
out = sys.argv[1]
f = Fetcher("diag7b", out, threads=1, interval=1.1, json_api=True, timeout=25)
W = WWW + "/api"; res = []
def q(name, path, show=0):
    st, b = f.get("diag", name, f"{W}/{path}", retry_throttle=False, retries=0)
    info = dict(name=name, status=st, bytes=len(b or b""))
    if b:
        try:
            j = json.loads(b); rows = j if isinstance(j, list) else (j.get("data") if isinstance(j, dict) and isinstance(j.get("data"), list) else None)
            info["type"] = type(j).__name__
            if isinstance(j, dict): info["keys"] = list(j)[:12]
            if rows is not None:
                info["rows"] = len(rows)
                if rows and show: info["sample"] = [json.dumps(r, default=str)[:700] for r in rows[:show]]
            elif isinstance(j, dict) and show: info["sample"] = [json.dumps(j, default=str)[:900]]
        except Exception: info["head"] = b[:200].decode("utf8", "replace")
    res.append(info); print(json.dumps(info)[:600], flush=True)
    json.dump(res, open(f"{out}/diag7b.json", "w"), indent=1); f.dump()
for d in ("29-03-2026", "30-03-2026", "31-03-2026", "01-04-2026", "07-04-2026", "15-04-2026", "30-04-2026", "15-05-2026"):
    q(f"X16 day {d}", f"corporates-pit?index=equities&from_date={d}&to_date={d}")
q("X16 Apr-Dec 2025 control Dec", "corporates-pit?index=equities&from_date=01-12-2025&to_date=31-12-2025")
for p in ("results-comparision?symbol=RELIANCE", "results-comparision?symbol=TCS", "corporates-financial-results-comparision?symbol=RELIANCE",
          "quote-equity?symbol=RELIANCE&section=trade_info", "board-meetings?index=equities", "corporates-board-meetings?index=equities&from_date=01-12-2026&to_date=31-12-2026",
          "corporate-announcements?index=equities&symbol=RELIANCE&from_date=01-10-2026&to_date=30-11-2026",
          "corporate-announcements?index=equities&from_date=01-11-2026&to_date=03-11-2026&subject=Outcome%20of%20Board%20Meeting",
          "corporate-announcements?index=equities&from_date=10-11-2026&to_date=10-11-2026&subject=Financial%20Result%20Updates",
          "corporates-financial-results?index=equities&symbol=RELIANCE&period=Quarterly&from_date=01-01-2025&to_date=30-11-2026",
          "corporates-financial-results?index=equities&period=Quarterly&from_date=01-03-2025&to_date=31-03-2025",
          "corporates-financial-results?index=equities&period=Quarterly&from_date=01-05-2025&to_date=31-05-2025",
          "corporates-financial-results?index=equities&period=Quarterly&from_date=01-08-2025&to_date=31-08-2025",
          "corporates-financial-results?index=equities&period=Quarterly&from_date=01-12-2025&to_date=31-12-2025"):
    q(p[:90], p, show=2)
f.dump()

import httpx
bh = {"User-Agent": UA, "Referer": "https://www.bseindia.com/", "Origin": "https://www.bseindia.com", "Accept": "application/json"}
for name, u in {
  "BSE results announcements": "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=Result&strPrevDate=20261101&strScrip=&strSearch=P&strToDate=20261130&strType=C",
  "BSE corp actions": "https://api.bseindia.com/BseIndiaAPI/api/DefaultData/w?Fdate=20261101&Purposecode=&TDate=20261231&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S",
  "BSE shareholding": "https://api.bseindia.com/BseIndiaAPI/api/shpSecSummCategory/w?scripcode=500325"}.items():
    try:
        r = httpx.get(u, headers=bh, timeout=25)
        res.append(dict(name=name, status=r.status_code, bytes=len(r.content), head=r.text[:200]))
    except Exception as e: res.append(dict(name=name, status=0, head=repr(e)[:150]))
    print(res[-1], flush=True)
json.dump(res, open(f"{out}/diag7b.json", "w"), indent=1)

ah = {"User-Agent": UA, "Referer": "https://www.amfiindia.com/research-information/aum-data/average-aum", "Accept": "application/json"}
for t in ("Schemewise", "Scheme-wise", "Scheme", "Fundwise", "Categorywise"):
    for fy, per in ((2, 4), (1, 1)):
        u = f"https://www.amfiindia.com/api/average-aum-schemewise?strType={t}&fyId={fy}&periodId={per}&MF_ID=0"
        try:
            r = httpx.get(u, headers=ah, timeout=25); j = r.json() if r.status_code == 200 else None
            rows = j.get("data") if isinstance(j, dict) else j
            info = dict(name=f"AUM {t} fy{fy} p{per}", status=r.status_code, bytes=len(r.content), n=len(rows) if isinstance(rows, list) else None, sample=str(rows[0])[:400] if isinstance(rows, list) and rows else r.text[:150])
        except Exception as e: info = dict(name=f"AUM {t}", status=0, head=repr(e)[:120])
        res.append(info); print(info, flush=True)
json.dump(res, open(f"{out}/diag7b.json", "w"), indent=1)
