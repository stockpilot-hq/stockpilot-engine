"""R38: the screen Job stores its file with the Worker, and fills quality and value from facts so stocks can pass."""
import base64
import gzip
import hashlib
from datetime import date
from types import SimpleNamespace

from stockpilot.jobs import screen


class Client:
    def __init__(self):
        self.calls = []

    def _ok(self, path, body=None, method="POST"):
        self.calls.append((path, body))
        return {}

    def publish_finish(self, dataset, run_id, **kw):
        self.calls.append(("finish", kw))
        return {"published": True}


def ctx():
    c = SimpleNamespace(client=Client(), run_id="screen-1", range=SimpleNamespace(end=date(2026, 11, 29)),
                        progress=SimpleNamespace(line=lambda *a, **k: None), parts=[])
    c.publish_parts = lambda dataset, rows, as_of: c.parts.append((dataset, len(rows), as_of))  # the ranks as parts (D4)
    return c


def test_figures_fall_back_to_facts_and_keep_forecast_values():
    r = {"signals": {"momentum": 0.4, "low_volatility": 0.2, "quality": None, "sector_value": None}}
    assert screen.figures(r, {"roe_pct": 15.0, "roce_pct": 9.0, "pe": 20.0}) == {"quality": 15.0, "value": -20.0, "momentum": 0.4, "risk": 0.2, "liquidity": None}
    assert screen.figures(r, {"roe_pct": None, "roce_pct": 9.0, "pe": -3.0})["value"] is None
    assert screen.figures(r, {"roe_pct": None, "roce_pct": 9.0, "pe": -3.0})["quality"] == 9.0
    kept = {"signals": {"quality": 0.7, "sector_value": 0.6, "momentum": 0.1, "low_volatility": 0.1}}
    assert screen.figures(kept, {"roe_pct": 1, "pe": 1})["quality"] == 0.7
    assert screen.figures(r, None)["quality"] is None


def test_stocks_with_only_the_forecast_figures_and_no_sector_are_still_ranked():
    results = [{"symbol": f"S{i}", "exchange": "NSE", "signals": {"momentum": i / 10, "low_volatility": i / 10}} for i in range(5)]
    stocks = [{"symbol": r["symbol"], "exchange": "NSE", "industry": "", **screen.figures(r, None)} for r in results]
    rows = screen.rank(stocks)
    assert screen.summary(rows) == {"analysed": 5, "passed": 5}
    assert {r["industry"] for r in rows} == {screen.UNKNOWN_INDUSTRY}


def test_a_stock_with_one_figure_is_left_out_and_lone_sectors_are_too_small():
    rows = screen.rank([{"symbol": "A", "exchange": "NSE", "industry": "X", "quality": None, "value": None, "momentum": 1, "risk": None}]
                       + [{"symbol": s, "exchange": "NSE", "industry": "Y", "quality": 1, "value": 1, "momentum": 1, "risk": 1} for s in "BC"])
    assert {r["symbol"]: r["excluded"] for r in rows} == {"A": "too few figures", "B": "too few peers in its industry", "C": "too few peers in its industry"}


def test_a_barely_traded_stock_is_never_ranked_and_says_why():
    stocks = [{"symbol": s, "exchange": "NSE", "industry": "Y", "quality": 1, "value": 1, "momentum": 1, "risk": 1,
               **screen.figures({"signals": {"momentum": 1, "low_volatility": 1, "quality": 1, "sector_value": 1, "liquidity": liq}}, None)}
              for s, liq in (("A", 0.9), ("B", 0.8), ("C", 0.7), ("THIN", 0.69))]
    rows = {r["symbol"]: r for r in screen.rank(stocks)}
    assert rows["THIN"]["excluded"] == "traded too little" and rows["THIN"]["rank"] is None
    assert sorted(r["rank"] for r in rows.values() if r["rank"]) == [1, 2, 3]


def test_run_uploads_the_gzip_file_before_finishing(tmp_path):
    c = ctx()
    stocks = [{"symbol": f"S{i}", "exchange": "NSE", "industry": "X", "quality": i, "value": i, "momentum": i, "risk": i} for i in range(4)]
    assert screen.run(c, stocks, tmp_path) == "screened 4 stocks, 4 passed"
    (path, body), (kind, _) = c.client.calls
    assert path == "/api/publish/file" and kind == "finish"
    raw = gzip.decompress(base64.b64decode(body["gz_b64"]))
    assert hashlib.sha256(raw).hexdigest() == body["sha256"]
    assert body["name"] == f"screen.{body['sha256'][:12]}.json"
    assert c.parts == [("screen", 4, "2026-11-29")]  # every ranked stock goes into the night's parts
