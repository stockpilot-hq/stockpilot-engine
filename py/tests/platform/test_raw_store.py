"""The raw store (ADR 0022, #434): one bundle per source-year and leg, an index from file name to member, a bundle downloaded once per
run, and back-off on 403 and 429. Tested through the raw store port over both adapters: a local folder and a fake GitHub."""
import io
import json
import time
import zipfile

import pytest
from fake_github import FakeGithub

from stockpilot.platform.client import Response
from stockpilot.platform.raw_store import RawStore
from stockpilot.platform.releases import DirReleases, GithubError, GithubReleases

NSE = [f"raw-n2-{y}" for y in range(1994, 2027)]
BSE = [f"raw-n1-{y}" for y in range(2006, 2027)]


def github(fake, sleeps=None):
    return GithubReleases("o/r", "token", transport=fake, sleep=(sleeps.append if sleeps is not None else (lambda s: None)))


def test_a_leg_uploads_one_bundle_and_its_index_per_release_however_many_files(tmp_path):
    store = DirReleases(tmp_path)
    raw = RawStore(store)
    for i in range(50):
        raw.put("raw-n2-2020", f"2020-01-01-{i}-f.csv", f"body {i}".encode())
    raw.flush()
    names = sorted(store.assets("raw-n2-2020"))
    assert [n.rsplit(".", 1)[-1] for n in names] == ["json", "zip"]  # the index and the bundle
    assert store.puts == 2


def test_a_file_put_is_readable_at_once_and_after_a_fresh_start(tmp_path):
    store = DirReleases(tmp_path)
    raw = RawStore(store)
    raw.put("raw-n2-2020", "a", b"alpha")
    assert raw.has("raw-n2-2020", "a") and raw.get("raw-n2-2020", "a") == b"alpha"  # before the flush
    raw.flush()
    again = RawStore(store)
    assert again.has("raw-n2-2020", "a") and again.get("raw-n2-2020", "a") == b"alpha"
    assert not again.has("raw-n2-2020", "b") and again.get("raw-n2-2020", "b") is None
    assert not RawStore(store).has("raw-n2-1999", "a")


def test_a_store_that_keeps_nothing_serves_the_run_its_files_and_uploads_none(tmp_path):
    """The 15-minute news refresh (#446) must not add a bundle to a release 24 times a day (a release holds at most 1,000 assets)."""
    store = DirReleases(tmp_path)
    raw = RawStore(store, keep=False)
    raw.put("raw-n2-2020", "2020-01-01-f.csv", b"fetched now")
    assert raw.get("raw-n2-2020", "2020-01-01-f.csv") == b"fetched now"  # the run still reads what it fetched
    raw.flush()
    assert store.puts == 0 and store.assets("raw-n2-2020") == {}
    assert raw.get("raw-n2-2020", "2020-01-01-f.csv") == b"fetched now"  # still served after the flush


def test_the_bundles_of_two_legs_read_as_one_release_and_a_rerun_adds_nothing(tmp_path):
    store = DirReleases(tmp_path)
    for leg, name in enumerate(["a", "b"]):
        raw = RawStore(store)
        raw.put("raw-n2-2020", name, f"leg {leg}".encode())
        raw.flush()
    both = RawStore(store)
    assert both.get("raw-n2-2020", "a") == b"leg 0" and both.get("raw-n2-2020", "b") == b"leg 1"
    before = sorted(store.assets("raw-n2-2020"))
    rerun = RawStore(store)
    rerun.put("raw-n2-2020", "a", b"leg 0")
    rerun.flush()
    assert sorted(store.assets("raw-n2-2020")) == before


def test_a_bundle_is_downloaded_once_however_many_members_are_read():
    fake = FakeGithub()
    store = github(fake)
    writer = RawStore(store)
    for i in range(20):
        writer.put("raw-n2-2020", f"f{i}", b"x" * 100)
    writer.flush()
    fake.calls.clear()
    reader = RawStore(github(fake))
    assert all(reader.get("raw-n2-2020", f"f{i}") == b"x" * 100 for i in range(20))
    downloads = [u for _, u in fake.calls if "/download/" in u and u.endswith(".zip")]
    assert len(downloads) == 1


def test_a_bundle_whose_index_never_arrived_is_not_read(tmp_path):
    store = DirReleases(tmp_path)
    raw = RawStore(store)
    raw.put("raw-n2-2020", "a", b"alpha")
    raw.flush()
    [index] = [n for n in store.assets("raw-n2-2020") if n.endswith(".index.json")]
    (tmp_path / "raw-n2-2020" / index).unlink()  # the leg died between the two uploads
    assert not RawStore(store).has("raw-n2-2020", "a")


def test_a_full_read_of_nse_1994_to_2026_and_bse_2006_to_2026_uses_fewer_than_200_api_calls():
    fake = FakeGithub()
    writer_store = github(fake)
    writer_store.ensure_all(NSE + BSE)
    for leg in range(3):  # three legs each leave a bundle in every release
        writer = RawStore(writer_store)
        for tag in NSE + BSE:
            writer.put(tag, f"leg{leg}-{tag}", f"{leg}".encode() * 10)
        writer.flush()
    fake.calls.clear()
    reader = RawStore(github(fake))
    for tag in NSE + BSE:
        for leg in range(3):
            assert reader.get(tag, f"leg{leg}-{tag}") == f"{leg}".encode() * 10
    assert 0 < len(fake.api_calls) < 200
    assert len(fake.api_calls) == len(NSE + BSE)  # one release lookup per release, nothing else


