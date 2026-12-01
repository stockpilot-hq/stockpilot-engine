"""The door sink sends one Part `body` of dataset `payload_<key>` and finishes the run; a refused finish is an error."""
import pytest

from stockpilot.platform.publish import DoorSink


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


def test_a_refused_finish_raises():
    with pytest.raises(RuntimeError, match="held back"):
        DoorSink(FakeClient(published=False), "p", lambda: "now").publish("market", ENV)
