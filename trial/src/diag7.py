"""Issue 7: why do NSE dated JSON windows for Aug-Nov 2026 return 0-3 rows?"""
import datetime as dt, json, sys, collections
from tlib import *

out = sys.argv[1]
f = Fetcher("diag7", out, threads=1, interval=1.1, json_api=True, timeout=25)
W = WWW + "/api"
res = []

def fmt(d, style):
    return {"dmy": d.strftime("%d-%m-%Y"), "iso": d.isoformat(), "dMy": d.strftime("%d-%b-%Y"), "dmy_slash": d.strftime("%d/%m/%Y")}[style]

def q(name, path, **extra):
    st, b = f.get("diag", name, f"{W}/{path}", retry_throttle=False)
    info = dict(name=name, path=path, status=st, bytes=len(b or b""))
    if b:
        try:
            j = json.loads(b)
            rows = j if isinstance(j, list) else (j.get("data") or [])
            info["rows"] = len(rows)
            if rows and isinstance(rows[0], dict):
                dk = [k for k in rows[0] if "date" in k.lower() or k in ("an_dt", "dt")]
                info["date_keys"] = dk
                for k in ("filingDate", "broadCastDate", "toDate", "fromDate", "an_dt", "date", "broadcastdt", "acqfromDt"):
                    vals = [r.get(k) for r in rows if r.get(k)]
                    if vals: info[k + "_sample"] = [vals[0], vals[-1]]
                if "toDate" in rows[0]:
                    info["toDate_counter"] = dict(collections.Counter(str(r.get("toDate")) for r in rows).most_common(6))
                if "relatingTo" in rows[0]:
                    info["relatingTo"] = dict(collections.Counter(str(r.get("relatingTo")) for r in rows).most_common(6))
            elif not rows: info["head"] = b[:150].decode("utf8", "replace")
        except Exception as e: info["parse_err"] = repr(e)[:80]
    res.append(info); print(json.dumps(info)[:420], flush=True)
    json.dump(res, open(f"{out}/diag7.json", "w"), indent=1)
    f.dump()

windows = {
 "2026-Q1": (dt.date(2026,1,1), dt.date(2026,3,31)), "2026-Jun": (dt.date(2026,6,1), dt.date(2026,6,30)),
 "2026-Jul": (dt.date(2026,7,1), dt.date(2026,7,31)), "2026-Aug": (dt.date(2026,8,1), dt.date(2026,8,31)),
 "2026-Sep": (dt.date(2026,9,1), dt.date(2026,9,30)), "2026-Oct": (dt.date(2026,10,1), dt.date(2026,10,31)),
 "2026-Nov": (dt.date(2026,11,1), dt.date(2026,11,30)), "2026-Aug-Nov": (dt.date(2026,8,1), dt.date(2026,11,30)),
 "2025-Aug": (dt.date(2025,8,1), dt.date(2025,8,31)), "2025-Nov": (dt.date(2025,11,1), dt.date(2025,11,30)),
 "2025-Feb": (dt.date(2025,2,1), dt.date(2025,2,28)), "2024-Nov": (dt.date(2024,11,1), dt.date(2024,11,30)),
}
# results index and insider trades: same windows, default date style
for wn, (a, b) in windows.items():
    q(f"X1 {wn}", f"corporates-financial-results?index=equities&period=Quarterly&from_date={fmt(a,'dmy')}&to_date={fmt(b,'dmy')}")
    q(f"X16 {wn}", f"corporates-pit?index=equities&from_date={fmt(a,'dmy')}&to_date={fmt(b,'dmy')}")
# other date styles for one control (2026-Q1) and one failing (Nov 2026) window
for st in ("iso", "dMy", "dmy_slash"):
    for wn in ("2026-Q1", "2026-Nov"):
        a, b = windows[wn]
        q(f"X16 {wn} style={st}", f"corporates-pit?index=equities&from_date={fmt(a,st)}&to_date={fmt(b,st)}")
        q(f"X1 {wn} style={st}", f"corporates-financial-results?index=equities&period=Quarterly&from_date={fmt(a,st)}&to_date={fmt(b,st)}")
# param variants for Nov 2026
a, b = windows["2026-Nov"]
d1, d2 = fmt(a, "dmy"), fmt(b, "dmy")
q("X1 Nov no period", f"corporates-financial-results?index=equities&from_date={d1}&to_date={d2}")
q("X1 Nov period=Annual", f"corporates-financial-results?index=equities&period=Annual&from_date={d1}&to_date={d2}")
q("X1 Nov period=Half-Yearly", f"corporates-financial-results?index=equities&period=Half-Yearly&from_date={d1}&to_date={d2}")
q("X1 Nov index=sme", f"corporates-financial-results?index=sme&period=Quarterly&from_date={d1}&to_date={d2}")
q("X1 Nov symbol=RELIANCE", f"corporates-financial-results?index=equities&symbol=RELIANCE&period=Quarterly&from_date={d1}&to_date={d2}")
q("X1 RELIANCE alltime", "corporates-financial-results?index=equities&symbol=RELIANCE&period=Quarterly")
q("X1 TCS alltime", "corporates-financial-results?index=equities&symbol=TCS&period=Quarterly")
q("X1 SBIN alltime", "corporates-financial-results?index=equities&symbol=SBIN&period=Quarterly")
q("X16 Nov symbol=RELIANCE", f"corporates-pit?index=equities&symbol=RELIANCE&from_date={d1}&to_date={d2}")
q("X16 Nov symbol=RELIANCE alltime", "corporates-pit?index=equities&symbol=RELIANCE")
q("X16 undated", "corporates-pit?index=equities")
q("X16 7d", f"corporates-pit?index=equities&from_date={fmt(dt.date(2026,11,23),'dmy')}&to_date={fmt(dt.date(2026,11,30),'dmy')}")
q("X16 single day 2026-03-10", "corporates-pit?index=equities&from_date=10-03-2026&to_date=10-03-2026")
q("X16 single day 2026-11-10", "corporates-pit?index=equities&from_date=10-11-2026&to_date=10-11-2026")
q("X16 symbol+issuer", f"corporates-pit?index=equities&symbol=TCS&issuer=TATA%20CONSULTANCY%20SERVICES%20LIMITED&from_date={d1}&to_date={d2}")
q("X16 acq_mode all", f"corporates-pit?index=equities&from_date={d1}&to_date={d2}&acqMode=-")
# controls: announcements feed serves recent dates?
q("X9 Nov-30 single", "corporate-announcements?index=equities&from_date=30-11-2026&to_date=30-11-2026")
q("X9 Nov results outcomes", f"corporate-announcements?index=equities&from_date=01-11-2026&to_date=15-11-2026&subject=Outcome%20of%20Board%20Meeting")
q("X9 Nov financial results", f"corporate-announcements?index=equities&from_date=01-11-2026&to_date=15-11-2026&subject=Financial%20Results")
q("X4 Nov", f"corporates-corporateActions?index=equities&from_date={d1}&to_date={d2}")
q("X14 Nov", f"corporate-sast-reg29?index=equities&from_date={d1}&to_date={d2}")
q("X2 Nov window", f"corporate-share-holdings-master?index=equities&from_date={d1}&to_date={d2}")
q("event-calendar", "event-calendar?index=equities")
f.dump(); json.dump(res, open(f"{out}/diag7.json", "w"), indent=1)
