"""Results index per symbol (quarterly + latest annual) for the universe, then the XBRL of the 4 latest quarters."""
import datetime as dt, json, sys
import pandas as pd
from tlib import *

out, shard, n, uni = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
syms = list(pd.read_csv(uni)["symbol"])
mine = [s for i, s in enumerate(syms) if i % n == shard]
fj = Fetcher(f"xbrl-idx-{shard}", out, threads=2, interval=0.6, json_api=True, stop_after=4)
fa = Fetcher(f"xbrl-files-{shard}", out, threads=4, interval=0.0, stop_after=4, cooldown_s=30, max_cooldowns=6)
W = WWW + "/api"
def p(s):
    try: return dt.datetime.strptime(s, "%d-%b-%Y")
    except Exception: return None
todo = []
def idx(sym):
    for per, keep in (("Quarterly", 4), ("Annual", 1)):
        st, b = fj.get("X1", f"{sym}-{per}", f"{W}/corporates-financial-results?index=equities&symbol={sym}&period={per}", retry_throttle=False, retries=1)
        if not b: continue
        fj.save(f"X1/{sym}-{per}.json", b)
        try: rows = json.loads(b)
        except Exception: continue
        if not isinstance(rows, list): continue
        by = {}
        for r in rows:
            td = p(r.get("toDate") or "")
            if not td or not r.get("xbrl"): continue
            k = td
            pref = 0 if r.get("consolidated") == "Consolidated" else 1
            # latest filing wins within preference (revisions)
            cur = by.get(k)
            key = (pref, -(p((r.get("broadCastDate") or "")[:11]) or dt.datetime(1970,1,1)).timestamp())
            if cur is None or key < cur[0]: by[k] = (key, r)
        for td in sorted(by, reverse=True)[:keep]:
            todo.append((sym, per, by[td][1]))
fj.map(idx, mine)
def files(t):
    sym, per, r = t
    u = r["xbrl"]
    st, b = fa.get("N12", f"{sym}-{r['toDate']}-{per}", u, retries=1)
    if b: fa.save(f"N12/{sym}_{per}_{r['toDate']}.xml", b)
fa.map(files, todo)
json.dump([dict(symbol=s, per=per, toDate=r["toDate"], filed=r.get("broadCastDate"), cons=r.get("consolidated"), isin=r.get("isin"), xbrl=r["xbrl"], audited=r.get("audited"), relatingTo=r.get("relatingTo")) for s, per, r in todo], open(f"{out}/xbrl-index-{shard}.json", "w"))
fj.dump(); fa.dump()