@pytest.mark.parametrize("code", [403, 429, 502, 503, 504])
def test_a_refused_call_backs_off_and_the_run_completes(code):
    fake = FakeGithub()
    sleeps: list[float] = []
    store = github(fake, sleeps)
    raw = RawStore(store)
    raw.put("raw-n2-2020", "a", b"alpha")
    fake.refuse = [(code, {"Retry-After": "7"}), (code, {}), (code, {})]
    raw.flush()
    assert sleeps[0] == 7 and sleeps[1] > 0 and sleeps[2] >= sleeps[1]  # Retry-After first, then growing waits
    assert RawStore(github(fake)).get("raw-n2-2020", "a") == b"alpha"


def test_back_off_waits_for_the_rate_limit_reset_when_none_remains():
    fake = FakeGithub()
    sleeps: list[float] = []
    store = github(fake, sleeps)
    fake.refuse = [(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": str(int(time.time()) + 60)})]
    store.ensure("raw-n2-2020")
    assert len(sleeps) == 1 and 58 <= sleeps[0] <= 60  # the reset is a minute away
    assert "raw-n2-2020" in fake.releases


def test_a_call_refused_every_time_fails_after_the_retries():
    fake = FakeGithub()
    store = github(fake, [])
    fake.refuse = [(429, {})] * 50
    with pytest.raises(GithubError) as e:
        store.ensure("raw-n2-2020")
    assert e.value.code == 429
    assert len(fake.calls) < 12


def test_a_bundle_is_a_plain_zip_a_person_can_open(tmp_path):
    store = DirReleases(tmp_path)
    raw = RawStore(store)
    raw.put("raw-n2-2020", "a.csv", b"1,2,3")
    raw.flush()
    [bundle] = [n for n in store.assets("raw-n2-2020") if n.endswith(".zip")]
    assert zipfile.ZipFile(io.BytesIO(store.get("raw-n2-2020", bundle))).read("a.csv") == b"1,2,3"


def test_a_bundle_that_has_vanished_from_the_release_is_a_file_not_kept_so_the_run_fetches_it_again():
    """The raw layer is a cache: a bundle whose download answers 404 must never fail a Job that can fetch the files from the source."""
    fake = FakeGithub()
    writer = RawStore(github(fake))
    writer.put("raw-n2-2020", "2020-01-01-a-f.csv", b"body")
    writer.flush()

    def call(req):
        if "/download/" in req.url and req.url.endswith(".zip"):
            return Response(404, b"")
        return fake(req)

    reader = RawStore(GithubReleases("o/r", "token", transport=call, sleep=lambda s: None))
    assert reader.get("raw-n2-2020", "2020-01-01-a-f.csv") is None
    assert not reader.has("raw-n2-2020", "2020-01-01-a-f.csv")


def _bundle_with(store, tag, stem, body, written=None):
    """A bundle holding file `f`, as an older writer (no `written` in its index) or a newer one made it."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("f", body)
    store.put(tag, f"bundle-{stem}.zip", out.getvalue())
    index = {"members": ["f"], **({"written": written} if written else {})}
    store.put(tag, f"bundle-{stem}.index.json", json.dumps(index).encode())


def test_a_file_in_two_old_bundles_is_read_from_the_first_by_name_as_before(tmp_path):
    store = DirReleases(tmp_path)
    _bundle_with(store, "raw-n2-2020", "a", b"first")
    _bundle_with(store, "raw-n2-2020", "b", b"second")
    assert RawStore(store).get("raw-n2-2020", "f") == b"first"


def test_a_file_kept_again_is_read_from_the_newest_written_bundle_over_an_old_one(tmp_path):
    store = DirReleases(tmp_path)
    _bundle_with(store, "raw-n2-2020", "z", b"old")
    _bundle_with(store, "raw-n2-2020", "a", b"mid", written="2026-12-07T01:00:00+00:00")
    _bundle_with(store, "raw-n2-2020", "b", b"new", written="2026-12-08T01:00:00+00:00")
    assert RawStore(store).get("raw-n2-2020", "f") == b"new"


def test_a_release_read_whose_body_is_cut_off_midway_is_retried_through_the_raw_store():
    """#645: the bundle's download answers 599 (the transport's word for a body cut off) once; the read waits, asks again and gets the file."""
    fake = FakeGithub()
    writer = RawStore(github(fake))
    writer.put("raw-n2-2020", "a", b"alpha")
    writer.flush()
    cut = {"left": 1}

    def transport(req):
        if "/download/" in req.url and req.url.endswith(".zip") and cut["left"]:
            cut["left"] -= 1
            return Response(599, b"body cut off: 5 of 90 bytes")
        return fake(req)

    sleeps: list[float] = []
    reader = RawStore(GithubReleases("o/r", "token", transport=transport, sleep=sleeps.append))
    assert reader.get("raw-n2-2020", "a") == b"alpha"
    assert cut["left"] == 0 and len(sleeps) == 1


def test_an_index_that_cannot_be_read_after_every_retry_is_an_error_not_a_gap():
    fake = FakeGithub()
    writer = RawStore(github(fake))
    writer.put("raw-n2-2020", "a", b"alpha")
    writer.flush()

    def transport(req):
        return Response(599, b"cut") if "/download/" in req.url and req.url.endswith(".index.json") else fake(req)

    with pytest.raises(GithubError):
        RawStore(GithubReleases("o/r", "token", transport=transport, sleep=lambda s: None)).get("raw-n2-2020", "a")
