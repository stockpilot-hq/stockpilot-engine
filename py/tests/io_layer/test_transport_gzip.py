import gzip
import io

from stockpilot.io import door


def test_a_gzipped_published_file_is_read_like_a_plain_one(monkeypatch):
    class Answer(io.BytesIO):
        status = 200

    monkeypatch.setattr(door.urllib.request, "urlopen", lambda req, timeout: Answer(gzip.compress(b'{"rows": [1]}')))
    assert door.urllib_transport("GET", "https://example.invalid/data/x.json", {}, None) == (200, {"rows": [1]})


def _refusal(monkeypatch, code, body):
    import urllib.error

    def refuse(req, timeout):
        raise urllib.error.HTTPError(req.full_url, code, "refused", {}, io.BytesIO(body))  # type: ignore[arg-type]

    monkeypatch.setattr(door.urllib.request, "urlopen", refuse)


def test_a_refusal_keeps_the_servers_json_reason(monkeypatch):
    _refusal(monkeypatch, 413, b'{"error": "body too large: 2000000 bytes"}')
    assert door.urllib_transport("POST", "https://example.invalid/api/x", {}, b"{}") == (
        413, {"error": "body too large: 2000000 bytes"})


def test_a_refusal_that_is_not_json_keeps_its_text(monkeypatch):
    _refusal(monkeypatch, 502, b"<html>Bad gateway</html>")
    assert door.urllib_transport("GET", "https://example.invalid/api/x", {}, None) == (
        502, {"error": "<html>Bad gateway</html>"})


def test_a_refusal_with_an_empty_body_still_says_something(monkeypatch):
    _refusal(monkeypatch, 403, b"")
    status, body = door.urllib_transport("GET", "https://example.invalid/api/x", {}, None)
    assert status == 403 and body["error"]


def test_the_job_log_shows_the_reason_of_a_refused_request(monkeypatch):
    from stockpilot.io import Door
    from stockpilot.runtime import run_job
    _refusal(monkeypatch, 413, b'{"error": "body too large"}')
    out = io.StringIO()
    d = Door("https://x.invalid", "k")
    real = d.transport

    def transport(method, url, headers, body):  # only the Job's own request is refused; begin/end/report succeed
        if url.endswith("/api/money/probe"):
            return real(method, url, headers, body)
        return 200, {"run_id": "r", "ok": True, "status": "done"}

    d.transport = transport
    import pytest
    with pytest.raises(RuntimeError, match="body too large"):
        run_job("lists", lambda ctx: ctx.client._ok("/api/money/probe", {"a": 1}), door=d, day="2026-11-28", out=out)
    assert "413: body too large" in out.getvalue()
