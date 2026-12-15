"""The Job platform through its one seam: run(jobs, ...) against a fake source and a local release store."""
import json
import time

import pytest
from fakes_platform import FakeSource, feed_job, ok

from stockpilot.platform import run
from stockpilot.platform.client import Response
from stockpilot.platform.job import Policy
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.publish import read_table
from stockpilot.platform.report import render

DAY = "2026-11-20"
GOOD = {"https://feed.test/a": [ok(b"x,1")], "https://feed.test/b": [ok(b"y,2")]}


@pytest.fixture
def store(tmp_path):
    return DirReleases(tmp_path / "releases")


def go(jobs, store, src, **kw):
    kw.setdefault("sleep", lambda s: None)
    kw.setdefault("env", {})
    kw.setdefault("end", DAY)
    kw.setdefault("start", DAY)
    return run(jobs, releases=store, transport=src, **kw)


def test_what_a_transform_says_about_its_rows_reaches_the_jobs_also_with_no_state_kept_between_them(store):
    from types import SimpleNamespace

    from stockpilot.platform.job import Extra, Job, Output, Rows

    def job(n):
        return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: Rows([], info=n), OUTPUT=Output("t", ("k",), {"k": "string"}),
                                                    also=lambda rows, raw, tables: Extra(notes={"seen": rows.info})))

    assert [go([job(n)], store, FakeSource({}))[0].notes for n in (1, 2)] == [{"seen": 1}, {"seen": 2}]


def test_good_run_publishes_a_model_table_and_reports_rows_time_coverage(store):
    [rep] = go([feed_job()], store, FakeSource(GOOD))
    assert rep.ok and rep.rows_written == 2 and rep.rows_read == 2
    assert rep.coverage == 1.0 and rep.gaps == [] and rep.seconds >= 0
    assert "feed_t.parquet" in store.assets("model")


def test_retry_with_backoff_then_success(store):
    sleeps = []
    src = FakeSource({"https://feed.test/a": [Response(503, b""), Response(503, b""), ok(b"x,1")], "https://feed.test/b": [ok(b"y,2")]})
    [rep] = go([feed_job()], store, src, sleep=sleeps.append)
    assert rep.ok and rep.coverage == 1.0
    assert sleeps == sorted(sleeps) and len(sleeps) == 2 and sleeps[1] > sleeps[0]  # growing backoff


def test_a_200_error_page_is_a_refusal_not_data(store):
    src = FakeSource({"https://feed.test/a": [ok(b"<html>error"), ok(b"x,1")], "https://feed.test/b": [ok(b"y,2")]})
    [rep] = go([feed_job()], store, src)
    assert rep.ok and rep.rows_written == 2


def test_a_missing_file_is_a_gap_with_a_reason(store):
    [rep] = go([feed_job()], store, FakeSource({"https://feed.test/a": [ok(b"x,1")]}))
    assert rep.ok and rep.coverage == 1.0  # a 404 is Absent: nothing for that ask, which counts as answered
    assert [(g.what, "404" in g.reason) for g in rep.gaps] == [("https://feed.test/b", True)]


def test_refused_request_is_retried_on_another_runner(store):
    src = FakeSource(GOOD, refuse_runners=frozenset({"leg0"}))
    [rep] = go([feed_job()], store, src, legs=2)
    assert rep.ok and rep.coverage == 1.0 and rep.gaps == []
    assert {r for r, u in src.calls if u.endswith("/a")} >= {"leg0", "leg1"}  # leg0 refused, leg1 served it


def test_refused_everywhere_is_a_named_gap(store):
    src = FakeSource(GOOD, refuse_runners=frozenset({"leg0", "leg1"}))
    [rep] = go([feed_job()], store, src, legs=2)
    assert rep.coverage < 1.0 and rep.gaps and "403" in rep.gaps[0].reason


def test_circuit_breaker_stops_hammering_a_dead_source(store):
    urls = [f"https://feed.test/{i}" for i in range(20)]
    src = FakeSource({}, refuse_runners=frozenset({"leg0"}))
    pol = Policy(retries=1, backoff=0, breaker=3, min_interval=0.0)
    go([feed_job(urls=urls, policy=pol)], store, src, workers=1)
    assert len([c for c in src.calls if c[0] == "leg0"]) <= 3 * 2


