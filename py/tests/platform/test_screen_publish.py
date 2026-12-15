"""A run's screens go to the screen store in order: every screen first, the run pointer last (ADR 0020, design A1). A crash
between them leaves the previous run live, and a Job that did not run keeps its section from the run before."""
import json
from types import SimpleNamespace

import pytest
from fakes_platform import FakeSource, ok

from stockpilot.platform import run
from stockpilot.platform.job import Item, Job, Output, Policy, Section, Source
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import current_screens, publish, publish_run, publish_screens

OUT = Output("t", ("k",), {"k": "string"})
MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}
SECTOR = {"as_of": "2026-12-03", "sectors": []}


class Store:
    """The screen store as the sink sees it: keys written, in order; `crash_on` names the key whose write fails."""

    def __init__(self, crash_on: str | None = None):
        self.puts: list[tuple[str, str]] = []
        self.crash_on = crash_on

    def put(self, key: str, body: str) -> None:
        if key == self.crash_on:
            raise RuntimeError("the door dropped")
        self.puts.append((key, body))

    def keys(self) -> list[str]:
        return [k for k, _ in self.puts]


def job(section: str, body: dict) -> Job:
    return Job.from_module("j", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("market", section, lambda rows, model: body),)))


def test_screens_are_written_first_and_the_run_pointer_last():
    store = Store()
    publish_run(store, "r1", {"market": {"hash": "a"}, "ideas": {"hash": "b"}})
    assert store.keys() == ["screen:r1:ideas", "screen:r1:market", "pointer:run"]
    assert json.loads(store.puts[0][1]) == {"hash": "b"}
    assert json.loads(store.puts[-1][1]) == {"run": "r1"}


def test_a_crash_between_screens_never_moves_the_pointer():
    store = Store(crash_on="screen:r2:market")
    with pytest.raises(RuntimeError):
        publish_run(store, "r2", {"ideas": {"hash": "b"}, "market": {"hash": "a"}})
    assert "pointer:run" not in store.keys()


