"""One shard of a throughput benchmark: fixed workload per shard, N shards run in parallel on N runners."""
import datetime as dt, json, sys, time
from tlib import *

out, shard, n, threads, n_arch, n_json = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6])
tag = f"bench-{n}x{threads}-{shard}"
today = dt.date.today()
days = weekdays(today - dt.timedelta(days=2), 1100)[::-1]  # newest first, ~4 years
fa = Fetcher(tag + "-arch", out, threads=threads, interval=0.0, stop_after=3)
t0 = time.time()
urls = []
for i in range(n_arch):
    d = days[(shard * n_arch + i) % len(days)]
    urls.append(("N1", ddmmyyyy(d), f"{ARCH}/products/content/sec_bhavdata_full_{ddmmyyyy(d)}.csv"))
fa.map(lambda u: fa.get(u[0], u[1], u[2], retry_throttle=False), urls)
arch_wall = time.time() - t0
fj = Fetcher(tag + "-json", out, threads=threads, interval=0.0, stop_after=3, json_api=True)
t0 = time.time()
jurls = []
for i in range(n_json):
    d = days[(shard * n_json + i * 7) % len(days)]
    jurls.append(("X9", dmy(d), f"{WWW}/api/corporate-announcements?index=equities&from_date={dmy(d)}&to_date={dmy(d)}"))
fj.map(lambda u: fj.get(u[0], u[1], u[2], retry_throttle=False), jurls)
json_wall = time.time() - t0
fa.dump(); fj.dump()
json.dump(dict(tag=tag, n=n, threads=threads, shard=shard, arch_wall=arch_wall, json_wall=json_wall,
               arch_stop=fa.stop_info, json_stop=fj.stop_info), open(f"{out}/wall-{tag}.json", "w"))
print(tag, "arch", round(arch_wall, 1), fa.stop_info, "json", round(json_wall, 1), fj.stop_info)
