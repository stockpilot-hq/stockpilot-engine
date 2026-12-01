"""Assemble REPORT.md and flow.json from the stage artifacts (in/<artifact>/...)."""
import glob, gzip, io, json, math, os, sys, collections, zipfile
import pandas as pd
import flowmap

inp, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
def J(p, d=None):
    try: return json.load(open(p))
    except Exception: return d
rows = []
for p in glob.glob(f"{inp}/*/stats-*.jsonl"):
    art = p.split("/")[-2]
    for l in open(p):
        r = json.loads(l); r["artifact"] = art; rows.append(r)
st = pd.DataFrame(rows)
def pct(s, q): return float(s.quantile(q)) if len(s) else float("nan")
def agg(df):
    ok = df[df.status == 200]
    return dict(requests=len(df), ok=len(ok), s404=int((df.status == 404).sum()), s403=int((df.status == 403).sum()), s429=int((df.status == 429).sum()),
                s5xx=int(((df.status >= 500) & (df.status < 600)).sum()), conn_err=int((df.status == 0).sum()), stub=int((df.status == 299).sum()), skipped=int((df.status == -1).sum()),
                mb=round(ok.bytes.sum() / 1e6, 2), kb_per_file=round(ok.bytes.mean() / 1e3, 1) if len(ok) else 0, p50=round(pct(ok.secs, .5), 2), p95=round(pct(ok.secs, .95), 2),
                retries=int((df.attempts - 1).sum()))
fam = st[~st.tag.str.startswith(("bench", "diag7", "probe"))].copy() if len(st) else st
per_src = {}
for (tagp, src), g in fam.groupby([fam.tag.str.replace(r"-\d+$", "", regex=True), "source"]):
    if src == "prime": continue
    a = agg(g)
    # wall: slowest shard end time of that stage
    wall = g.groupby("tag").apply(lambda x: (x.t + x.secs).max()).max()
    a["stage"] = tagp; a["wall_s"] = round(float(wall), 1)
    per_src[f"{tagp}/{src}"] = a
# raw storage on disk + rows
def rows_of(path):
    try:
        raw = open(path, "rb").read()
        if path.endswith(".gz"): raw = gzip.decompress(raw)
        name = path[:-3] if path.endswith(".gz") else path
        if name.endswith((".csv", ".dat", ".txt")): return raw.count(b"\n"), len(raw)
        if name.endswith(".json"):
            j = json.loads(raw)
            if isinstance(j, list): return len(j), len(raw)
            if isinstance(j, dict):
                for v in j.values():
                    if isinstance(v, list): return len(v), len(raw)
            return 1, len(raw)
        if name.endswith(".zip"):
            z = zipfile.ZipFile(io.BytesIO(raw)); return sum(zi.file_size for zi in z.infolist()) // 1, len(raw)
        return 1, len(raw)
    except Exception: return 0, 0
raw_by = collections.defaultdict(lambda: dict(files=0, gz_mb=0.0, raw_mb=0.0, rows=0))
for p in glob.glob(f"{inp}/*/**/*", recursive=True):
    if not os.path.isfile(p): continue
    rel = p[len(inp) + 1:].split("/")
    if rel[1].startswith(("stats-", "stop-", "wall-", "pr-members", "latest.json", "probe", "diag7", "xbrl-index", "model", "table", "universe", "prices_raw")) or rel[0] in ("models", "universe"): continue
    src = rel[1]
    if rel[0].startswith(("daily", "latest", "xbrl", "nav", "models")) is False: continue
    r, rb = rows_of(p)
    b = raw_by[src]; b["files"] += 1; b["gz_mb"] += os.path.getsize(p) / 1e6; b["raw_mb"] += rb / 1e6; b["rows"] += r