def test_second_run_fetches_nothing_and_writes_nothing(store):
    src = FakeSource(GOOD)
    go([feed_job()], store, src)
    digest = store.assets("model")["feed_t.parquet"].sha256
    puts = store.puts
    n = len(src.calls)
    [rep] = go([feed_job()], store, src)
    assert len(src.calls) == n  # raw files are the run cache
    assert store.puts == puts and store.assets("model")["feed_t.parquet"].sha256 == digest
    assert rep.rows_written == 0 and rep.ok


def test_conditional_request_reuses_raw_on_304(store):
    src = FakeSource({"https://feed.test/a": [ok(b"x,1", etag='"v1"')], "https://feed.test/b": [ok(b"y,2")]})
    go([feed_job()], store, src)
    src.script["https://feed.test/a"] = [Response(304, b"")]
    [rep] = go([feed_job()], store, src, refetch=True)
    assert rep.ok and rep.rows_read == 2
    assert any(h.get("If-None-Match") == '"v1"' for h in src.headers)


def test_a_refresh_fetches_again_what_is_kept_publishes_the_new_rows_and_keeps_no_raw_file(store):
    """The 15-minute news refresh (#446): a feed already fetched today is asked again, the new story reaches the model table, and no raw bundle is added."""
    go([feed_job()], store, FakeSource(GOOD))
    from stockpilot.platform.releases import raw_tag

    tag = raw_tag("feed", DAY)
    kept = sorted(store.assets(tag))
    assert kept  # the first run kept its raw files
    src = FakeSource({"https://feed.test/a": [ok(b"x,1")], "https://feed.test/b": [ok(b"y,2"), ok(b"y,2")], "https://feed.test/c": [ok(b"z,3")]})
    [rep] = go([feed_job(urls=["https://feed.test/a", "https://feed.test/b", "https://feed.test/c"])], store, src, refresh=True)
    assert rep.ok and len(src.calls) == 3  # asked again, though every raw file was kept
    assert rep.rows_written == 3
    assert sorted(store.assets(tag)) == kept  # no raw bundle added


def test_fan_out_runs_requests_in_parallel(store):
    urls = [f"https://feed.test/{i}" for i in range(8)]
    src = FakeSource({u: [ok(b"k%d,1" % i)] for i, u in enumerate(urls)}, delay=0.05)
    pol = Policy(retries=1, backoff=0, breaker=50, min_interval=0.0)
    [rep] = go([feed_job(urls=urls, policy=pol)], store, src, workers=4)
    assert rep.rows_written == 8 and src.peak > 1


def test_min_interval_spaces_requests(store):
    sleeps = []
    pol = Policy(retries=1, backoff=0, breaker=50, min_interval=1.1)
    go([feed_job(policy=pol)], store, FakeSource(GOOD), workers=1, sleep=sleeps.append)
    assert any(s > 0 for s in sleeps)


def test_one_failing_job_leaves_the_unrelated_one_green_and_blocks_its_dependent(store):
    jobs = [feed_job("bad", boom=True), feed_job("good"), feed_job("child", after=("bad",))]
    reps = {r.name: r for r in go(jobs, store, FakeSource(GOOD))}
    assert reps["good"].ok and reps["good"].rows_written == 2
    assert not reps["bad"].ok and "transform blew up" in reps["bad"].error
    assert not reps["child"].ok and "bad" in reps["child"].error
    assert "bad_t.parquet" not in store.assets("model")


def _stuck(job, seconds):
    """The same Job, its transform stuck (a socket that never answers) for `seconds`."""
    return type(job)(job.name, job.sources, lambda raw: (time.sleep(seconds), job.transform(raw))[1], job.output, job.after)


