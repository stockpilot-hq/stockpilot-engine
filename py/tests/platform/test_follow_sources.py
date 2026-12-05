"""Sources that ask for one file per stock on the master list, and sources that follow links named inside other answers (#388)."""
import json

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fakes_platform import FakeSource, ok

from stockpilot.platform import Job, run
from stockpilot.platform.job import Item, Output, Source
from stockpilot.platform.releases import DirReleases, raw_tag

DAY = "2026-11-20"


def index_url(symbol, window):
    yield Item(f"https://idx.test/{symbol}", window.end, part="0")


def follow_links(fetched, window):
    for raw in fetched["idx"]:
        for link in json.loads(raw.body):
            yield Item(link["url"], link["day"], part="1")


def job():
    def transform(raw):
        return [{"url": f.url, "n": len(f.body)} for f in raw["file"]]

    return Job("per_stock", {"idx": Source("idx", symbol_urls=index_url), "file": Source("file", follow=follow_links)},
               transform, Output(table="per_stock_t", key=("url",), columns={"url": "string", "n": "int64"}))


SCRIPT = {
    "https://idx.test/AAA": [ok(json.dumps([{"url": "https://f.test/a1", "day": "2025-03-31"}, {"url": "https://f.test/a2", "day": "2026-03-31"}]).encode())],
    "https://idx.test/BBB": [ok(json.dumps([{"url": "https://f.test/b1", "day": "2025-03-31"}]).encode())],
    "https://f.test/a1": [ok(b"1")], "https://f.test/a2": [ok(b"22")], "https://f.test/b1": [ok(b"333")],
}


@pytest.fixture
def store(tmp_path):
    return DirReleases(tmp_path / "rel")


def master(store, symbols):
    rows = [{"isin": f"INE000{i:06d}", "kind": "stock", "nse_symbol": s, "delisted_on": None} for i, s in enumerate(symbols)]
    rows.append({"isin": "INE000999999", "kind": "stock", "nse_symbol": "GONE", "delisted_on": "2020-01-01"})
    rows.append({"isin": "INE000999998", "kind": "fund", "nse_symbol": None, "delisted_on": None})
    t = pa.table({"isin": [r["isin"] for r in rows], "kind": [r["kind"] for r in rows], "nse_symbol": [r["nse_symbol"] for r in rows],
                  "delisted_on": pa.array([r["delisted_on"] for r in rows], pa.string())})
    import io
    buf = io.BytesIO()
    pq.write_table(t, buf)
    store.put("model", "master.parquet", buf.getvalue())


def go(store, src, **kw):
    return run([job()], releases=store, transport=src, env={}, start=DAY, end=DAY, sleep=lambda s: None, **kw)


def test_a_source_asks_once_per_listed_stock_of_the_master_list_and_a_follow_source_fetches_what_the_answers_name(store):
    master(store, ["AAA", "BBB"])
    src = FakeSource(SCRIPT)
    [rep] = go(store, src)
    assert rep.ok, rep.error
    asked = sorted(u for _, u in src.calls)
    assert asked == sorted(SCRIPT)  # the delisted stock and the fund are not asked for
    assert rep.rows_written == 3


def test_the_raw_files_of_a_follow_source_land_in_the_year_of_the_day_the_item_names_with_its_part(store):
    master(store, ["AAA", "BBB"])
    go(store, FakeSource(SCRIPT))
    assert sorted(p.name for p in store.root.iterdir() if p.name.startswith("raw-")) == ["raw-file-2025-1", "raw-file-2026-1", "raw-idx-2026-0"]
    assert raw_tag("file", "2025-03-31", "1") == "raw-file-2025-1" and raw_tag("file", "2025-03-31") == "raw-file-2025"


def test_a_given_symbol_list_replaces_the_master_list(store):
    master(store, ["AAA", "BBB"])
    src = FakeSource(SCRIPT)
    [rep] = go(store, src, symbols=["BBB"])
    assert rep.ok and sorted(u for _, u in src.calls) == ["https://f.test/b1", "https://idx.test/BBB"]


def test_each_matrix_leg_follows_only_the_links_of_its_own_share_and_the_merge_does_the_rest(store):
    master(store, ["AAA", "BBB"])
    src = FakeSource(SCRIPT)
    for i in range(2):
        run([job()], releases=store, transport=src, env={}, start=DAY, end=DAY, sleep=lambda s: None, leg=(i, 2))
    legs_asked = sorted(u for _, u in src.calls)
    assert legs_asked == sorted(SCRIPT)  # together they asked each file once
    merge_src = FakeSource({})  # the merge run needs no network: the raw layer has everything
    [rep] = run([job()], releases=store, transport=merge_src, env={}, start=DAY, end=DAY, sleep=lambda s: None, runner="merge")
    assert rep.ok and rep.rows_written == 3 and merge_src.calls == []


def test_the_report_names_the_earliest_day_of_each_source_and_the_gap_of_a_dead_link(store):
    master(store, ["BBB"])
    script = {k: v for k, v in SCRIPT.items() if k != "https://f.test/b1"}
    [rep] = go(store, FakeSource(script))
    assert rep.earliest == {"idx": DAY} and [g.source for g in rep.gaps] == ["file"] and rep.gaps[0].day == "2025-03-31"


def test_a_source_that_has_ended_is_not_asked_again_and_does_not_hold_the_window_back(store):
    master(store, ["AAA"])
    seen = {}

    def old(symbol, window):
        seen["old"] = window
        yield Item(f"https://old.test/{symbol}", window.end)

    def new(window):
        seen["new"] = window
        return [Item("https://new.test/x", window.end)]

    ended = Job("ended", {"old": Source("old", symbol_urls=old, first_day="2019-01-01", last_day="2020-12-31"), "new": Source("new", new, first_day="2019-01-01")},
                lambda raw: [{"url": f.url, "n": len(f.body)} for s in raw for f in raw[s]], Output(table="ended_t", key=("url",), columns={"url": "string", "n": "int64"}))
    script = {"https://old.test/AAA": [ok(b"1"), ok(b"1")], "https://new.test/x": [ok(b"2"), ok(b"2")]}
    src = FakeSource(script)
    run([ended], releases=store, transport=src, env={}, end="2026-11-19", sleep=lambda s: None)
    assert seen["old"].start == "2019-01-01"  # a first run asks for the whole history
    seen.clear()
    run([ended], releases=store, transport=src, env={}, end="2026-11-20", sleep=lambda s: None)
    assert "old" not in seen and seen["new"].start == "2026-11-20"  # the next day's window is one day, though `old` stopped at its last day
