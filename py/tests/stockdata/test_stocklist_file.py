import base64
import gzip
import hashlib
import json

from stockpilot.jobs.universe import stocklist_file

ROWS = [
    {"id": "NSE:B", "symbol": "B", "exchange": "NSE", "segment": "NSE", "name": "B Co", "isin": "X", "aliases": "b co|b", "status": "listed"},
    {"id": "BSE:A", "symbol": "A", "exchange": "BSE", "segment": "BSE", "name": "A Co", "isin": "Y", "aliases": "a co|a", "status": "delisted"},
]


def test_stocklist_file_is_slim_sorted_gzip_with_hash_in_its_name():
    gz, meta = stocklist_file(ROWS, "universe-20261129-aaaa1111", "2026-11-29")
    body = gzip.decompress(gz)
    assert hashlib.sha256(body).hexdigest() == meta["sha256"]
    assert meta["name"] == f"stocklist.{meta['sha256'][:12]}.json" and meta["rows"] == 2
    doc = json.loads(body)
    assert doc["run_id"] == "universe-20261129-aaaa1111"
    assert [r["symbol"] for r in doc["rows"]] == ["A", "B"]
    assert set(doc["rows"][0]) == {"symbol", "name", "exchange", "segment", "aliases", "status"}  # no isin, no id
    assert stocklist_file(ROWS, "universe-20261129-aaaa1111", "2026-11-29") == (gz, meta)  # deterministic
    assert base64.b64decode(base64.b64encode(gz)) == gz
