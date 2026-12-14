"""Date files (ADR 0024): the calls table is one parquet file per date. A day's file only gains rows: a row whose key is
already in it is never replaced (what was said on a day stays said), and no other day's file is read or written."""
from stockpilot.platform.job import Output
from stockpilot.platform.publish import MODEL_TAG, ModelReader, publish_table, read_table
from stockpilot.platform.releases import DirReleases

OUT = Output(table="said", key=("date", "who"), columns={"date": "date", "who": "string", "what": "string"}, by_date=True)


def row(day, who="A", what="x"):
    return {"date": day, "who": who, "what": what}


def test_each_date_is_its_own_file(tmp_path):
    s = DirReleases(tmp_path)
    publish_table(s, OUT, [row("2026-12-03"), row("2026-12-04"), row("2026-12-04", "B")])
    assert sorted(n for n in s.assets(MODEL_TAG) if n.endswith(".parquet")) == ["said.2026-12-03.parquet", "said.2026-12-04.parquet"]
    assert [(r["date"].isoformat(), r["who"]) for r in read_table(s, "said")] == [("2026-12-03", "A"), ("2026-12-04", "A"), ("2026-12-04", "B")]


def test_a_second_writer_adds_to_the_days_file_and_never_replaces_a_row(tmp_path):
    s = DirReleases(tmp_path)
    publish_table(s, OUT, [row("2026-12-03", "A", "first")])
    publish_table(s, OUT, [row("2026-12-03", "A", "changed"), row("2026-12-03", "B", "second")])
    assert {r["who"]: r["what"] for r in read_table(s, "said")} == {"A": "first", "B": "second"}


def test_a_new_day_touches_no_earlier_file(tmp_path):
    s = DirReleases(tmp_path)
    publish_table(s, OUT, [row("2026-12-03")])
    before = s.puts
    publish_table(s, OUT, [row("2026-12-04")])
    assert s.puts - before == 2  # the day's file and the manifest
    assert publish_table(s, OUT, [row("2026-12-04")]).written is False


def test_a_reader_asks_only_for_the_days_it_needs(tmp_path):
    s = DirReleases(tmp_path)
    publish_table(s, OUT, [row("2026-12-03"), row("2026-12-04"), row("2026-12-05")])
    assert ModelReader(s).days("said", since="2026-12-04") == ["2026-12-04", "2026-12-05"]
    assert [r["date"].isoformat() for r in read_table(s, "said", since="2026-12-05")] == ["2026-12-05"]


PLACEHOLDER = Output(table="said", key=("date", "who"), columns={"date": "date", "who": "string", "what": "string"}, by_date=True, unmade=lambda r: r["what"] == "nothing")


def test_a_placeholder_row_is_replaced_by_a_later_real_one(tmp_path):
    s = DirReleases(tmp_path)
    publish_table(s, PLACEHOLDER, [row("2026-12-03", "A", "nothing"), row("2026-12-03", "B", "nothing")])
    publish_table(s, PLACEHOLDER, [row("2026-12-03", "A", "real"), row("2026-12-03", "B", "nothing")])
    assert {r["who"]: r["what"] for r in read_table(s, "said")} == {"A": "real", "B": "nothing"}


def test_a_real_row_is_never_replaced_by_a_rerun_even_by_a_placeholder(tmp_path):
    s = DirReleases(tmp_path)
    publish_table(s, PLACEHOLDER, [row("2026-12-03", "A", "real")])
    publish_table(s, PLACEHOLDER, [row("2026-12-03", "A", "nothing")])
    publish_table(s, PLACEHOLDER, [row("2026-12-03", "A", "other real")])
    assert {r["who"]: r["what"] for r in read_table(s, "said")} == {"A": "real"}
