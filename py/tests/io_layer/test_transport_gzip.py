import gzip
import io
from email.message import Message

from stockpilot.io import door
from stockpilot.platform import client


def test_a_gzipped_published_file_is_read_like_a_plain_one(monkeypatch):
    class Answer(io.BytesIO):
        status = 200
        headers = Message()

    monkeypatch.setattr(client.urllib.request, "urlopen", lambda req, timeout: Answer(gzip.compress(b'{"rows": [1]}')))
    assert door.outbound()("GET", "https://example.invalid/data/x.json", {}, None) == (200, {"rows": [1]})


def _refusal(monkeypatch, code, body):
    import urllib.error

    def refuse(req, timeout):
        raise urllib.error.HTTPError(req.full_url, code, "refused", Message(), io.BytesIO(body))  # type: ignore[arg-type]

    monkeypatch.setattr(client.urllib.request, "urlopen", refuse)


def test_a_refusal_keeps_the_servers_json_reason(monkeypatch):
    _refusal(monkeypatch, 413, b'{"error": "body too large: 2000000 bytes"}')
    assert door.outbound()("POST", "https://example.invalid/api/x", {}, b"{}") == (
        413, {"error": "body too large: 2000000 bytes"})


def test_a_refusal_that_is_not_json_keeps_its_text(monkeypatch):
    _refusal(monkeypatch, 409, b"<html>Conflict</html>")
    assert door.outbound()("GET", "https://example.invalid/api/x", {}, None) == (
        409, {"error": "<html>Conflict</html>"})


def test_a_refusal_with_an_empty_body_still_says_something(monkeypatch):
    _refusal(monkeypatch, 403, b"")
    status, body = door.outbound()("GET", "https://example.invalid/api/x", {}, None)
    assert status == 403 and body["error"]


def test_the_job_report_shows_the_reason_of_a_refused_request(monkeypatch, tmp_path):
    from types import SimpleNamespace

    from stockpilot.io import Door
    from stockpilot.platform import Job, run
    from stockpilot.platform.releases import DirReleases
    _refusal(monkeypatch, 413, b'{"error": "body too large"}')
    d = Door("https://x.invalid", "k")
    real = d.transport

    def transport(method, url, headers, body):  # only the Job's own request is refused; the health report succeeds
        if url.endswith("/api/money/probe"):
            return real(method, url, headers, body)
        return 200, {"status": "ok"}

    d.transport = transport
    job = Job.from_module("feeds", SimpleNamespace(run=lambda ctx: ctx.client._ok("/api/money/probe", {"a": 1})))
    [rep] = run([job], releases=DirReleases(tmp_path), env={}, door=d, end="2026-11-28")
    assert not rep.ok and "413: body too large" in rep.error


def test_a_door_answer_cut_off_midway_is_retried_and_a_server_error_too():
    """#645: the signed door's requests ride the outbound call, so a body cut off midway (599) or a 502 is asked again after a wait."""
    from stockpilot.platform.client import Response

    answers = [Response(599, b"body cut off: 3 of 90 bytes"), Response(502, b"<html>bad gateway</html>"), Response(200, b'{"ok": true}')]
    seen, sleeps = [], []

    def wire(req):
        seen.append((req.method, req.url, req.body, req.headers["x-signature"]))
        return answers.pop(0)

    send = door.outbound(sleep=sleeps.append, wire=wire)
    assert send("POST", "https://example.invalid/api/ingest", {"x-signature": "sig"}, b"{}") == (200, {"ok": True})
    assert len(seen) == 3 and len(sleeps) == 2 and all(s == ("POST", "https://example.invalid/api/ingest", b"{}", "sig") for s in seen)


def test_a_door_refusal_is_an_answer_asked_once():
    from stockpilot.platform.client import Response

    seen = []
    send = door.outbound(sleep=lambda s: None, wire=lambda req: seen.append(req) or Response(422, b'{"error": "bad row"}'))
    assert send("POST", "https://example.invalid/api/ingest", {}, b"{}") == (422, {"error": "bad row"})
    assert len(seen) == 1


def test_a_door_that_never_answers_ends_as_a_refusal_with_its_reason():
    from stockpilot.platform.client import Response

    send = door.outbound(sleep=lambda s: None, wire=lambda req: Response(599, b"timed out"))
    status, body = send("GET", "https://example.invalid/api/x", {}, None)
    assert status == 599 and "timed out" in body["error"]
