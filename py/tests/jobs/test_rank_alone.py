"""rank on a small stock panel built in memory, with no other Job imported or run (#622). Seams: `import stockpilot.jobs.rank` and
`rank.ranking_of(model)` over a model whose tables are plain row lists."""
import subprocess
import sys
from datetime import date, timedelta

import numpy as np
import pyarrow as pa

from stockpilot.jobs import rank


def test_importing_the_rank_imports_no_other_job():
    code = "import sys, stockpilot.jobs.rank; print(sorted(m for m in sys.modules if m.startswith('stockpilot.jobs.') and not m.startswith('stockpilot.jobs.rank')))"
    out = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, check=True).stdout.strip()
    assert out == "[]"


class MemoryModel:
    """The model tables as row lists: the part of `ModelReader` a Job reads through."""

    def __init__(self, tables):
        self.tables = tables

    def table(self, name, columns=None, since=None, as_of=None):
        rows = self.tables.get(name, [])
        cols = columns or (list(rows[0]) if rows else [])
        return pa.table({c: [r[c] for r in rows] for c in cols})

    def rows(self, name, columns=None, since=None, as_of=None):
        return self.table(name, columns).to_pylist()


def trading_days(n):
    day, out = date(2025, 1, 1), []
    while len(out) < n:
        if day.weekday() < 5:
            out.append(day)
        day += timedelta(days=1)
    return out


def small_panel(stocks=12, days=300):
    rng = np.random.default_rng(7)
    dates = trading_days(days)
    prices, masters = [], []
    for s in range(stocks):
        isin, symbol = f"INE00{s:04d}", f"STK{s:02d}"
        masters.append({"isin": isin, "name": f"Stock {s}", "industry": "Information Technology", "kind": "stock"})
        close = 100.0 * np.exp(np.cumsum(rng.normal(0.0005 * (s - stocks / 2), 0.01, days)))
        for i, d in enumerate(dates):
            prev = close[i - 1] if i else close[i]
            prices.append({"date": d, "isin": isin, "symbol": symbol, "series": "EQ", "exchange": "NSE", "open": close[i], "high": close[i], "low": close[i], "close": float(close[i]),
                           "prev_close": float(prev), "volume": 1000, "turnover": 5e7, "delivery_pct": 40.0})
    nifty = [{"date": d, "index": "Nifty 50", "close": 20000.0 + i} for i, d in enumerate(dates)]
    return MemoryModel({"prices_raw": prices, "master": masters, "index_levels": nifty, "flows": [], "surveillance": [], "corporate_actions": []})


def test_the_rank_ranks_a_small_in_memory_panel():
    body = rank.ranking_of(small_panel())
    assert body["universe"] == 12 and body["as_of"] == trading_days(300)[-1].isoformat()
    ranked = body["stocks"]
    assert [s["rank"] for s in ranked] == list(range(1, len(ranked) + 1)) and len(ranked) == 12