def test_a_job_that_did_not_run_keeps_its_section_from_the_run_before(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    publish(rel, job("sector", SECTOR), [], lambda: "t1")
    # the next day only movers runs: the sector Job failed and built nothing
    publish(rel, job("movers", {**MOVERS, "as_of": "2026-12-04"}), [], lambda: "t2")
    sections = current_screens(rel)["market"]["body"]["sections"]
    assert sections["movers"]["as_of"] == "2026-12-04"
    assert sections["sector"]["as_of"] == "2026-12-03"


def test_a_screen_is_the_envelope_the_client_checks(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    screen = current_screens(rel)["market"]
    assert (screen["key"], screen["as_of"], screen["built_at"]) == ("market", "2026-12-03", "t1")
    assert len(screen["hash"]) == 64 and screen["body"]["version"] == 1


def test_screens_that_did_not_change_since_the_last_run_write_nothing(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    assert publish_screens(rel, store, "r1") is True
    assert publish_screens(rel, store, "r2") is False
    assert store.keys() == ["screen:r1:market", "pointer:run"]


def test_a_crashed_publish_is_tried_again_next_time(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    with pytest.raises(RuntimeError):
        publish_screens(rel, Store(crash_on="pointer:run"), "r1")
    store = Store()
    assert publish_screens(rel, store, "r2") is True and store.keys()[-1] == "pointer:run"


def test_a_platform_run_publishes_its_screens_after_its_jobs_with_the_pointer_last(tmp_path):
    from stockpilot.platform import run

    class Sink(Store):
        run_id = "platform-1"

    sink = Sink()
    [rep] = run([job("movers", MOVERS)], releases=DirReleases(tmp_path), env={}, payload_sink=sink)
    assert rep.ok, rep.error
    assert sink.keys() == ["screen:platform-1:market", "pointer:run"]


def test_an_overlay_is_one_write_and_the_run_pointer_stays_last():
    store = Store()
    publish_run(store, "r1", {"market": {"hash": "a"}}, overlays={"prices": {"as_of": "2026-12-03", "prices": {}}})
    assert store.keys() == ["screen:r1:market", "pointer:overlay:prices", "pointer:run"]
    assert json.loads(store.puts[1][1]) == {"as_of": "2026-12-03", "prices": {}}


def test_publish_overlay_writes_one_key():
    from stockpilot.platform.screens import publish_overlay

    store = Store()
    publish_overlay(store, "analyse.ABC", {"day": "2026-12-04"})
    assert store.keys() == ["pointer:overlay:analyse.ABC"]


def test_analyse_overlay_name_spells_an_ampersand_as_a_token():
    from stockpilot.platform.screens import analyse_overlay_name

    assert analyse_overlay_name("m&m") == "analyse.M-and-M"
    assert analyse_overlay_name("TCS") == "analyse.TCS"


def test_a_run_lays_the_latest_price_of_every_stock_in_the_prices_overlay(tmp_path):
    from stockpilot.platform.screens import _keep_in_shards, prices_overlay

    rel = DirReleases(tmp_path)

    def head(s, c, p):
        return {"as_of": "2026-12-03", "symbol": s, "name": s, "isin": "X", "exchange": "NSE", "close": c, "prev_close": p, "delivery_pct": None}

    _keep_in_shards(rel, "head", {"AAA": head("AAA", 10.5, 10.0), "BBB": head("BBB", 20.0, None)})
    assert prices_overlay(rel) == {"as_of": "2026-12-03", "prices": {"AAA": {"close": 10.5, "prev_close": 10.0}, "BBB": {"close": 20.0, "prev_close": None}}}
    store = Store()
    assert publish_screens(rel, store, "r1") is True
    assert store.keys()[-2:] == ["pointer:overlay:prices", "pointer:run"]


def _days(*names):
    """An overlay builder as a Job declares it: `build(model) -> {overlay name: body}`."""
    return lambda model: {n: {"n": n} for n in names}


def test_a_jobs_overlays_go_after_the_screens_and_only_the_ones_that_changed_are_written_again(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    assert publish_screens(rel, store, "r1", [_days("news.2026-12-04", "news-days")]) is True
    assert store.keys() == ["screen:r1:market", "pointer:overlay:news-days", "pointer:overlay:news.2026-12-04", "pointer:run"]
    assert publish_screens(rel, store, "r2", [_days("news.2026-12-04", "news-days")]) is False
    store.puts.clear()

    def more(model):
        return {"news.2026-12-04": {"n": "more"}, "news-days": {"n": "news-days"}}

    assert publish_screens(rel, store, "r3", [more]) is True
    assert store.keys() == ["pointer:overlay:news.2026-12-04"]  # the screens did not change: no screen, no run pointer


def test_a_run_writes_at_most_so_many_overlays_and_the_rest_wait_for_the_next(tmp_path):
    from stockpilot.platform import screens

    rel, store = DirReleases(tmp_path), Store()
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    names = [f"news.d{n:03d}" for n in range(screens.MAX_OVERLAYS_PER_RUN + 5)]
    assert publish_screens(rel, store, "r1", [_days(*names)]) is True
    assert sum(k.startswith("pointer:overlay:") for k in store.keys()) == screens.MAX_OVERLAYS_PER_RUN
    store.puts.clear()
    assert publish_screens(rel, store, "r2", [_days(*names)]) is True
    assert store.keys() == [f"pointer:overlay:{n}" for n in names[screens.MAX_OVERLAYS_PER_RUN:]]


def test_a_crashed_overlay_write_is_tried_again_next_time(tmp_path):
    rel = DirReleases(tmp_path)
    publish(rel, job("movers", MOVERS), [], lambda: "t1")
    with pytest.raises(RuntimeError):
        publish_screens(rel, Store(crash_on="pointer:overlay:news-days"), "r1", [_days("news-days")])
    store = Store()
    assert publish_screens(rel, store, "r2", [_days("news-days")]) is True and "pointer:overlay:news-days" in store.keys()


def test_an_overlays_only_publish_writes_the_changed_bundles_and_never_a_screen_or_the_run_pointer(tmp_path):
    from stockpilot.platform.screens import publish_overlays

    rel, store = DirReleases(tmp_path), Store()
    publish(rel, job("movers", MOVERS), [], lambda: "t1")  # a screen is held and never sent: a full publish would write it
    assert publish_overlays(rel, store, [_days("news-latest", "news-days")]) == 2
    assert store.keys() == ["pointer:overlay:news-days", "pointer:overlay:news-latest"]
    store.puts.clear()
    assert publish_overlays(rel, store, [_days("news-latest", "news-days")]) == 0 and store.puts == []  # nothing changed: nothing written


def test_an_overlay_whose_only_change_is_the_clock_is_not_written_again(tmp_path):
    from stockpilot.platform.screens import publish_overlays

    def stories(moment, fade, ids=("a",)):
        return lambda model: {"news-latest": {"ranked_at": moment, "stories": [{"id": i, "fade": fade, "slow_fade": fade} for i in ids]}}

    rel, store = DirReleases(tmp_path), Store()
    assert publish_overlays(rel, store, [stories("2026-12-07T10:00:00+05:30", 0.9)]) == 1
    assert publish_overlays(rel, store, [stories("2026-12-07T10:15:00+05:30", 0.88)]) == 0  # the same stories, a quarter hour older
    assert publish_overlays(rel, store, [stories("2026-12-07T10:30:00+05:30", 0.86, ("a", "b"))]) == 1  # a new story is a change


def test_a_crashed_overlays_only_publish_is_tried_again_next_time(tmp_path):
    from stockpilot.platform.screens import publish_overlays

    rel = DirReleases(tmp_path)
    with pytest.raises(RuntimeError):
        publish_overlays(rel, Store(crash_on="pointer:overlay:news-latest"), [_days("news-latest")])
    assert publish_overlays(rel, Store(), [_days("news-latest")]) == 1


def test_a_platform_run_can_publish_only_its_overlays(tmp_path):
    from dataclasses import replace

    from stockpilot.platform import run

    class Sink(Store):
        run_id = "platform-1"

    sink = Sink()
    [rep] = run([replace(job("movers", MOVERS), overlays=_days("news-latest"))], releases=DirReleases(tmp_path), env={}, payload_sink=sink, refresh=True)
    assert rep.ok, rep.error
    assert sink.keys() == ["pointer:overlay:news-latest"]  # no screen, no run pointer


def test_the_morning_prices_overlay_makes_the_next_live_quotes_go_out_even_if_they_did_not_change(tmp_path):
    """The morning run overwrites the `prices` overlay with the last close. A live quote identical to the one sent before it must be sent again."""
    from stockpilot.platform import screens

    rel, store = DirReleases(tmp_path), Store()
    publish(rel, job("movers", MOVERS), [], lambda: "t1")

    def live(model):
        return {"prices": {"as_of": "2026-12-03", "prices": {"AAA": {"close": 11.0, "prev_close": 10.0}}}}

    screens.publish_overlays(rel, store, [live])
    head = {"as_of": "2026-12-03", "symbol": "AAA", "name": "A", "isin": "X", "exchange": "NSE", "close": 10.5, "prev_close": 10.0, "delivery_pct": None}
    screens._keep_in_shards(rel, "head", {"AAA": head})
    assert publish_screens(rel, store, "r1") is True and store.keys()[-2:] == ["pointer:overlay:prices", "pointer:run"]  # the morning run's own prices
    store.puts.clear()
    assert screens.publish_overlays(rel, store, [live]) == 1 and store.keys() == ["pointer:overlay:prices"]


# ---- a rerun writes only what changed (#502) ----

def two_screens(market_as_of="2026-12-03", events_as_of="2026-12-03") -> list[Job]:
    ideas = Job.from_module("i", SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=(Section("events", "events", lambda rows, model: {"as_of": events_as_of, "since": None, "missing_sources": [], "events": []}),)))
    return [job("movers", {**MOVERS, "as_of": market_as_of}), ideas]


def keep(rel, jobs, moment="t1"):
    for j in jobs:
        publish(rel, j, [], lambda: moment)


def test_a_rerun_of_identical_screens_writes_nothing(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    keep(rel, two_screens())
    publish_screens(rel, store, "r1")
    store.puts.clear()
    keep(rel, two_screens(), "t2")
    assert not publish_screens(rel, store, "r2") and store.puts == []


def test_one_changed_screen_writes_that_screen_and_the_pointer(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    keep(rel, two_screens())
    assert publish_screens(rel, store, "r1")
    store.puts.clear()
    keep(rel, two_screens(events_as_of="2026-12-04"))
    assert publish_screens(rel, store, "r2")
    assert store.keys() == ["screen:r2:events", "pointer:run"]
    assert json.loads(store.puts[-1][1]) == {"run": "r2", "screens": {"events": "r2", "market": "r1"}}  # an unchanged screen stays at the run that wrote it


def test_the_first_publish_writes_every_screen_and_names_its_run_for_each(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    keep(rel, two_screens())
    publish_screens(rel, store, "r1")
    assert store.keys() == ["screen:r1:events", "screen:r1:market", "pointer:run"]
    assert json.loads(store.puts[-1][1])["screens"] == {"events": "r1", "market": "r1"}


def test_a_screen_that_comes_back_to_an_older_content_is_written_again(tmp_path):
    rel, store = DirReleases(tmp_path), Store()
    keep(rel, two_screens())
    publish_screens(rel, store, "r1")
    keep(rel, two_screens(events_as_of="2026-12-04"))
    publish_screens(rel, store, "r2")
    store.puts.clear()
    keep(rel, two_screens(events_as_of="2026-12-03"))
    publish_screens(rel, store, "r3")
    assert store.keys() == ["screen:r3:events", "pointer:run"]  # r2 holds the other content: the pointer must name r3


def test_a_crash_before_the_pointer_leaves_the_changed_screen_to_be_written_next_time(tmp_path):
    rel = DirReleases(tmp_path)
    keep(rel, two_screens())
    publish_screens(rel, Store(), "r1")
    keep(rel, two_screens(events_as_of="2026-12-04"))
    with pytest.raises(RuntimeError):
        publish_screens(rel, Store(crash_on="pointer:run"), "r2")
    store = Store()
    assert publish_screens(rel, store, "r3") and store.keys() == ["screen:r3:events", "pointer:run"]


def test_a_stale_dependents_screen_keeps_its_as_of_and_built_at_and_is_not_sent_again(tmp_path):
    """The screen half of the stale-run claim: a dependent whose inputs did not change leaves its section file byte for byte as it was
    (`as_of` is the price day in the body, `built_at` moves only when the body does) and `publish_screens` sends no new run."""
    store = DirReleases(tmp_path)
    pol = Policy(retries=1, backoff=0.0, breaker=50)
    movers = {"as_of": "2026-11-19", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}

    def prices(boom):
        def transform(raw):
            if boom:
                raise ValueError("transform blew up")
            return [{"date": "2026-11-19", "value": 1}]
        return Job("prices", {"p": Source("p", lambda w: [Item("https://p.test/a", w.end)], pol)}, transform,
                   Output(table="prices_t", key=("date",), columns={"date": "date", "value": "int64"}))

    calls = Job("calls", {"c": Source("c", lambda w: [Item("https://c.test/a", w.end)], pol)}, lambda raw: [{"key": "k", "value": 1}],
                Output(table="calls_t", key=("key",), columns={"key": "string", "value": "int64"}), ("prices",),
                sections=(Section("market", "movers", lambda rows, model: movers),))
    src = FakeSource({"https://p.test/a": [ok(b"x")], "https://c.test/a": [ok(b"y")]})

    def go(jobs, day):
        return run(jobs, releases=store, transport=src, env={}, sleep=lambda s: None, start=day, end=day)

    go([prices(False), calls], "2026-11-19")
    before = store.get("model", "payload_market.json")
    first = Store()
    assert publish_screens(store, first, "r1") is True
    reports = {r.name: r for r in go([prices(True), calls], "2026-11-20")}  # prices' transform now raises: calls runs on its last data
    assert not reports["prices"].ok and reports["calls"].ok and reports["calls"].stale == ["prices"]
    assert store.get("model", "payload_market.json") == before  # same bytes: as_of, built_at and body
    screen = current_screens(store)["market"]
    assert screen["as_of"] == "2026-11-19" and screen["built_at"] == json.loads(before)["built_at"]
    second = Store()
    assert publish_screens(store, second, "r2") is False and second.puts == []
