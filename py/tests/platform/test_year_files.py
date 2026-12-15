"""Year files (ADR 0024): a long table is one parquet file per year; a run rewrites only the years it adds rows to,
and a reader asks only for the years it needs. The store here is a counting local folder."""
from stockpilot.platform.job import Output
from stockpilot.platform.publish import (
    MODEL_TAG,
    ModelReader,
    publish_table,
    read_table,
)
from stockpilot.platform.releases import DirReleases

OUT = Output(table="px", key=("date", "sym"), columns={"date": "date", "sym": "string", "close": "float64"}, by_year=True)


class CountingStore(DirReleases):
    def __init__(self, root):
        super().__init__(root)
        self.got: list[str] = []

    def get(self, tag, name):
        self.got.append(name)
        return super().get(tag, name)


def row(day, sym="A", close=1.0):
    return {"date": day, "sym": sym, "close": close}


def seeded(tmp_path):
    s = CountingStore(tmp_path)
    publish_table(s, OUT, [row("2023-12-29"), row("2024-12-31"), row("2025-01-02")])
    return s


def test_each_year_is_its_own_file(tmp_path):
    s = seeded(tmp_path)
    assert sorted(n for n in s.assets(MODEL_TAG) if n.endswith(".parquet")) == ["px.2023.parquet", "px.2024.parquet", "px.2025.parquet"]


def test_a_run_that_adds_one_day_rewrites_only_the_current_year(tmp_path):
    s = seeded(tmp_path)
    before = s.puts
    s.got.clear()
    pub = publish_table(s, OUT, [row("2025-01-03")])
    assert pub.written and s.puts - before == 2  # the year's file and the manifest
    assert "px.2023.parquet" not in s.got and "px.2024.parquet" not in s.got  # earlier years are not even read
    assert [r["date"].isoformat() for r in read_table(s, "px")] == ["2023-12-29", "2024-12-31", "2025-01-02", "2025-01-03"]


def test_a_rerun_with_the_same_rows_writes_nothing(tmp_path):
    s = seeded(tmp_path)
    before = s.puts
    assert not publish_table(s, OUT, [row("2025-01-02")]).written
    assert s.puts == before


def test_a_new_row_replaces_the_row_with_the_same_key_within_its_year(tmp_path):
    s = seeded(tmp_path)
    publish_table(s, OUT, [row("2025-01-02", close=9.0)])
    assert [r["close"] for r in read_table(s, "px") if r["date"].isoformat() == "2025-01-02"] == [9.0]


def test_a_reader_asks_only_for_the_years_it_needs(tmp_path):
    s = seeded(tmp_path)
    s.got.clear()
    m = ModelReader(s)
    assert [r["sym"] for r in m.rows("px", since="2024-12-31")] == ["A", "A"]
    assert m.days("px", since="2025-01-01") == ["2025-01-02"]
    assert set(s.got) == {"px.2024.parquet", "px.2025.parquet"}


def test_a_year_file_written_before_a_column_existed_reads_it_as_empty(tmp_path):
    # a table gains a column (prices_raw gained `exchange`): the years not yet rewritten answer null for it instead of failing the read
    s = CountingStore(tmp_path)
    publish_table(s, OUT, [row("2023-12-29", "A", 1.0)])
    wider = Output(table="px", key=("date", "sym"), columns={"date": "date", "sym": "string", "close": "float64", "venue": "string"}, by_year=True)
    publish_table(s, wider, [{**row("2025-01-02", "B", 2.0), "venue": "NSE"}])
    got = ModelReader(s).rows("px", ["date", "sym", "venue"])
    assert [(r["sym"], r["venue"]) for r in got] == [("A", None), ("B", "NSE")]
