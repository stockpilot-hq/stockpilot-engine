"""Revisable data (results, the master list) is append-only and carries known_from (ADR 0012, 0024). The check reads each Job's
declared Outputs; the as-of test runs on the recorded data."""
import shutil

import pytest
from test_model_tables_key_stocks_by_isin import declared_outputs

from stockpilot.platform.known_from import RewriteError, revisable_problem
from stockpilot.platform.publish import publish_table, read_table
from stockpilot.platform.releases import DirReleases

REVISABLE_TABLES = {"master", "results", "events", "fundamentals"}  # calls join when their table lands (ADR 0024)


def test_every_revisable_table_carries_known_from_and_none_is_missing():
    outputs = {o.table: o for o in declared_outputs()}
    assert REVISABLE_TABLES <= set(outputs)
    assert [t for t in REVISABLE_TABLES if not outputs[t].revisable] == []
    assert [p for o in outputs.values() if (p := revisable_problem(o))] == []


def test_the_recorded_master_list_excludes_a_later_revision(real_run, tmp_path):
    from helpers import REAL_END

    from stockpilot.jobs import master

    shutil.copytree(real_run[0].root, tmp_path / "copy")  # the recorded run is shared by other tests: revise a copy
    store = DirReleases(tmp_path / "copy")
    before = {r["isin"]: r for r in read_table(store, "master")}
    isin, old = next(iter(before.items()))
    assert str(old["known_from"]) == REAL_END
    revised = {k: v for k, v in old.items() if k != "known_from"} | {"name": "A later name"}
    publish_table(store, master.OUTPUT, [revised], known_from="2099-01-01")

    assert {r["isin"]: r for r in read_table(store, "master", as_of=REAL_END)}[isin]["name"] == old["name"]
    assert {r["isin"]: r for r in read_table(store, "master")}[isin]["name"] == "A later name"
    with pytest.raises(RewriteError):  # a day before the newest row would rewrite history
        publish_table(store, master.OUTPUT, [revised | {"name": "Rewritten"}], known_from="2098-01-01")


def test_a_stocks_industry_label_is_dated_history_in_the_master(real_run, tmp_path):
    from helpers import REAL_END

    from stockpilot.jobs import master

    shutil.copytree(real_run[0].root, tmp_path / "copy")
    store = DirReleases(tmp_path / "copy")
    old = next(r for r in read_table(store, "master") if r["industry"])
    revised = {k: v for k, v in old.items() if k != "known_from"} | {"industry": "A later industry"}
    publish_table(store, master.OUTPUT, [revised], known_from="2099-01-01")

    mine = lambda rows: next(r for r in rows if r["isin"] == old["isin"])  # noqa: E731
    assert mine(read_table(store, "master", as_of=REAL_END))["industry"] == old["industry"]
    assert mine(read_table(store, "master"))["industry"] == "A later industry"
    assert [r["industry"] for r in read_table(store, "master", history=True) if r["isin"] == old["isin"]] == [old["industry"], "A later industry"]
