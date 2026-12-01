"""AMFI NAV history for all schemes: 90-day chunks back N days (the one-file history report)."""
import datetime as dt, sys
from tlib import *
out, ndays = sys.argv[1], int(sys.argv[2])
f = Fetcher("nav", out, threads=3, interval=0.0, stop_after=3, timeout=300)
end = dt.date.today(); chunks = []
while (dt.date.today() - end).days < ndays:
    a = end - dt.timedelta(days=89); chunks.append((a, end)); end = a - dt.timedelta(days=1)
def go(c):
    a, b = c
    u = f"https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?frmdt={a.strftime('%d-%b-%Y')}&todt={b.strftime('%d-%b-%Y')}"
    st, body = f.get("F2", f"{a}_{b}", u, retries=1)
    if body: f.save(f"F2/{a}_{b}.txt", body)
f.map(go, chunks)
f.dump()
