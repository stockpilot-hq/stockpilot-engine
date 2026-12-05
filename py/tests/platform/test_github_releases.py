"""GithubReleases against a fake GitHub (#388): twenty legs of one run race to create the same `raw-<source>-<year>` release and to
upload the same asset. GitHub answers the loser `422 Unprocessable Entity`; an existing release or asset is done, never a failure."""
import io
import json
import urllib.error

import pytest

from stockpilot.platform.releases import GithubReleases


class FakeGithub:
    """The slice of the GitHub REST API the writer uses. `rival_creates` / `rival_uploads` list what another runner creates
    just before our own create or upload arrives (so ours is the duplicate)."""

    def __init__(self):
        self.releases: dict[str, dict] = {}
        self.assets: dict[int, dict[str, bytes]] = {}
        self.rival_creates: set[str] = set()
        self.rival_uploads: set[str] = set()
        self.calls: list[tuple[str, str]] = []

    def _new_release(self, tag):
        rid = len(self.releases) + 1
        self.releases[tag] = {"id": rid, "tag_name": tag}
        self.assets[rid] = {}

    def __call__(self, method, url, body=None, ctype="application/json", accept="application/vnd.github+json"):
        self.calls.append((method, url))
        err = lambda code: urllib.error.HTTPError(url, code, "x", {}, io.BytesIO(b'{"message":"Validation Failed"}'))  # noqa: E731
        if method == "GET" and "/releases/tags/" in url:
            tag = url.rsplit("/", 1)[-1]
            if tag not in self.releases:
                raise err(404)
            return json.dumps(self.releases[tag]).encode()
        if method == "POST" and url.endswith("/releases"):
            tag = json.loads(body)["tag_name"]
            if tag in self.rival_creates:
                self.rival_creates.discard(tag)
                self._new_release(tag)
            if tag in self.releases:
                raise err(422)
            self._new_release(tag)
            return json.dumps(self.releases[tag]).encode()
        if method == "GET" and "/assets?" in url:
            rid = int(url.split("/releases/")[1].split("/")[0])
            return json.dumps([{"name": n, "size": len(b), "url": f"https://api.github.com/assets/{rid}/{n}"} for n, b in self.assets[rid].items()]).encode()
        if method == "POST" and "uploads.github.com" in url:
            rid, name = int(url.split("/releases/")[1].split("/")[0]), url.split("name=")[1]
            if name in self.rival_uploads:
                self.rival_uploads.discard(name)
                self.assets[rid][name] = body
            if name in self.assets[rid]:
                raise err(422)
            self.assets[rid][name] = body
            return json.dumps({"name": name, "size": len(body), "url": f"https://api.github.com/assets/{rid}/{name}"}).encode()
        if method == "DELETE":
            rid, name = url.rsplit("/", 2)[1:]
            del self.assets[int(rid)][name]
            return b""
        raise AssertionError(f"unexpected call {method} {url}")


def releases(fake):
    return GithubReleases("o/r", "token", call=fake)


def test_a_release_another_leg_created_first_is_used_not_a_failure():
    fake = FakeGithub()
    fake.rival_creates.add("raw-n2-2006")
    store = releases(fake)
    store.put("raw-n2-2006", "a.gz", b"1")
    assert fake.assets[fake.releases["raw-n2-2006"]["id"]] == {"a.gz": b"1"}


def test_an_asset_another_runner_uploaded_first_counts_as_done():
    fake = FakeGithub()
    store = releases(fake)
    store.ensure("raw-n2-2006")
    fake.rival_uploads.add("a.gz")
    store.put("raw-n2-2006", "a.gz", b"same bytes")
    assert fake.assets[1] == {"a.gz": b"same bytes"}  # the rival's upload stays; ours was not retried or doubled
    assert "a.gz" in store.assets("raw-n2-2006")


def test_ensure_creates_a_release_once_and_is_safe_to_repeat():
    fake = FakeGithub()
    store = releases(fake)
    store.ensure("raw-n2-2006")
    store.ensure("raw-n2-2006")
    GithubReleases("o/r", "token", call=fake).ensure("raw-n2-2006")  # another process, the same release
    assert list(fake.releases) == ["raw-n2-2006"]


def test_a_422_that_leaves_no_such_asset_is_still_an_error():
    fake = FakeGithub()
    store = releases(fake)
    store.ensure("raw-n2-2006")
    real = fake.__call__

    def always_422(method, url, body=None, *a, **k):
        if method == "POST" and "uploads.github.com" in url:
            raise urllib.error.HTTPError(url, 422, "x", {}, io.BytesIO(b"{}"))
        return real(method, url, body, *a, **k)

    store = GithubReleases("o/r", "token", call=always_422)
    with pytest.raises(urllib.error.HTTPError):
        store.put("raw-n2-2006", "a.gz", b"1")


def test_a_refused_call_is_named_with_githubs_own_words(monkeypatch, capsys):
    import io
    import urllib.error
    import urllib.request

    import pytest

    from stockpilot.platform.releases import GithubReleases

    def refuse(req, timeout):
        raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {"Retry-After": "60"}, io.BytesIO(b'{"message":"secondary rate limit"}'))

    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    with pytest.raises(urllib.error.HTTPError):
        GithubReleases("o/r", token="t")._http("POST", "https://api.github.com/repos/o/r/releases")
    err = capsys.readouterr().err
    assert "POST https://api.github.com/repos/o/r/releases -> 403" in err and "secondary rate limit" in err and "60" in err
