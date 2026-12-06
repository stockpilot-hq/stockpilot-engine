"""Every payload section has one schema in the contract (ADR 0026 C1): a Job that declares a section without one fails
to load, and publish checks every section body against its schema before anything is sent."""
from types import SimpleNamespace

import pytest

from stockpilot.io.schemas import RowInvalid
from stockpilot.platform.job import Job, Output, Section
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import current_screens, publish

OUT = Output("t", ("k",), {"k": "string"})
GOOD_MOVERS = {"as_of": "2026-12-03", "floor_cr": 5.0, "gainers": [], "losers": [], "unnamed": 0}
GOOD_RANK = {"as_of": "2026-12-03", "symbol": "TCS", "rank": 1, "of": 10, "score": 0.5, "flags": []}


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


def test_a_screen_section_that_breaks_its_schema_fails_before_it_is_kept(tmp_path):
    job = Job.from_module("j", module(Section("market", "movers", lambda rows, model: {**GOOD_MOVERS, "unnamed": -1})))
    store = DirReleases(tmp_path)
    with pytest.raises(RowInvalid, match="market.movers"):
        publish(store, job, [], lambda: "now")
    assert current_screens(store) == {}


def test_a_screen_section_that_keeps_its_schema_is_kept_and_counted(tmp_path):
    job = Job.from_module("j", module(Section("market", "movers", lambda rows, model: GOOD_MOVERS)))
    store = DirReleases(tmp_path)
    assert publish(store, job, [], lambda: "now") == 1
    assert current_screens(store)["market"]["body"]["sections"]["movers"] == GOOD_MOVERS


def test_a_stock_section_that_breaks_its_schema_fails_before_it_is_kept(tmp_path):
    job = Job.from_module("j", module(Section("stock", "rank", lambda model: {"TCS": {**GOOD_RANK, "rank": 0}}, stock=True)))
    store = DirReleases(tmp_path)
    with pytest.raises(RowInvalid, match="stock.rank"):
        publish(store, job, [], lambda: "now")
    assert current_screens(store) == {}


def test_a_stock_section_that_keeps_its_schema_is_kept_and_counted(tmp_path):
    job = Job.from_module("j", module(Section("stock", "rank", lambda model: {"TCS": GOOD_RANK}, stock=True)))
    store = DirReleases(tmp_path)
    assert publish(store, job, [], lambda: "now") == 1
    assert current_screens(store)["stock-118"]["body"]["stocks"]["TCS"]["rank"] == GOOD_RANK


def test_a_screen_with_no_day_is_kept_with_no_day(tmp_path):
    """A Job with nothing to build yet (a weekend with no index levels) has no `as_of`: the screen is kept and says so."""
    job = Job.from_module("j", module(Section("market", "sector", lambda rows, model: {"as_of": None, "sectors": []})))
    store = DirReleases(tmp_path)
    publish(store, job, [], lambda: "now")
    assert current_screens(store)["market"]["as_of"] is None
