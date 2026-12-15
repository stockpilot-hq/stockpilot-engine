"""The signed Worker client (`stockpilot.io`): a Job's health report, kept whole up to what the Worker accepts."""
import json

from fake_runtime_worker import KEY

from stockpilot.io import Door, JobClient


def test_a_job_report_keeps_a_detail_naming_many_misses_whole():
    names = ", ".join(f"ZQX{i:03d}" for i in range(150))
    detail = f"missed {names}"
    assert 300 < len(detail) < 2000
    sent = []

    def spy(method, url, headers, body):
        sent.append(json.loads(body))
        return 200, {"status": "ok"}

    JobClient(Door("https://x.invalid", KEY, spy)).report("usprices", "ok", 0, detail)
    assert sent[0]["detail"] == detail
    JobClient(Door("https://x.invalid", KEY, spy)).report("usprices", "ok", 0, "z" * 2500)
    assert len(sent[1]["detail"]) == 2000


def test_a_request_is_signed_with_the_door_key_over_its_body():
    seen = []
    door = Door("https://x.invalid", KEY, lambda m, u, h, b: (seen.append(h) or (200, {})))
    JobClient(door).post("/api/x", {"a": 1})
    assert seen[0]["x-signature"] == door.sign(json.dumps({"a": 1}).encode())
