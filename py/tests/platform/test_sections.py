"""Every payload section has one schema in the contract (ADR 0026 C1): a Job that declares a section without one fails
to load, and publish checks every section body against its schema before anything is sent."""
from types import SimpleNamespace

import pytest

from stockpilot.io.schemas import RowInvalid
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.publish import publish_screen_payloads, publish_stock_sections
from stockpilot.platform.releases import DirReleases

OUT = Output("t", ("k",), {"k": "string"})
GOOD_MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}
GOOD_RANK = {"as_of": "2026-12-03", "symbol": "TCS", "rank": 1, "of": 10, "score": 0.5}


class Sink:
    def __init__(self):
        self.sent, self.parts = [], {}

    def publish(self, key, envelope):
        self.sent.append(key)

    def publish_stock(self, as_of, parts):
        self.parts = parts


def module(*sections):
    return SimpleNamespace(SOURCES=(), transform=lambda raw: [], OUTPUT=OUT, SECTIONS=sections)


def test_a_section_with_no_schema_fails_at_load():
    with pytest.raises(ValueError, match="market.nonsense"):
        Job.from_module("j", module(Section("market", "nonsense", lambda rows, model: {})))


def test_a_stock_section_with_no_schema_fails_at_load():
    with pytest.raises(ValueError, match="stock.nonsense"):
        Job.from_module("j", module(Section("stock", "nonsense", lambda model: {}, stock=True)))


def test_a_stock_section_is_a_flag_on_the_stock_key():
    with pytest.raises(ValueError, match="stock"):
        Section("market", "movers", lambda model: {}, stock=True)


def test_sections_with_schemas_load_and_split_by_the_flag():
    job = Job.from_module("j", module(Section("market", "movers", lambda rows, model: GOOD_MOVERS), Section("stock", "rank", lambda model: {}, stock=True)))
    assert [s.section for s in job.screen_sections] == ["movers"] and [s.section for s in job.stock_sections] == ["rank"]


def test_a_screen_section_that_breaks_its_schema_fails_before_it_is_sent(tmp_path):
    job = Job.from_module("j", module(Section("market", "movers", lambda rows, model: {**GOOD_MOVERS, "unnamed": -1})))
    sink = Sink()
    with pytest.raises(RowInvalid, match="market.movers"):
        publish_screen_payloads(DirReleases(tmp_path), job, [], sink, lambda: "now")
    assert sink.sent == []


def test_a_screen_section_that_keeps_its_schema_is_sent(tmp_path):
    job = Job.from_module("j", module(Section("market", "movers", lambda rows, model: GOOD_MOVERS)))
    assert publish_screen_payloads(DirReleases(tmp_path), job, [], Sink(), lambda: "now") == 1


def test_a_stock_section_that_breaks_its_schema_fails_before_it_is_sent(tmp_path):
    job = Job.from_module("j", module(Section("stock", "rank", lambda model: {"TCS": {**GOOD_RANK, "rank": 0}}, stock=True)))
    sink = Sink()
    with pytest.raises(RowInvalid, match="stock.rank"):
        publish_stock_sections(DirReleases(tmp_path), job, sink)
    assert sink.parts == {}


def test_a_stock_section_that_keeps_its_schema_is_sent(tmp_path):
    job = Job.from_module("j", module(Section("stock", "rank", lambda model: {"TCS": GOOD_RANK}, stock=True)))
    assert publish_stock_sections(DirReleases(tmp_path), job, Sink()) == 1


def test_a_payload_with_no_day_is_kept_but_not_sent(tmp_path):
    """A Job with nothing to build yet (a weekend with no index levels) has no `as_of`; the Worker refuses a Part with no day,
    so the send is skipped (found by the first live morning run, 5 Dec)."""
    job = Job.from_module("j", module(Section("market", "sector", lambda rows, model: {"as_of": None, "sectors": []})))
    sink = Sink()
    assert publish_screen_payloads(DirReleases(tmp_path), job, [], sink, lambda: "now") == 0
    assert sink.sent == []
