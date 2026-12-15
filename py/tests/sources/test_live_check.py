"""The weekly live check (spec #640, ADR 0030): one known request per source through the adapters, compared with the recordings by shape. Tested with fake
transports only: an unchanged shape writes nothing, a changed shape opens one issue and refreshes that source's recording, a missing recording is added."""
import io
import json
import zipfile
from pathlib import Path

import pytest
from helpers import REAL

from stockpilot.platform.client import ReplayMiss, Request, Response, record_into, replay_transport
from stockpilot.platform.job import Policy
from stockpilot.sources import live_check
from stockpilot.sources.live_check import Probe, check, probes, shape_change
from stockpilot.sources.outcome import Changed

URL = "https://a.test/api/list"
QUIET = Policy(min_interval=0, retries=1, system="a")


def listing(**extra):
    return json.dumps({"data": [{"symbol": "AAA", "price": 1.5, **extra}], "asOn": "today"}).encode()


class FakeTracker:
    """The issues of a repository: `report(source, what)` opens or updates the one issue of a source and answers its number."""

    def __init__(self):
        self.calls: list[tuple[str, str]] = []

    def report(self, source, what):
        self.calls.append((source, what))
        return 100 + len(self.calls)


def live(answers):
    def send(req: Request) -> Response:
        return answers[req.url]
    return send


def parse(body):
    return Changed("a: no list") if b'"data"' not in body else [1]


def probe(**kw):
    return Probe(**{"source": "a", "name": "list", "url": URL, "parse": parse, "policy": QUIET, **kw})


def recorded(root, body, status=200):
    record_into(root, lambda r: Response(status, body))(Request(URL))


def snapshot(root: Path):
    return {p: p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}


def run(tmp_path, answer, probes_=None, tracker=None):
    tracker = tracker or FakeTracker()
    result = check(probes_ or [probe()], live(answer), tmp_path, tracker, sleep=lambda s: None)
    return result, tracker


def test_an_unchanged_shape_writes_nothing(tmp_path):
    recorded(tmp_path, listing())
    before = snapshot(tmp_path)
    result, tracker = run(tmp_path, {URL: Response(200, listing(price=2.5))})
    assert tracker.calls == []
    assert snapshot(tmp_path) == before
    assert result.changed == {} and result.refreshed == []
    assert result.rows == [{"source": "a", "asked": 1, "answered": 1, "absent": 0, "refused": 0, "changed": None, "short": False}]


def test_a_changed_shape_opens_one_issue_and_refreshes_that_recording(tmp_path):
    recorded(tmp_path, listing())
    new = json.dumps({"data": [{"symbol": "AAA", "last": 1.5}], "asOn": "today"}).encode()
    result, tracker = run(tmp_path, {URL: Response(200, new)})
    assert len(tracker.calls) == 1 and tracker.calls[0][0] == "a"
    assert "price" in tracker.calls[0][1] and "last" in tracker.calls[0][1]
    assert replay_transport(tmp_path)(Request(URL)) == Response(200, new)
    assert result.refreshed == ["a.test"]
    (row,) = result.rows
    assert row["changed"] == tracker.calls[0][1] and row["issue"] == 101
    assert result.issues == {"a": 101}


def test_two_probes_of_one_source_that_both_changed_open_one_issue(tmp_path):
    other = "https://a.test/api/other"
    record_into(tmp_path, lambda r: Response(200, listing()))(Request(other))
    recorded(tmp_path, listing())
    new = b'{"x": 1, "data": []}'
    result, tracker = run(tmp_path, {URL: Response(200, new), other: Response(200, new)}, [probe(), probe(name="other", url=other)])
    assert len(tracker.calls) == 1
    assert "list" in tracker.calls[0][1] and "other" in tracker.calls[0][1]
    assert len(result.rows) == 1 and result.rows[0]["asked"] == 2


def test_a_missing_recording_is_added_with_no_issue(tmp_path):
    result, tracker = run(tmp_path, {URL: Response(200, listing())})
    assert tracker.calls == []
    assert replay_transport(tmp_path)(Request(URL)) == Response(200, listing())
    assert result.refreshed == ["a.test"] and result.changed == {}


def test_a_recording_of_a_stub_page_is_replaced_by_the_real_answer_with_no_issue(tmp_path):
    recorded(tmp_path, b"", status=404)
    result, tracker = run(tmp_path, {URL: Response(200, listing())})
    assert tracker.calls == [] and result.refreshed == ["a.test"]


def test_an_answer_the_adapter_cannot_read_is_changed_even_when_its_shape_matches(tmp_path):
    recorded(tmp_path, listing())
    result, tracker = run(tmp_path, {URL: Response(200, listing())}, [probe(parse=lambda body: Changed("a: no column 'price'"))])
    assert tracker.calls == [("a", "list: a: no column 'price'")]
    assert result.changed == {"a": "list: a: no column 'price'"}