raw_by = {k: {kk: (round(vv, 2) if isinstance(vv, float) else vv) for kk, vv in v.items()} for k, v in raw_by.items()}
# ---------- bench ----------
bench = []
for cfg in ["1x1", "1x4", "5x4", "20x4"]:
    n, t = map(int, cfg.split("x"))
    for kind in ("arch", "json"):
        df = st[st.tag.str.match(rf"bench-{cfg}-\d+-{kind}$")] if len(st) else st
        if not len(df): continue
        walls = [J(p, {}) for p in glob.glob(f"{inp}/bench-{cfg}-*/wall-*.json")]
        wmax = max((w.get(f"{kind}_wall", 0) for w in walls), default=0)
        stops = [w.get(f"{kind}_stop") for w in walls if w.get(f"{kind}_stop")]
        a = agg(df)
        thr = a["ok"] / wmax if wmax else 0
        bench.append(dict(config=cfg, endpoint="archives (sec_bhavdata)" if kind == "arch" else "NSE JSON API (announcements/day)", runners=n, threads=t, **a,
                          wall_s=round(wmax, 1), files_per_s=round(thr, 2), mb_per_s=round(a["mb"] / wmax, 2) if wmax else 0, throttled_shards=len(stops),
                          first_stop=(min(stops, key=lambda s: s["at_request"]) if stops else None)))
bdf = pd.DataFrame(bench)
# ---------- load summaries ----------
U = J(glob.glob(f"{inp}/universe/universe-summary.json")[0]) if glob.glob(f"{inp}/universe/universe-summary.json") else {}
M = J(glob.glob(f"{inp}/models/model-summary.json")[0]) if glob.glob(f"{inp}/models/model-summary.json") else {}
D7 = J(glob.glob(f"{inp}/diag7/diag7.json")[0], []) if glob.glob(f"{inp}/diag7/diag7.json") else []
TS = J(glob.glob(f"{inp}/models/table-sizes.json")[0], {}) if glob.glob(f"{inp}/models/table-sizes.json") else {}
# ---------- extrapolation ----------
def best(kind):
    d = bdf[(bdf.endpoint.str.startswith("arch" if kind == "arch" else "NSE JSON")) & (bdf.throttled_shards == 0)] if len(bdf) else bdf
    if not len(d): return None
    return d.sort_values("files_per_s").iloc[-1].to_dict()
ba, bj = best("arch"), best("json")
def per_thread(b): return b["files_per_s"] / (b["runners"] * b["threads"]) if b else None
pta = per_thread(ba) or 0.5
ptj = per_thread(bj) or 0.5
def xb(stage, src):
    d = per_src.get(f"{stage}/{src}"); return d
x_files = per_src.get("xbrl-files/N12")
x_lat = (x_files["p50"] if x_files else 0.5)
RUN, THR = 20, 4
est = []
def add(name, items, per_item_s, threads=THR, note=""):
    secs = items * per_item_s / (RUN * threads)
    est.append(dict(item=name, items=items, per_item_s=round(per_item_s, 3), wall_min_20_runners=round(secs / 60, 1), note=note))
dly = per_src.get("daily/N1"); dly_lat = dly["p50"] if dly else 0.4
add("Prices: 20 years of NSE daily files (1 file/day)", 20 * 248, max(dly_lat, 1 / max(pta, .01) if False else dly_lat), note="latency per file measured in the daily stage; 4 threads per runner")
add("Prices: 20 years of BSE daily files", 20 * 248, dly_lat, note="BSE host throttling not tested at scale")
add("Index closes + PR zip (2 more files/day)", 2 * 20 * 248, dly_lat)
add("Whole-market XBRL: ~190k filings (10 years, quarterly + annual)", 190_000, x_lat, note="p50 latency of XBRL file measured in the xbrl stage")
add("Results index calls (one per symbol x 2 periods, ~3,800 symbols)", 7600, 1.1, threads=1, note="NSE JSON polite spacing 1.1 s per runner")
nav = per_src.get("nav/F2")
nav_s = (nav["wall_s"] / max(1, nav["ok"]) * 3) if nav and nav["ok"] else 60
nav_mb = (nav["mb"] / nav["ok"]) if nav and nav["ok"] else 70
add("NAV history since 2006 (81 chunks of 90 days, 3 parallel downloads per runner)", 81, nav_s, threads=3, note=f"measured about {nav_mb:.0f} MB per 90-day chunk now; older chunks are smaller")
rows_parse = U.get("price_rows", 0)
est_total = sum(e["wall_min_20_runners"] for e in est)
parse_min = 0
# ---------- markdown ----------
def md_table(df, cols=None):
    if df is None or not len(df): return "(no data)\n"
    cols = cols or list(df.columns)
    s = "| " + " | ".join(cols) + " |\n|" + "---|" * len(cols) + "\n"
    for _, r in df.iterrows(): s += "| " + " | ".join(str(r[c]) if not (isinstance(r[c], float) and math.isnan(r[c])) else "" for c in cols) + " |\n"
    return s
