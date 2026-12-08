"""A per-stock Job that cannot finish in its time keeps what it did: stocks are taken in batches, each batch's raw files and rows are
published before the next begins, a cursor in the run state names the last stock done, and the next run continues after it."""
import json

import pytest
from fakes_platform import FakeSource, ok

from stockpilot.platform import Job, run
from stockpilot.platform.job import Item, Output, Source
from stockpilot.platform.publish import read_table
from stockpilot.platform.releases import DirReleases

DAY = "2026-11-20"
SYMBOLS = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"]


def index_url(symbol, window):
    yield Item(f"https://idx.test/{symbol}", window.end)


def follow_links(fetched, window):
    for raw in fetched["idx"]:
        for link in json.loads(raw.body):
            yield Item(link, DAY)


def job(batch=2, fail_on=None):
    def transform(raw):
        if fail_on and any(fail_on in f.url for f in raw["file"]):
            raise ValueError("transform blew up")
        return [{"url": f.url, "n": len(f.body)} for f in raw["file"]]

    return Job("per_stock", {"idx": Source("idx", symbol_urls=index_url), "file": Source("file", follow=follow_links)}, transform,
               Output(table="per_stock_t", key=("url",), columns={"url": "string", "n": "int64"}), symbol_batch=batch)


def script():
    out = {}
    for s in SYMBOLS:
        out[f"https://idx.test/{s}"] = [ok(json.dumps([f"https://f.test/{s}"]).encode())]
        out[f"https://f.test/{s}"] = [ok(s.encode())]
    return out


class Clock:
    """Time that only moves when a request is made: each one costs `step` seconds."""

    def __init__(self, step):
        self.now, self.step = 0.0, step

    def __call__(self):
        return self.now

    def wrap(self, transport):
        def go(req):
            self.now += self.step
            return transport(req)

        return go


@pytest.fixture
def store(tmp_path):
    return DirReleases(tmp_path / "rel")


def go(store, jobs, src, clock, seconds=None, **kw):
    return run(jobs, releases=store, transport=clock.wrap(src), env={}, start=DAY, end=DAY, sleep=lambda s: None, symbols=SYMBOLS,
               job_seconds=seconds, clock=clock, workers=1, **kw)


def urls(src, host):
    return sorted(u for _, u in src.calls if host in u)


def test_a_run_out_of_time_keeps_its_batches_and_the_next_run_continues_after_them(store):
    first, clock = FakeSource(script()), Clock(10)
    [rep] = go(store, [job()], first, clock, seconds=100)  # a batch of two stocks is four requests, 40s: two fit in 100s, a third would not
    assert rep.ok, rep.error
    assert sorted(r["url"] for r in read_table(store, "per_stock_t")) == [f"https://f.test/{s}" for s in SYMBOLS[:4]]
    assert urls(first, "idx.test") == [f"https://idx.test/{s}" for s in SYMBOLS[:4]]
    assert rep.notes["stocks"].startswith("4 of 6")  # the report says how far it got
    state = json.loads(store.get("model", "_state.json"))
    assert state["cursors"] == {"per_stock": "DDD"} and "file" not in state["watermarks"]  # the watermark waits for the last batch

    second, clock = FakeSource(script()), Clock(10)
    [rep] = go(store, [job()], second, clock, seconds=100)
    assert rep.ok, rep.error
    assert urls(second, "idx.test") == [f"https://idx.test/{s}" for s in SYMBOLS[4:]]  # only the stocks after the cursor
    assert sorted(r["url"] for r in read_table(store, "per_stock_t")) == [f"https://f.test/{s}" for s in SYMBOLS]
    state = json.loads(store.get("model", "_state.json"))
    assert "cursors" not in state or "per_stock" not in state["cursors"]  # the pass is complete: next run starts again from the first stock
    assert state["watermarks"]["idx"] == DAY


def test_a_batch_that_fails_keeps_the_batches_before_it(store):
    src, clock = FakeSource(script()), Clock(1)
    [rep] = go(store, [job(fail_on="CCC")], src, clock)
    assert not rep.ok and "transform blew up" in rep.error
    assert sorted(r["url"] for r in read_table(store, "per_stock_t")) == ["https://f.test/AAA", "https://f.test/BBB"]
    assert json.loads(store.get("model", "_state.json"))["cursors"] == {"per_stock": "BBB"}

    again, clock = FakeSource(script()), Clock(1)
    [rep] = go(store, [job()], again, clock)
    assert rep.ok, rep.error
    assert not {"AAA", "BBB"} & {u.rsplit("/", 1)[1] for u in urls(again, "test")}  # the stocks before the cursor are not asked again
    assert len(read_table(store, "per_stock_t")) == 6


def test_a_whole_pass_in_batches_asks_for_each_file_once_and_holds_a_batch_at_a_time(store):
    src, clock = FakeSource(script()), Clock(1)
    [rep] = go(store, [job(batch=2)], src, clock)
    assert rep.ok, rep.error
    assert len(src.calls) == 12  # six indexes and six files, none twice: the work does not grow with the number of batches
    assert rep.rows_written == 6 and rep.coverage == 1.0


# ---- a whole-market source in a batched Job (#536): one call per date range for the whole pass, not one per batch ----

def whole_market(window):
    yield Item("https://all.test/q1", window.end)
    yield Item("https://all.test/q2", window.end)


def scoped_links(fetched, window, symbols):
    """Names the files of the stocks of this batch only, out of answers that hold every stock."""
    for raw in fetched["all"]:
        for symbol, link in json.loads(raw.body).items():
            if symbol in symbols:
                yield Item(link, DAY)


def whole_job(batch=2):
    def transform(raw):
        return [{"url": f.url, "n": len(f.body)} for f in raw["file"]]

    return Job("whole", {"all": Source("all", urls=whole_market, held=True), "pick": Source("pick", symbol_urls=index_url),
                         "file": Source("file", follow=scoped_links, scoped=True)}, transform,
               Output(table="whole_t", key=("url",), columns={"url": "string", "n": "int64"}), symbol_batch=batch)


def whole_script():
    out = script()
    half = {s: f"https://f.test/{s}" for s in SYMBOLS}
    out["https://all.test/q1"] = [ok(json.dumps({s: half[s] for s in SYMBOLS[:3]}).encode())]
    out["https://all.test/q2"] = [ok(json.dumps({s: half[s] for s in SYMBOLS[3:]} | {"OTHER": "https://f.test/OTHER"}).encode())]
    out["https://f.test/OTHER"] = [ok(b"x")]
    return out


def test_a_whole_market_source_is_asked_once_for_all_batches_and_each_batch_reads_only_its_own_stocks(store):
    src, clock = FakeSource(whole_script()), Clock(1)
    [rep] = go(store, [whole_job()], src, clock)
    assert rep.ok, rep.error
    assert urls(src, "all.test") == ["https://all.test/q1", "https://all.test/q2"]  # three batches, two calls in all
    assert urls(src, "f.test") == [f"https://f.test/{s}" for s in SYMBOLS]  # the files of the stocks asked for; OTHER's is never fetched
    assert len(read_table(store, "whole_t")) == 6
    assert rep.coverage == 1.0