def test_nothing_there_or_a_refusal_is_no_change_and_writes_nothing(tmp_path):
    recorded(tmp_path, listing())
    before = snapshot(tmp_path)
    gone, tracker = run(tmp_path, {URL: Response(404, b"")})
    assert (gone.rows[0]["absent"], gone.rows[0]["refused"]) == (1, 0)
    refused, tracker2 = run(tmp_path, {URL: Response(403, b"no")})
    assert (refused.rows[0]["absent"], refused.rows[0]["refused"]) == (0, 1)
    assert tracker.calls == tracker2.calls == [] and snapshot(tmp_path) == before


def test_an_unreadable_answer_to_one_probe_does_not_stop_the_others(tmp_path):
    other = "https://b.test/x"
    result, tracker = run(tmp_path, {URL: Response(503, b""), other: Response(200, listing())}, [probe(), probe(source="b", url=other)])
    assert {r["source"]: r["refused"] for r in result.rows} == {"a": 1, "b": 0}


# shapes

def zipped(csv_text):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("f.csv", csv_text)
    return buf.getvalue()


@pytest.mark.parametrize("old, new", [
    (b'{"a": 1, "b": "x"}', b'{"a": 2, "b": "y", "c": null}'),  # a null says nothing about its type
    (b'{"rows": [{"a": 1}]}', b'{"rows": []}'),  # an empty list says nothing about its rows
    (b'{"rows": []}', b'{"rows": [{"a": 1}]}'),
    (b'{"rows": [{"a": 1}, {"a": 2, "b": 3}]}', b'{"rows": [{"a": 5}]}'),  # rows differ in which optional fields they carry
    (b"A,B\n1,2\n", b"A,B\n9,9\n7,7\n"),
    (zipped("A,B\n1,2\n"), zipped("A,B\n3,4\n")),
    (b"<rss><channel><item><title>x</title></item></channel></rss>", b"<rss><channel><item><title>y</title></item><item><title>z</title></item></channel></rss>"),
    (b"Scheme Code;Name\nrow\n", b"Scheme Code;Name\nother\nrows\n"),
])
def test_values_and_row_counts_are_not_a_shape_change(old, new):
    assert shape_change(old, new) is None


@pytest.mark.parametrize("old, new, says", [
    (b'{"a": 1}', b'{"b": 1}', "a"),
    (b'{"a": 1}', b'{"a": "1"}', "a"),
    (b'{"rows": [{"a": 1}]}', b'{"rows": [{"z": 1}]}', "rows[].a"),
    (b"A,B\n1,2\n", b"A,C\n1,2\n", "B"),
    (zipped("A,B\n1,2\n"), zipped("A,C\n1,2\n"), "B"),
    (zipped("A,B\n1,2\n"), b"<html>not a zip</html>", "zip"),
    (b"<rss><channel><item><title>x</title></item></channel></rss>", b"<feed><entry><title>x</title></entry></feed>", "feed"),
    (b'{"a": 1}', b"<html>sorry</html>", "JSON"),
])
def test_a_renamed_field_a_new_type_or_a_new_kind_of_file_is_a_shape_change(old, new, says):
    said = shape_change(old, new)
    assert said and says in said


# the probes

def test_every_source_with_an_adapter_has_a_probe_and_each_probe_names_its_source_and_a_known_address():
    found = probes()
    assert {p.source for p in found} == {"nse_archives", "bse", "nse_api", "yahoo", "news_feeds", "amfi"}
    assert all(p.url.startswith("https://") for p in found) and len({p.url for p in found}) == len(found)
    assert {"holdings", "asm", "gsm"} <= {p.name for p in found}  # the recordings hold no shareholding or surveillance answer yet
    assert next(p for p in found if p.source == "yahoo").signin is not None
    from stockpilot.sources.news_feeds import PUBLISHERS
    assert {f"feed {k}" for k in PUBLISHERS} <= {p.name for p in found}  # the recordings hold no Atom feed yet: every publisher's own feed is asked


def test_the_probes_ask_for_fixed_addresses_so_a_recording_is_compared_again_and_never_grows_by_a_day_a_week():
    from stockpilot.sources import nse_archives
    found = probes()
    assert [p.url for p in found] == [p.url for p in probes()]
    assert nse_archives.bhavcopy_url(live_check.REFERENCE_DAY) in {p.url for p in found}


