"""Revisable tables are append-only and carry known_from (ADR 0012, 0024): a past day sees only the rows known then."""
import pytest

from stockpilot.platform.job import Output
from stockpilot.platform.known_from import RewriteError, revisable_problem
from stockpilot.platform.publish import ModelReader, publish_table, read_table
from stockpilot.platform.releases import DirReleases

COLUMNS = {"isin": "string", "period_end": "date", "profit": "float64", "known_from": "date"}
RESULTS = Output(table="res", key=("isin", "period_end"), columns=COLUMNS, revisable=True)


def row(profit, isin="INE000A00001", period_end="2026-09-30"):
    return {"isin": isin, "period_end": period_end, "profit": profit}


@pytest.fixture
def store(tmp_path):
    return DirReleases(tmp_path)


def test_a_revision_appends_a_row_and_readers_see_the_day_they_ask_for(store):
    publish_table(store, RESULTS, [row(10.0)], known_from="2026-11-01")
    publish_table(store, RESULTS, [row(12.5)], known_from="2026-12-01")

    assert [r["profit"] for r in read_table(store, "res", history=True)] == [10.0, 12.5]
    assert [r["profit"] for r in read_table(store, "res")] == [12.5]
    assert [r["profit"] for r in read_table(store, "res", as_of="2026-11-15")] == [10.0]
    assert read_table(store, "res", as_of="2026-10-31") == []


def test_a_row_that_did_not_change_appends_nothing(store):
    publish_table(store, RESULTS, [row(10.0)], known_from="2026-11-01")
    again = publish_table(store, RESULTS, [row(10.0)], known_from="2026-12-01")
    assert not again.written
    assert len(read_table(store, "res", history=True)) == 1


def test_a_change_on_the_day_a_row_became_known_replaces_that_days_row(store):
    publish_table(store, RESULTS, [row(10.0)], known_from="2026-11-01")
    publish_table(store, RESULTS, [row(11.0)], known_from="2026-11-01")  # a second run the same day

    assert [r["profit"] for r in read_table(store, "res", history=True)] == [11.0]
    assert [r["profit"] for r in read_table(store, "res", as_of="2026-11-01")] == [11.0]


def test_a_same_day_change_keeps_the_earlier_days_row(store):
    publish_table(store, RESULTS, [row(10.0)], known_from="2026-11-01")
    publish_table(store, RESULTS, [row(12.0)], known_from="2026-12-01")
    publish_table(store, RESULTS, [row(13.0)], known_from="2026-12-01")

    assert [r["profit"] for r in read_table(store, "res", history=True)] == [10.0, 13.0]
    assert [r["profit"] for r in read_table(store, "res", as_of="2026-11-15")] == [10.0]


def test_a_change_dated_before_the_newest_row_is_still_refused(store):
    publish_table(store, RESULTS, [row(10.0)], known_from="2026-12-01")
    with pytest.raises(RewriteError):
        publish_table(store, RESULTS, [row(11.0)], known_from="2026-11-01")


def test_the_model_reader_reads_as_of_too(store):
    publish_table(store, RESULTS, [row(10.0), row(3.0, isin="INE000B00002")], known_from="2026-11-01")
    publish_table(store, RESULTS, [row(12.5)], known_from="2026-12-01")
    reader = ModelReader(store)

    assert sorted(r["profit"] for r in reader.rows("res")) == [3.0, 12.5]
    assert sorted(r["profit"] for r in reader.rows("res", ["isin", "profit"], as_of="2026-11-30")) == [3.0, 10.0]


def test_a_revisable_table_without_known_from_fails_the_check():
    bad = Output(table="res", key=("isin",), columns={"isin": "string"}, revisable=True)
    assert "known_from" in revisable_problem(bad)
    assert revisable_problem(RESULTS) is None
    assert revisable_problem(Output(table="plain", key=("isin",), columns={"isin": "string"})) is None
