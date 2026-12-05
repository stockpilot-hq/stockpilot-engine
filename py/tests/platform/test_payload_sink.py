"""The door sink sends one Part `body` of dataset `payload_<key>` and finishes the run; a refused finish is an error."""
import io
from datetime import date

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from stockpilot.platform.publish import DoorSink, ModelReader
from stockpilot.platform.releases import DirReleases


class FakeClient:
    def __init__(self, published=True):
        self.calls, self.published = [], published

    def publish_parts(self, dataset, run_id, parts):
        self.calls.append(("parts", dataset, run_id, parts))
        return {"written": 1, "unchanged": 0}

    def publish_finish(self, dataset, run_id, **extra):
        self.calls.append(("finish", dataset, run_id, extra))
        return {"published": self.published, "reason": None if self.published else "held back"}


ENV = {"key": "market", "as_of": "2026-11-20", "built_at": "t", "hash": "ab" * 32, "body": {}}


def test_envelope_goes_in_as_one_part_then_the_run_finishes():
    c = FakeClient()
    DoorSink(c, "platform-1", lambda: "now").publish("market", ENV)
    (_, ds, run, parts), (_, ds2, run2, extra) = c.calls
    assert ds == ds2 == "payload_market" and run == run2 == "platform-1-abababab"
    assert parts == {"body": ENV} and extra["rows"] == 1 and extra["as_of"] == "2026-11-20"


def test_stock_parts_go_in_under_the_price_days_run_then_the_run_finishes():
    c = FakeClient()
    parts = {"reliance.chart": {"key": "stock", "hash": "ab" * 32}, "reliance.head": {"key": "stock", "hash": "cd" * 32}}
    DoorSink(c, "platform-1", lambda: "now").publish_stock("2026-12-03", parts)
    (_, ds, run, sent), (_, ds2, run2, extra) = c.calls
    assert ds == ds2 == "payload_stock" and run == run2 == "stock-2026-12-03"
    assert sent == parts and extra["rows"] == 2 and extra["as_of"] == "2026-12-03"
    with pytest.raises(RuntimeError, match="held back"):
        DoorSink(FakeClient(published=False), "p", lambda: "now").publish_stock("2026-12-03", parts)


def test_a_refused_finish_raises():
    with pytest.raises(RuntimeError, match="held back"):
        DoorSink(FakeClient(published=False), "p", lambda: "now").publish("market", ENV)


def test_a_model_table_lists_its_days_oldest_first_from_a_day(tmp_path):
    store = DirReleases(tmp_path)
    buf = io.BytesIO()
    pq.write_table(pa.table({"date": pa.array([date(2026, 11, d) for d in (23, 20, 20, 27)], pa.date32())}), buf)
    store.put("model", "t.parquet", buf.getvalue())
    reader = ModelReader(store)
    assert reader.days("t") == ["2026-11-20", "2026-11-23", "2026-11-27"]
    assert reader.days("t", "2026-11-23") == ["2026-11-23", "2026-11-27"]
    assert reader.days("absent") == []
