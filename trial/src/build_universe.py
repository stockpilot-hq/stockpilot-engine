"""Parse daily bhavdata into prices_raw.parquet; pick top 500 by 6-month average traded value."""
import glob, gzip, io, json, sys, time, datetime as dt
T0 = time.time()
import pandas as pd

inp, out = sys.argv[1], sys.argv[2]
import os; os.makedirs(out, exist_ok=True)
frames = []
for p in sorted(glob.glob(f"{inp}/**/N1/*.csv.gz", recursive=True)):
    d = os.path.basename(p)[:10]
    df = pd.read_csv(io.BytesIO(gzip.open(p).read()), skipinitialspace=True, dtype=str)
    df.columns = [c.strip() for c in df.columns]
    df["date"] = pd.to_datetime(df["DATE1"].str.strip(), format="%d-%b-%Y", errors="coerce")
    frames.append(df)
raw = pd.concat(frames, ignore_index=True)
raw = raw.drop_duplicates(["SYMBOL", "SERIES", "date"])
num = {"PREV_CLOSE": "prev_close", "OPEN_PRICE": "open", "HIGH_PRICE": "high", "LOW_PRICE": "low", "LAST_PRICE": "last",
       "CLOSE_PRICE": "close", "AVG_PRICE": "avg", "TTL_TRD_QNTY": "volume", "TURNOVER_LACS": "turnover_lakh",
       "NO_OF_TRADES": "trades", "DELIV_QTY": "deliv_qty", "DELIV_PER": "deliv_pct"}
px = pd.DataFrame({"date": raw["date"], "symbol": raw["SYMBOL"].str.strip(), "series": raw["SERIES"].str.strip()})
for k, v in num.items():
    px[v] = pd.to_numeric(raw[k].str.strip().replace("-", float("nan")), errors="coerce")
px = px.dropna(subset=["date", "close"]).sort_values(["symbol", "series", "date"]).reset_index(drop=True)
px.to_parquet(f"{out}/prices_raw.parquet", index=False)
latest = px["date"].max(); start = latest - pd.Timedelta(days=183)
w = px[(px["date"] > start) & px["series"].isin(["EQ", "BE", "BZ"])]
ndays = w["date"].nunique()
g = w.groupby("symbol").agg(avg_turnover_lakh=("turnover_lakh", "mean"), days=("date", "nunique"), last_close=("close", "last"))
g = g[g["days"] >= 0.5 * ndays].sort_values("avg_turnover_lakh", ascending=False).head(500)
eq = pd.read_csv(io.BytesIO(gzip.open(glob.glob(f"{inp}/**/N8/EQUITY_L.csv.gz", recursive=True)[0]).read()), skipinitialspace=True)
eq.columns = [c.strip() for c in eq.columns]
g = g.reset_index().merge(eq[["SYMBOL", "NAME OF COMPANY", "ISIN NUMBER"]].rename(columns={"SYMBOL": "symbol", "NAME OF COMPANY": "name", "ISIN NUMBER": "isin"}), on="symbol", how="left")
g.to_csv(f"{out}/universe.csv", index=False)
summ = dict(price_rows=len(px), symbols=int(px.symbol.nunique()), trading_days=int(px.date.nunique()), first=str(px.date.min().date()), last=str(latest.date()),
            window_days=int(ndays), universe=len(g), universe_no_isin=int(g["isin"].isna().sum()), turnover_500th_lakh=float(g.avg_turnover_lakh.iloc[-1]), turnover_1st_lakh=float(g.avg_turnover_lakh.iloc[0]),
            series_counts=px.series.value_counts().head(8).to_dict())
summ["parse_secs"] = round(time.time() - T0, 1)
json.dump(summ, open(f"{out}/universe-summary.json", "w"), indent=1, default=str)
print(summ)