def test_a_job_past_its_time_is_failed_and_named_and_the_rest_of_the_run_goes_on(store):
    jobs = [_stuck(feed_job("stuck"), 5), feed_job("good"), feed_job("child", after=("stuck",))]
    t0 = time.monotonic()
    reps = {r.name: r for r in go(jobs, store, FakeSource(GOOD), job_seconds=0.3)}
    assert time.monotonic() - t0 < 3  # the run did not wait for the stuck Job
    assert not reps["stuck"].ok and "timed out" in reps["stuck"].error
    assert reps["good"].ok and reps["good"].rows_written == 2
    assert not reps["child"].ok and "stuck" in reps["child"].error
    assert "stuck_t.parquet" not in store.assets("model")


def test_no_time_limit_by_default_so_a_long_backfill_is_not_cut(store):
    [rep] = go([_stuck(feed_job("slow"), 0.4)], store, FakeSource(GOOD))
    assert rep.ok


def test_each_finished_job_is_told_as_it_ends(store):
    told = []
    go([feed_job("a"), feed_job("b", after=("a",))], store, FakeSource(GOOD), progress=told.append)
    assert [r.name for r in told] == ["a", "b"] and all(r.ok for r in told)


def test_dependency_order(store):
    order = []
    a, b = feed_job("a", after=("b",)), feed_job("b")
    t = b.transform
    b2 = type(b)(b.name, b.sources, lambda raw: (order.append("b"), t(raw))[1], b.output)
    a_t = a.transform
    a2 = type(a)(a.name, a.sources, lambda raw: (order.append("a"), a_t(raw))[1], a.output, a.after)
    go([a2, b2], store, FakeSource(GOOD))
    assert order == ["b", "a"]


def test_invariant_violation_fails_the_job_and_publishes_nothing(store):
    job = feed_job()
    job = type(job)(job.name, job.sources, lambda raw: [{"key": "x", "value": 1}, {"key": "x", "value": 2}], job.output)
    [rep] = go([job], store, FakeSource(GOOD))
    assert not rep.ok and "duplicate" in rep.error and "feed_t.parquet" not in store.assets("model")


def test_raw_files_are_kept_one_bundle_and_index_per_source_per_year_and_read_back_without_fetching(store):
    src = FakeSource(GOOD)
    go([feed_job()], store, src)
    assert sorted(n.rsplit(".", 1)[-1] for n in store.assets("raw-feed-2026")) == ["json", "zip"]  # two files fetched, one bundle, one index
    fetched = len(src.calls)
    [rep] = go([feed_job()], store, src)
    assert rep.ok and len(src.calls) == fetched


def test_a_raw_release_holds_any_number_of_files(store):
    from stockpilot.platform.raw_store import RawStore

    raw = RawStore(store)
    for i in range(1200):
        raw.put("raw-feed-2026", f"f{i}", b"x")
    raw.flush()
    [rep] = go([feed_job()], store, FakeSource(GOOD))
    assert rep.ok and len(store.assets("raw-feed-2026")) == 4


