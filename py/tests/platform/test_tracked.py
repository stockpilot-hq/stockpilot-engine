"""The owners' tracked stocks, from the Worker's signed read (the seam `model_read` and `recompute` share)."""
from stockpilot.io import Door
from stockpilot.platform.tracked import tracked


def test_the_tracked_stocks_come_from_the_workers_signed_read_symbols_placed_through_the_master_list():
    seen = []

    def transport(method, url, headers, body):
        seen.append((method, url, bool(headers.get("x-signature"))))
        return 200, {"symbols": ["AAA", "NOPE"], "isins": ["isin-b"]}

    master = [{"nse_symbol": "AAA", "isin": "isin-a", "delisted_on": None}, {"nse_symbol": "ZZZ", "isin": "isin-z", "delisted_on": None}]
    assert tracked(master, Door("https://w", "key", transport)) == {"isin-a", "isin-b"}
    assert seen == [("GET", "https://w/api/ingest/tracked", True)]


def test_without_a_worker_the_owners_lists_are_unknown(monkeypatch):
    monkeypatch.delenv("STOCKPILOT_API_URL", raising=False)
    assert tracked([]) is None