L = []
L.append("# Data trial: sources, throughput, master list, tables, methods\n")
L.append("Throwaway trial on GitHub Actions (public repo, no secrets, no Cloudflare, no model calls). Nothing here is merged. Numbers below were measured by the workflow runs on branch `trial/data`.\n")
L.append(f"Latest published market day: **{M.get('latest_day', U.get('last'))}**. Price history in the trial: {U.get('first')} to {U.get('last')} ({U.get('trading_days')} trading days, {U.get('price_rows')} rows, {U.get('symbols')} NSE symbols).\n")
L.append("## 1. Universe\n")
L.append(f"- Stocks: top **{U.get('universe')}** NSE symbols (series EQ/BE/BZ) by 6-month average traded value over {U.get('window_days')} days; #1 = Rs {U.get('turnover_1st_lakh', 0)/100:,.0f} crore a day, #500 = Rs {U.get('turnover_500th_lakh', 0)/100:,.1f} crore a day. {U.get('universe_no_isin')} lack an ISIN in EQUITY_L.")
fnd = M.get("funds", {})
L.append(f"- Funds: {fnd.get('schemes')} schemes in NAVAll from {fnd.get('amcs')} fund houses; plans {fnd.get('plans')}. Proving set: {fnd.get('proving_funds')} funds in {fnd.get('proving_categories')} equity/hybrid categories. Basis: {fnd.get('proving_basis')}.\n")
L.append("## 2. Per-source results\n")
L.append("Request counts, bytes and latencies come from the fetch logs. `kb/file` is the mean size of an OK response. `wall` is the slowest shard's finish time for that stage. 404 is a normal answer for weekends, holidays and not-yet-published days.\n")
ps = pd.DataFrame([dict(stage_source=k, **v) for k, v in per_src.items()])
if len(ps):
    ps["raw_files_gz_mb_rows"] = ps["stage_source"].map(lambda k: (lambda r: f"{r['files']} files, {r['gz_mb']} MB gz, {r['rows']} rows" if r else "")(raw_by.get(k.split('/')[1])))
    L.append(md_table(ps, ["stage_source", "requests", "ok", "s404", "s403", "s429", "s5xx", "conn_err", "stub", "mb", "kb_per_file", "p50", "p95", "wall_s", "raw_files_gz_mb_rows"]))
