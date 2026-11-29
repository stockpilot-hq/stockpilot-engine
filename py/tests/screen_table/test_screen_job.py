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
    return SimpleNamespace(client=Client(), run_id="screen-1", range=SimpleNamespace(end=date(2026, 11, 29)),
                           progress=SimpleNamespace(line=lambda *a, **k: None))


def test_figures_fall_back_to_facts_and_keep_forecast_values():
    r = {"signals": {"momentum": 0.4, "low_volatility": 0.2, "quality": None, "sector_value": None}}
    assert screen.figures(r, {"roe_pct": 15.0, "roce_pct": 9.0, "pe": 20.0}) == {"quality": 15.0, "value": -20.0, "momentum": 0.4, "risk": 0.2}
    assert screen.figures(r, {"roe_pct": None, "roce_pct": 9.0, "pe": -3.0})["value"] is None
    assert screen.figures(r, {"roe_pct": None, "roce_pct": 9.0, "pe": -3.0})["quality"] == 9.0
    kept = {"signals": {"quality": 0.7, "sector_value": 0.6, "momentum": 0.1, "low_volatility": 0.1}}
    assert screen.figures(kept, {"roe_pct": 1, "pe": 1})["quality"] == 0.7
    assert screen.figures(r, None)["quality"] is None


def test_with_only_two_forecast_figures_nothing_passes_but_facts_make_stocks_pass():
    results = [{"symbol": f"S{i}", "exchange": "NSE", "signals": {"momentum": i / 10, "low_volatility": i / 10}} for i in range(5)]
    stocks = lambda facts: [{"symbol": r["symbol"], "exchange": "NSE", "industry": "X", **screen.figures(r, facts.get(r["symbol"]))} for r in results]
    assert screen.summary(screen.rank(stocks({})))["passed"] == 0
    facts = {f"S{i}": {"roe_pct": 10 + i, "pe": 10 + i} for i in range(5)}
    assert screen.summary(screen.rank(stocks(facts))) == {"analysed": 5, "passed": 5}


def test_run_uploads_the_gzip_file_before_finishing(tmp_path):
    c = ctx()
    stocks = [{"symbol": f"S{i}", "exchange": "NSE", "industry": "X", "quality": i, "value": i, "momentum": i, "risk": i} for i in range(4)]
    assert screen.run(c, stocks, tmp_path) == "screened 4 stocks, 4 passed"
    (path, body), (kind, _) = c.client.calls
    assert path == "/api/publish/file" and kind == "finish"
    raw = gzip.decompress(base64.b64decode(body["gz_b64"]))
    assert hashlib.sha256(raw).hexdigest() == body["sha256"]
    assert body["name"] == f"screen.{body['sha256'][:12]}.json"
