"""The door sink writes a key to the screen store through the signed door; a model table lists its days from the reader."""
import io
from datetime import date

import pyarrow as pa
import pyarrow.parquet as pq

from stockpilot.platform.publish import ModelReader
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import DoorSink


def test_the_door_sink_puts_a_key_through_the_client():
    class Client:
        def __init__(self):
            self.sent = []

        def put_screen(self, key, body):
            self.sent.append((key, body))

    client = Client()
    sink = DoorSink(client, "platform-1")
    sink.put("pointer:run", '{"run":"platform-1"}')
    assert sink.run_id == "platform-1" and client.sent == [("pointer:run", '{"run":"platform-1"}')]


def test_a_model_table_lists_its_days_oldest_first_from_a_day(tmp_path):
    store = DirReleases(tmp_path)
    buf = io.BytesIO()
    pq.write_table(pa.table({"date": pa.array([date(2026, 11, d) for d in (23, 20, 20, 27)], pa.date32())}), buf)
    store.put("model", "t.parquet", buf.getvalue())
    reader = ModelReader(store)
    assert reader.days("t") == ["2026-11-20", "2026-11-23", "2026-11-27"]
    assert reader.days("t", "2026-11-23") == ["2026-11-23", "2026-11-27"]
    assert reader.days("absent") == []