def test_the_amfi_probe_matches_its_recording_by_shape_when_the_source_answers_as_recorded(tmp_path):
    import shutil
    shutil.copytree(REAL / "portal.amfiindia.com", tmp_path / "portal.amfiindia.com")
    amfi = [p for p in probes() if p.source == "amfi"]
    before = snapshot(tmp_path)
    result = check(amfi, replay_transport(REAL), tmp_path, FakeTracker(), sleep=lambda s: None)
    assert result.changed == {} and snapshot(tmp_path) == before
    assert result.rows[0]["answered"] == 1


def test_a_probe_without_a_live_answer_in_the_recordings_is_a_replay_miss_not_a_silent_pass():
    with pytest.raises(ReplayMiss):
        replay_transport(REAL)(Request("https://query2.finance.yahoo.com/v7/finance/quote?symbols=RELIANCE.NS"))


def test_the_yahoo_recording_is_kept_under_the_address_without_the_crumb(tmp_path):
    from stockpilot.sources import yahoo
    seen = []

    def send(req):
        seen.append(req.url)
        if "fc.yahoo.com" in req.url:
            return Response(404, b"", {"set-cookie": "A3=x; Path=/"})
        if "getcrumb" in req.url:
            return Response(200, b"crumb1")
        return Response(200, json.dumps({"quoteResponse": {"result": [{"symbol": "RELIANCE.NS", "regularMarketPrice": 1.0, "regularMarketTime": 1}]}}).encode())

    only = [p for p in probes() if p.source == "yahoo"]
    result = check(only, send, tmp_path, FakeTracker(), sleep=lambda s: None)
    assert any("crumb=crumb1" in u for u in seen)
    assert replay_transport(tmp_path)(Request(only[0].url)).status == 200
    assert result.refreshed == ["query2.finance.yahoo.com"] and yahoo.SOURCE == "yahoo"


# the GitHub side

class FakeIssues:
    def __init__(self, existing=()):
        self.issues = list(existing)
        self.calls = []

    def __call__(self, req: Request) -> Response:
        self.calls.append((req.method, req.url.split("repos/o/r")[1], req.headers.get("Authorization")))
        if req.method == "GET":
            return Response(200, json.dumps(self.issues).encode())
        if req.method == "POST" and req.url.endswith("/issues"):
            made = {"number": 7, "title": json.loads(req.body)["title"], "labels": [{"name": "needs-triage"}], "body": json.loads(req.body)["body"]}
            self.created = json.loads(req.body)
            return Response(201, json.dumps(made).encode())
        return Response(201, b"{}")


def test_a_changed_source_with_no_open_issue_opens_one_labelled_needs_triage():
    from stockpilot.platform.issues import GithubIssues
    api = FakeIssues()
    number = GithubIssues("o/r", "tok", api, sleep=lambda s: None).report("yahoo", "quotes: no column 'x'")
    assert number == 7
    assert api.created["labels"] == ["needs-triage"]
    assert "yahoo" in api.created["title"].lower() and "quotes: no column 'x'" in api.created["body"]
    assert all(a == "Bearer tok" for _, _, a in api.calls)


def test_a_changed_source_with_an_open_issue_updates_it_with_a_comment_and_opens_no_second():
    from stockpilot.platform.issues import GithubIssues, title_of
    api = FakeIssues([{"number": 41, "title": title_of("yahoo"), "labels": [{"name": "needs-triage"}]}, {"number": 5, "title": "other", "labels": []}])
    number = GithubIssues("o/r", "tok", api, sleep=lambda s: None).report("yahoo", "still changed")
    assert number == 41
    assert [m for m, _, _ in api.calls if m == "POST"] == ["POST"] and api.calls[-1][1] == "/issues/41/comments"


def test_the_issue_wording_names_no_owner_data():
    from stockpilot.platform.issues import title_of
    assert title_of("nse_api") == "Source changed: nse_api"
    assert live_check.__doc__


def test_the_entry_sends_the_health_rows_and_writes_what_the_workflow_needs(tmp_path):
    recorded(tmp_path / "rec", listing())
    sent, tracker = [], FakeTracker()

    class Door:
        pass

    class Client:
        def __init__(self, door):
            pass

        def report_sources(self, rows):
            sent.extend(rows)

    import stockpilot.io
    mp = pytest.MonkeyPatch()
    mp.setattr(stockpilot.io, "JobClient", Client)
    mp.setattr(live_check, "probes", lambda: [probe()])
    try:
        out = tmp_path / "out.json"
        code = live_check.main(["--recordings", str(tmp_path / "rec"), "--result", str(out)], live=live({URL: Response(200, b'{"data": [], "other": 1}')}), tracker=tracker, door=Door(), sleep=lambda s: None)
    finally:
        mp.undo()
    assert code == 0
    assert sent[0]["source"] == "a" and sent[0]["issue"] == 101
    assert json.loads(out.read_text()) == {"changed": {"a": tracker.calls[0][1]}, "issues": {"a": 101}, "refreshed": ["a.test"]}
