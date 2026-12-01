"""Bulk daily files for ~13 months, one shard of N runners x T threads."""
import datetime as dt, io, json, sys, time, zipfile
from tlib import *

out, shard, n, threads, ndays = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
today = dt.date.today()
days = weekdays(today, ndays)
mine = [d for i, d in enumerate(days) if i % n == shard]
recent60 = set(days[-60:]); recent30 = set(days[-30:])
f = Fetcher(f"daily-{shard}", out, threads=threads, interval=0.0, stop_after=4, cooldown_s=30, max_cooldowns=4)
members_log = {}

def work(task):
    src, d = task
    k = d.isoformat()
    if src == "N1":
        st, b = f.get(src, k, f"{ARCH}/products/content/sec_bhavdata_full_{ddmmyyyy(d)}.csv", stub_check=html_stub)
        if b: f.save(f"N1/{k}.csv", b)
    elif src == "N4":
        st, b = f.get(src, k, f"{ARCH}/content/indices/ind_close_all_{ddmmyyyy(d)}.csv", stub_check=html_stub)
        if b: f.save(f"N4/{k}.csv", b)
    elif src == "N3":
        st, b = f.get(src, k, f"{ARCH}/archives/equities/bhavcopy/pr/PR{ddmmyy(d)}.zip")
        if b:
            try:
                z = zipfile.ZipFile(io.BytesIO(b))
                if not members_log: members_log.update({i.filename: i.file_size for i in z.infolist()})
                kept = 0
                for i in z.infolist():
                    if i.filename.lower().startswith(("mcap", "bc", "bm")):
                        kept += f.save(f"N3/{k}/{i.filename}", z.read(i))
            except Exception as e:  # noqa: BLE001
                f.log("N3", k, -2, 0, 0, err=repr(e)[:100])
    elif src == "N2":
        st, b = f.get(src, k, f"{ARCH}/content/cm/BhavCopy_NSE_CM_0_0_0_{yyyymmdd(d)}_F_0000.csv.zip")
        if b: f.save(f"N2/{k}.zip", b, compress=False)
    elif src == "N16":
        st, b = f.get(src, k, f"{ARCH}/archives/equities/mto/MTO_{ddmmyyyy(d)}.DAT", stub_check=html_stub)
        if b: f.save(f"N16/{k}.dat", b)
    elif src == "N6":
        st, b = f.get(src, k, f"{ARCH}/archives/nsccl/volt/CMVOLT_{ddmmyyyy(d)}.CSV", stub_check=html_stub)
        if b: f.save(f"N6/{k}.csv", b)
    elif src == "N5":
        st, b = f.get(src, k, f"{ARCH}/content/CM_52_wk_High_low_{ddmmyyyy(d)}.csv", stub_check=html_stub)
        if b: f.save(f"N5/{k}.csv", b)
    elif src == "B1":
        st, b = f.get(src, k, f"https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{yyyymmdd(d)}_F_0000.CSV", stub_check=html_stub)
        if b: f.save(f"B1/{k}.csv", b)

tasks = []
for d in mine:
    for s in ("N1", "N4", "N3"): tasks.append((s, d))
    if d in recent60:
        for s in ("N2", "N16", "N6", "N5"): tasks.append((s, d))
    if d in recent30: tasks.append(("B1", d))
f.map(work, tasks)
f.dump()
json.dump(members_log, open(f"{out}/pr-members-{shard}.json", "w"))
import collections
c = collections.Counter((r["source"], r["status"]) for r in f.rows)
print(dict(c), f.stop_info, "wall", round(time.time() - f.t0, 1) if False else "")