L.append("\nRaw storage by source (what was saved, gzip):\n")
rb = pd.DataFrame([dict(source=k, **v) for k, v in sorted(raw_by.items())]); L.append(md_table(rb))
L.append("\n## 3. Parallel throughput\n")
L.append("Each runner repeats a fixed workload (60 archive files, 16 JSON calls) so N runners test N distinct IPs hitting NSE together. A configuration stops at 3 consecutive 403/429/503 answers. Archive = `nsearchives` sec_bhavdata_full dated files from the last ~4 years; JSON = `corporate-announcements` one-day windows (about 600 KB each), no spacing between calls.\n")
L.append(md_table(bdf, ["config", "endpoint", "requests", "ok", "s404", "s403", "s429", "s5xx", "conn_err", "wall_s", "files_per_s", "mb_per_s", "p50", "p95", "throttled_shards", "first_stop"]))
if ba: L.append(f"\nRecommended archive fan-out: **{ba['runners']} runners x {ba['threads']} threads** is the widest configuration measured without throttling ({ba['files_per_s']} files/s, {ba['mb_per_s']} MB/s).")
if bj: L.append(f"\nRecommended NSE JSON fan-out: **{bj['runners']} runners x {bj['threads']} threads** is the widest measured without throttling ({bj['files_per_s']} calls/s). The daily stages used 1 thread with 1.1 s spacing per runner.")
L.append("\n## 4. Full-history rebuild estimate (target: under 1 hour on 20 runners)\n")
L.append("Wall minutes if the work is split over 20 runners x 4 threads at the latencies measured above (per-item latency x items / (runners x threads)). Fetch only; add parse/write time below.\n")
L.append(md_table(pd.DataFrame(est)))
L.append(f"\nSum if run one after another: **{est_total:.0f} minutes**. If the lanes share the 20 runners the total is the same work; the biggest lane is {max(est, key=lambda e: e['wall_min_20_runners'])['item']}.\n")
bp = M.get("build_secs", {})
L.append(f"Parse and write time measured in the build jobs (13 months of daily files, one runner): {bp}.\n")
L.append("## 5. Master list and cross-checks\n")
L.append("```json\n" + json.dumps({k: M.get(k) for k in ("master", "nse_vs_bse", "mcap_check", "udiff_columns")}, indent=1, default=str)[:5000] + "\n```\n")
L.append("### Coverage of the 500-stock universe by source\n")
cov = M.get("coverage", {})
L.append(md_table(pd.DataFrame([dict(source=k, **v) for k, v in cov.items()])))
L.append("## 6. Model tables\n")
tbl = [dict(table=k, mb=round(v / 1e6, 2)) for k, v in TS.items()]
L.append(md_table(pd.DataFrame(tbl)))
for k in ("corporate_actions", "fundamentals", "shareholding", "pledge_join", "fund_nav", "aum", "mfapi_check", "errors"):
    L.append(f"**{k}**: `{json.dumps(M.get(k), default=str)[:1400]}`\n")
L.append("## 7. Methods and red flags\n")
for k in ("momentum", "earnings_yield", "red_flags", "red_flag_sensitivity"):
    L.append(f"**{k}**: `{json.dumps(M.get(k), default=str)[:1800]}`\n")
L.append("## 8. Issue 7: empty NSE dated windows (results index, insider trades)\n")
d7 = pd.DataFrame([{k: v for k, v in r.items() if k in ("name", "status", "rows", "bytes", "toDate_counter", "head")} for r in D7])
L.append(md_table(d7))
for fn in ("diag7-findings.md", "caveats.md"):
    p = os.path.join(os.path.dirname(__file__), "..", fn)
    if os.path.exists(p): L.append("\n" + open(p).read() + "\n")
open(f"{out}/REPORT.md", "w").write("\n".join(L))
nodes_stats = {}
for k, v in per_src.items():
    stage, src = k.split("/")
    nodes_stats.setdefault(src, {}).update(dict(requests=v["requests"], ok=v["ok"], mb=v["mb"], kb_per_file=v["kb_per_file"], p50_s=v["p50"]))
for k, v in raw_by.items(): nodes_stats.setdefault(k, {}).update(dict(rows=v["rows"], raw_files=v["files"], gz_mb=v["gz_mb"]))
fm = flowmap.build(nodes_stats)
json.dump(fm, open(f"{out}/flow.json", "w"), indent=1)
json.dump(dict(per_src=per_src, bench=bench, est=est, raw=raw_by), open(f"{out}/stats-summary.json", "w"), indent=1, default=str)
print("report ok", len(L))
