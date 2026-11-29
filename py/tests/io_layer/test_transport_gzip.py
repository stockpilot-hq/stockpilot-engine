import gzip
import io

from stockpilot.io import door


def test_a_gzipped_published_file_is_read_like_a_plain_one(monkeypatch):
    class Answer(io.BytesIO):
        status = 200

    monkeypatch.setattr(door.urllib.request, "urlopen", lambda req, timeout: Answer(gzip.compress(b'{"rows": [1]}')))
    assert door.urllib_transport("GET", "https://example.invalid/data/x.json", {}, None) == (200, {"rows": [1]})