def test_replay_answers_from_recordings_and_fails_without_one(store, tmp_path):
    from stockpilot.platform.client import record_into

    rec = tmp_path / "rec"
    record_into(rec, FakeSource(GOOD))(type("R", (), {"url": "https://feed.test/a", "headers": {}, "runner": "r"})())
    store2 = DirReleases(tmp_path / "rel2")
    [rep] = run([feed_job(urls=["https://feed.test/a"])], releases=store2, env={"STOCKPILOT_REPLAY": str(rec)}, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok and rep.rows_written == 1
    assert (rec / "feed.test").is_dir()
    [rep] = run([feed_job(urls=["https://feed.test/zzz"])], releases=DirReleases(tmp_path / "rel3"), env={"STOCKPILOT_REPLAY": str(rec)}, start=DAY, end=DAY, sleep=lambda s: None)
    assert not rep.ok and "no recording" in rep.error


def test_replay_answers_a_refusal_the_recorder_saw_as_that_refusal_not_as_a_miss(store, tmp_path):
    rec = tmp_path / "rec"
    rec.mkdir()
    (rec / "MANIFEST.json").write_text(json.dumps({"entries": [
        {"url": "https://feed.test/page", "status": 200, "refused": "HTML page instead of a file", "path": None},
        {"url": "https://feed.test/wall", "status": 403, "refused": "HTTP 403", "path": None}]}))
    policy = Policy(retries=1, reject=lambda r: "HTML page instead of a file" if r.body[:5] == b"<html" else None)
    [rep] = run([feed_job(urls=["https://feed.test/page", "https://feed.test/wall"], policy=policy)], releases=store,
                env={"STOCKPILOT_REPLAY": str(rec)}, start=DAY, end=DAY, sleep=lambda s: None)
    assert rep.ok and rep.coverage == 0 and [g.what for g in rep.gaps] == ["https://feed.test/page", "https://feed.test/wall"] and "HTML page" in rep.gaps[0].reason and "HTTP 403" in rep.gaps[1].reason


def test_replay_never_waits_for_the_source_to_cool_down(store, tmp_path):
    from stockpilot.platform.client import record_into

    rec = tmp_path / "rec"
    urls = ["https://feed.test/a", "https://feed.test/b"]
    for u in urls:
        record_into(rec, FakeSource(GOOD))(type("R", (), {"url": u, "headers": {}, "runner": "r"})())
    waits = []
    [rep] = run([feed_job(urls=urls, policy=Policy(min_interval=5.0))], releases=store, env={"STOCKPILOT_REPLAY": str(rec)}, start=DAY, end=DAY, sleep=waits.append)
    assert rep.ok and waits == []


def test_each_job_tells_admin_how_it_ended_with_counts_only(store):
    from stockpilot.io import Door

    sent = []

    def transport(method, url, headers, body):
        sent.append((url.rsplit("/api/", 1)[1], json.loads(body)))
        return 200, {"status": "ok"}

    door = Door("https://x.invalid", "k" * 40, transport)
    go([feed_job("good"), feed_job("bad", boom=True)], store, FakeSource(GOOD), door=door)
    by_job = {body["job"]: body for route, body in sent if route == "health/job"}
    assert by_job["good"] == {"job": "good", "outcome": "ok", "rows": 2}
    assert by_job["bad"]["outcome"] == "error" and by_job["bad"]["rows"] == 0 and by_job["bad"]["detail"]
    assert len(sent) == 3 and sum(1 for route, _ in sent if route == "health/sources") == 1  # one call a run for every source, beside one per Job


def test_matrix_legs_fetch_their_share_then_merge_reroutes_what_was_refused(store):
    src = FakeSource(GOOD, refuse_runners=frozenset({"leg0"}))
    legs = [go([feed_job()], store, src, leg=(i, 2)) for i in (0, 1)]
    assert all(r[0].ok for r in legs) and "feed_t.parquet" not in store.assets("model")  # legs publish nothing
    [rep] = go([feed_job()], store, src, runner="merge")
    assert rep.ok and rep.rows_written == 2 and rep.gaps == [] and ("merge", "https://feed.test/a") in src.calls


def two_hop_job():
    """An index source whose lines name the files a second source fetches (an index, then the files it lists)."""
    from stockpilot.platform.job import Item, Job, Output, Source

    pol = Policy(retries=1, backoff=0.01, breaker=50)
    listed = lambda fetched, window: [Item(f"https://feed.test/{ln}", "2026-09-30") for f in fetched["index"] for ln in f.body.decode().split()]
    return Job(
        name="hop",
        sources={"index": Source("index", ["https://feed.test/index"], pol), "files": Source("files", policy=pol, follow=listed)},
        transform=lambda raw: [{"key": f.url.rsplit("/", 1)[-1], "value": len(f.body)} for f in raw["files"]],
        output=Output(table="hop_t", key=("key",), columns={"key": "string", "value": "int64"}),
    )


HOP = {"https://feed.test/index": [ok(b"a b")], "https://feed.test/a": [ok(b"xx")], "https://feed.test/b": [ok(b"yyy")]}


def test_a_source_that_follows_another_fetches_the_files_the_first_one_lists(store):
    [rep] = go([two_hop_job()], store, FakeSource(HOP))
    assert rep.ok and rep.rows_written == 2 and rep.coverage == 1.0 and rep.gaps == []


def test_a_followed_file_that_is_missing_is_a_gap_not_a_failed_run(store):
    src = FakeSource({k: v for k, v in HOP.items() if not k.endswith("/b")})
    [rep] = go([two_hop_job()], store, src)
    assert rep.ok and rep.rows_written == 1 and [g.what for g in rep.gaps] == ["https://feed.test/b"]


# --- the nightly run asks each source only for its own new days, and a day not published yet is asked for again (#426 stories 15, 16) ---


def _dated_job(name, seen, first_day=None, after=(), boom=False):
    """One file per day of the window; `seen[name]` records the window each run asked this source for."""
    from stockpilot.platform.job import Item, Job, Output, Source

    def urls(window):
        seen.setdefault(name, []).append((window.start, window.end))
        return [Item(f"https://{name}.test/{d}", d) for d in window.days()]

    def transform(raw):
        if boom:
            raise ValueError("transform blew up")
        return [{"key": f.day, "value": 1} for f in raw[name]]

    return Job(name, {name: Source(name, urls, Policy(retries=1, backoff=0.0, breaker=50), first_day=first_day)}, transform,
               Output(table=f"{name}_t", key=("key",), columns={"key": "string", "value": "int64"}), after)


def _state(store, **watermarks):
    store.put("model", "_state.json", json.dumps({"watermarks": watermarks, "http": {}}).encode())


def _watermarks(store):
    return json.loads(store.get("model", "_state.json"))["watermarks"]


def test_a_source_with_no_watermark_yet_does_not_pull_the_sources_that_have_one_back_to_its_first_day(store):
    """BSE had never finished, so its first day (2006) set the start of the whole prices Job and NSE re-walked twenty years every night."""
    from stockpilot.platform.job import Item, Job, Output, Source

    seen = {}

    def urls(name):
        def f(window):
            seen[name] = window.start
            return [Item(f"https://{name}.test/{d}", d) for d in window.days()]
        return f

    pol = Policy(retries=1, backoff=0.0, breaker=50)
    job = Job("two", {"nse": Source("nse", urls("nse"), pol, first_day="1994-11-03"), "bse": Source("bse", urls("bse"), pol, first_day="2026-11-01")},
              lambda raw: [], Output(table="two_t", key=(), columns={"a": "string"}))
    _state(store, nse="2026-11-18")
    go([job], store, FakeSource({}), start=None)
    assert seen == {"nse": "2026-11-19", "bse": "2026-11-01"}


def test_a_file_not_published_yet_is_a_gap_the_next_run_asks_again(store):
    seen = {}
    job = _dated_job("px", seen)
    src = FakeSource({f"https://px.test/2026-11-{d}": [ok(b"x")] for d in (18, 19)})  # the 20th is not out yet
    first = go([job], store, src, start="2026-11-18")[0]
    assert first.ok and [g.day for g in first.gaps] == ["2026-11-20"]
    assert _watermarks(store)["px"] == "2026-11-19"
    src2 = FakeSource({f"https://px.test/2026-11-{d}": [ok(b"x")] for d in (18, 19, 20)})
    second = go([job], store, src2, start=None)[0]
    assert second.ok and not second.gaps and seen["px"][-1] == ("2026-11-20", DAY)
    assert _watermarks(store)["px"] == "2026-11-20"


def test_a_holiday_followed_by_a_found_day_does_not_hold_the_watermark(store):
    job = _dated_job("px", {})
    src = FakeSource({f"https://px.test/2026-11-{d}": [ok(b"x")] for d in (18, 20)})  # the 19th is a holiday
    go([job], store, src, start="2026-11-18")
    assert _watermarks(store)["px"] == "2026-11-20"


def test_a_long_dead_stretch_is_complete_so_it_is_not_asked_again_for_ever(store):
    job = _dated_job("px", {})
    go([job], store, FakeSource({"https://px.test/2026-11-01": [ok(b"x")]}), start="2026-11-01")
    assert _watermarks(store)["px"] >= "2026-11-14"  # days more than a few before the run's end that never came are holidays or gone


def _filling_job(bodies):
    """A dated source marked `fills_today`; `bodies[day]` records the body each run's transform saw."""
    from dataclasses import replace

    job = _dated_job("px", {})
    return replace(job, sources={"px": replace(job.sources["px"], fills_today=True)},
                   transform=lambda raw: [bodies.__setitem__(f.day, f.body) or {"key": f.day, "value": 1} for f in raw["px"]])
def test_a_source_whose_newest_file_is_still_filling_is_fetched_again_and_the_new_body_wins(store):
    """NSE's announcements file for today holds only what was filed so far: the watermark stops the day before, the stored copy is not
    reused, and the new body replaces it in the raw layer."""
    seen = {}
    job = _filling_job(seen)
    go([job], store, FakeSource({f"https://px.test/2026-11-{d}": [ok(b"old")] for d in (18, 19, 20)}), start="2026-11-18")
    assert _watermarks(store)["px"] == "2026-11-19"
    fresh = FakeSource({f"https://px.test/2026-11-{d}": [ok(b"new")] for d in (18, 19, 20)})
    go([job], store, fresh, start=None, end=DAY)
    assert [u for _, u in fresh.calls] == ["https://px.test/2026-11-20"] and seen["2026-11-20"] == b"new"
    again = FakeSource({f"https://px.test/2026-11-{d}": [ok(b"new")] for d in (18, 19, 20)})
    go([job], store, again, start=None, end=DAY)
    assert seen["2026-11-20"] == b"new"  # a fresh reader of the release gets the new body, not the stale one
    assets = set(store.assets("raw-px-2026"))
    go([job], store, again, start=None, end=DAY)
    assert set(store.assets("raw-px-2026")) == assets  # unchanged content adds nothing
    go([job], store, FakeSource({f"https://px.test/2026-11-{d}": [ok(b"x")] for d in (18, 19, 20, 21)}), start=None, end="2026-11-21")
    assert _watermarks(store)["px"] == "2026-11-20" and seen["2026-11-20"] == b"new"  # a finished day is no longer fetched again


def test_a_failed_dependency_that_has_published_before_does_not_block_its_dependents_they_run_on_its_last_data_and_say_so(store):
    seen = {}
    go([_dated_job("prices", seen)], store, FakeSource({"https://prices.test/2026-11-20": [ok(b"x")]}))
    jobs = [_dated_job("prices", seen, boom=True), _dated_job("child", seen, after=("prices",))]
    reps = {r.name: r for r in go(jobs, store, FakeSource({"https://child.test/2026-11-20": [ok(b"y")]}))}
    assert not reps["prices"].ok and "transform blew up" in reps["prices"].error
    assert reps["child"].ok and reps["child"].rows_written == 1
    assert reps["child"].stale == ["prices"]
    assert "ran on the last published data of failed Job prices" in render([reps["child"]])


def test_a_failed_dependency_with_no_history_still_blocks_its_dependents_the_gap_is_loud(store):
    jobs = [_dated_job("prices", {}, boom=True), _dated_job("child", {}, after=("prices",))]
    reps = {r.name: r for r in go(jobs, store, FakeSource({"https://child.test/2026-11-20": [ok(b"y")]}))}
    assert not reps["child"].ok and "blocked by failed Job prices" in reps["child"].error
    assert "child_t.parquet" not in store.assets("model")


def test_a_stale_run_adds_nothing_that_looks_fresh_it_restamps_no_row_and_the_screens_keep_the_old_days(store):
    """Yesterday's calls made on last night's prices must not be re-stamped as today's: a stale dependent whose inputs did not change writes nothing, so
    the rows keep their `known_from`, a screen keeps its `as_of` (the price day) and `built_at`, and the freshness chip ages as the web already shows it."""
    from stockpilot.platform.job import Item, Job, Output, Source

    pol = Policy(retries=1, backoff=0.0, breaker=50)

    def prices(boom):
        def transform(raw):
            if boom:
                raise ValueError("transform blew up")
            return [{"date": "2026-11-19", "value": 1}]
        return Job("prices", {"p": Source("p", lambda w: [Item("https://p.test/a", w.end)], pol)}, transform,
                   Output(table="prices_t", key=("date",), columns={"date": "date", "value": "int64"}))

    calls = Job("calls", {"c": Source("c", lambda w: [Item("https://c.test/a", w.end)], pol)}, lambda raw: [{"key": "k", "value": 1}],
                Output(table="calls_t", key=("key",), columns={"key": "string", "value": "int64", "known_from": "date"}, revisable=True), ("prices",))
    src = FakeSource({"https://p.test/a": [ok(b"x")], "https://c.test/a": [ok(b"y")]})
    go([prices(False), calls], store, src, start="2026-11-19", end="2026-11-19")
    stale = {r.name: r for r in go([prices(True), calls], store, src, start="2026-11-20", end="2026-11-20")}
    assert stale["calls"].ok and stale["calls"].stale == ["prices"] and stale["calls"].rows_written == 0
    assert [r["known_from"].isoformat() for r in read_table(store, "calls_t", history=True)] == ["2026-11-19"]


def test_a_failed_job_says_why_the_source_refused_and_how_often(store):
    urls = [f"https://feed.test/{i}" for i in range(4)]
    src = FakeSource({}, refuse_runners=frozenset({"leg0"}))
    [rep] = go([feed_job(urls=urls, boom=True, policy=Policy(retries=1, backoff=0, breaker=99))], store, src, workers=1)
    assert not rep.ok and rep.error == "ValueError: transform blew up; the source refused: 4x HTTP 403"
    assert "     refused feed: 4x HTTP 403" in render([rep]).splitlines()


def test_refusal_reasons_are_counted_apart_first_one_first_and_a_missing_file_is_not_one(store):
    from stockpilot.platform.report import Gap, refusal_text

    gaps = [Gap("a", "refused on leg0: sign-in failed: no cookie", "y", refused=True), Gap("b", "404 no file", "y"),
            Gap("c", "refused on leg1: HTTP 429: the source said slow down; stopped", "y", refused=True),
            Gap("d", "refused on leg0: circuit open after 5 failures (sign-in failed: no cookie)", "y", refused=True),
            Gap("e", "refused on leg0: sign-in failed: no cookie", "z", refused=True)]
    assert refusal_text(gaps) == "3x sign-in failed: no cookie, 1x HTTP 429: the source said slow down; stopped"
    assert refusal_text(gaps[1:2]) == ""


def test_a_job_stopped_by_its_time_box_advances_no_watermark_and_publishes_nothing(store):
    """#661: the Job's thread is left behind when its time is up. It may finish later, but its watermark and its table never land."""
    from stockpilot.platform.publish import MODEL_TAG
    from stockpilot.platform.runner import STATE

    [rep] = go([_stuck(feed_job("stuck"), 0.6)], store, FakeSource(GOOD), job_seconds=0.3)
    assert not rep.ok and "timed out" in rep.error
    time.sleep(0.8)  # the stuck transform has now returned
    kept = store.get(MODEL_TAG, STATE)
    assert not (json.loads(kept)["watermarks"] if kept else {})
    assert "stuck_t.parquet" not in store.assets("model")


def test_a_job_that_settles_then_stalls_is_failed_and_its_watermark_is_never_saved(store):
    """The watermark moves only with the Job's report: a Job the time box failed after its table was written and its watermark settled leaves the state as it was."""
    from stockpilot.platform.publish import MODEL_TAG
    from stockpilot.platform.runner import STATE

    def stalling_clock():  # the first look at the time once the table is written is right after the Job settles its watermark
        if "stall_t.parquet" in store.assets("model"):
            time.sleep(0.8)
        return time.monotonic()

    [rep] = go([feed_job("stall")], store, FakeSource(GOOD), job_seconds=0.3, clock=stalling_clock)
    assert not rep.ok and "timed out" in rep.error
    time.sleep(1.0)
    kept = store.get(MODEL_TAG, STATE)
    assert not (json.loads(kept)["watermarks"] if kept else {})


def test_a_job_whose_thread_dies_is_reported_with_its_own_error_not_as_timed_out(store):
    def broken_clock():
        raise RuntimeError("clock broke")

    [rep] = go([feed_job()], store, FakeSource(GOOD), job_seconds=5, clock=broken_clock)
    assert not rep.ok and "clock broke" in rep.error and "timed out" not in rep.error
