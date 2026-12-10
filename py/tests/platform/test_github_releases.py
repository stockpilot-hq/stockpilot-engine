"""GithubReleases against a fake GitHub (#388): twenty legs of one run race to create the same `raw-<source>-<year>` release and to
upload the same asset. GitHub answers the loser `422 Unprocessable Entity`; an existing release or asset is done, never a failure."""
import io
import urllib.error

import pytest
from fake_github import ASSETS_PER_PAGE, FakeGithub

from stockpilot.platform.releases import GithubReleases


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


def test_a_release_with_more_assets_than_one_answer_holds_is_listed_page_by_page():
    fake = FakeGithub()
    store = releases(fake)
    store.ensure("raw-n2-2006")
    for i in range(ASSETS_PER_PAGE + 20):
        fake.assets[1][f"a{i}"] = b"x"
    fresh = releases(fake)
    assert len(fresh.assets("raw-n2-2006")) == ASSETS_PER_PAGE + 20
    assert sum("/assets?" in u for _, u in fake.calls) == 2


def _vanishing_download(fake):
    """GitHub lists an asset whose download then answers 404 (deleted or replaced by another run between the listing and the read)."""
    def call(method, url, *a, **k):
        if "/download/" in url:
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, io.BytesIO(b""))
        return fake(method, url, *a, **k)
    return call


def test_a_failed_call_names_the_call_so_the_report_says_which_url_gave_the_404():
    fake = FakeGithub()
    GithubReleases("o/r", "token", call=fake).put("raw-n2-2024", "a.bin", b"1")
    store = GithubReleases("o/r", "token", call=_vanishing_download(fake))
    with pytest.raises(urllib.error.HTTPError) as err:
        store.get("raw-n2-2024", "a.bin")
    assert err.value.code == 404
    assert "GET" in str(err.value) and "/releases/download/raw-n2-2024/a.bin" in str(err.value) and "404" in str(err.value)


def test_an_asset_deleted_after_the_listing_reads_as_absent_not_as_a_failure():
    fake = FakeGithub()
    store = releases(fake)
    store.put("model", "a.json", b"1")
    store.put("model", "b.json", b"2")
    other = releases(fake)  # a second process deletes it behind this store's cached listing
    other.put("model", "a.json", b"3")
    assert store.get("model", "a.json") == b"3"  # a stale link is re-listed once
    for rid in fake.assets:
        fake.assets[rid].pop("b.json", None)
    assert store.get("model", "b.json") is None


def test_an_upload_cut_off_midway_reads_as_absent_and_is_replaced_by_the_next_put():
    fake = FakeGithub()
    store = releases(fake)
    store.put("model", "a.json", b"1")
    store._cache["model"]["a.json"]["state"] = "starter"
    assert store.get("model", "a.json") is None
    store.put("model", "a.json", b"2")
    assert store.get("model", "a.json") == b"2"
