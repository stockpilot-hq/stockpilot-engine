"""Real local history: the loader copies the `model` and `history-prices` releases into a folder outside git, joins prices before 2013 from
`history-prices` into `prices_raw` by ISIN, and reports what it holds. Seam: `fetch`, `join_early_prices`, `coverage` over a `DirReleases` folder.
The slice is one year of each file in its real shape (placeholder ISINs, a few stocks, a few days); no network."""
from datetime import date
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from stockpilot.platform import price_reader, real_history
from stockpilot.platform.price_reader import PriceReader
from stockpilot.platform.publish import MODEL_TAG, ModelReader
from stockpilot.platform.real_history import HISTORY_TAG, HistoryMissing, RealHistory
from stockpilot.platform.releases import DirReleases

A, B, C = "INE000AAA011", "INE000BBB012", "INE000CCC013"  # A trades on both exchanges, B on NSE only (delisted), C on BSE only and its rows carry no ISIN
D = date.fromisoformat


def parquet(rows: list[dict], schema: pa.Schema) -> bytes:
    sink = pa.BufferOutputStream()
    pq.write_table(pa.Table.from_pylist(rows, schema=schema), sink)
    return sink.getvalue().to_pybytes()


NSE_SCHEMA = pa.schema([("exchange", pa.string()), ("symbol", pa.string()), ("code", pa.string()), ("series", pa.string()), ("isin", pa.string()), ("date", pa.date32()),
                        ("open", pa.float64()), ("high", pa.float64()), ("low", pa.float64()), ("close", pa.float64()), ("prev_close", pa.float64()), ("volume", pa.int64()),
                        ("trades", pa.int64()), ("value", pa.float64()), ("source", pa.string())])
MAP_SCHEMA = pa.schema([("exchange", pa.string()), ("key", pa.string()), ("symbol", pa.string()), ("isin", pa.string()), ("first_seen", pa.date32()), ("last_seen", pa.date32())])
CHECKED = pa.schema([("exchange", pa.string()), ("date", pa.date32()), ("rows", pa.int64())])


def bar(exchange, symbol, day, close, isin=None, code=None, series="EQ"):
    return {"exchange": exchange, "symbol": symbol, "code": code, "series": series, "isin": isin, "date": D(day), "open": close, "high": close, "low": close, "close": close,
            "prev_close": close - 1, "volume": 10, "trades": None, "value": close * 10, "source": exchange.lower()}


def prices_raw_2013(isin, day, close):
    return {"isin": isin, "symbol": "AAA", "series": "EQ", "date": D(day), "open": close, "high": close, "low": close, "close": close, "prev_close": close - 1, "volume": 10,
            "turnover": close * 10, "trades": 1, "delivery_qty": None, "delivery_pct": None, "exchange": "NSE"}


RAW_SCHEMA = pa.schema([("isin", pa.string()), ("symbol", pa.string()), ("series", pa.string()), ("date", pa.date32()), ("open", pa.float64()), ("high", pa.float64()),
                        ("low", pa.float64()), ("close", pa.float64()), ("prev_close", pa.float64()), ("volume", pa.int64()), ("turnover", pa.float64()),
                        ("trades", pa.int64()), ("delivery_qty", pa.int64()), ("delivery_pct", pa.float64()), ("exchange", pa.string())])


@pytest.fixture
def remote(tmp_path):
    """A stand-in for the two GitHub releases: NSE 2010 and 2012 (1998-style gap is 2011), BSE 2010, one prices_raw year, the isin map and an unrelated shard."""
    r = DirReleases(tmp_path / "remote")
    r.put(HISTORY_TAG, "prices-NSE-2010.parquet", parquet([bar("NSE", "AAA", "2010-01-04", 100.0, A), bar("NSE", "AAA", "2010-01-05", 101.0, A),
                                                          bar("NSE", "BBB", "2010-01-04", 50.0, B)], NSE_SCHEMA))
    r.put(HISTORY_TAG, "prices-NSE-2012.parquet", parquet([bar("NSE", "AAA", "2012-06-01", 120.0, A)], NSE_SCHEMA))
    r.put(HISTORY_TAG, "prices-BSE-2010.parquet", parquet([bar("BSE", "AAA", "2010-01-04", 100.5, A, code="500001", series="A"),
                                                          bar("BSE", None, "2010-01-04", 20.0, None, code="500003", series="B")], NSE_SCHEMA))
    r.put(HISTORY_TAG, "isin_map.parquet", parquet([
        {"exchange": "BSE", "key": "500003", "symbol": "CCC", "isin": C, "first_seen": D("2009-01-01"), "last_seen": D("2011-01-01")},
        {"exchange": "NSE", "key": "AAA", "symbol": "AAA", "isin": A, "first_seen": D("2010-01-01"), "last_seen": D("2026-01-01")}], MAP_SCHEMA))
    r.put(HISTORY_TAG, "corporate_actions.parquet", b"x")
    r.put(HISTORY_TAG, "checked-NSE-2010.parquet", parquet([{"exchange": "NSE", "date": D("2010-01-04"), "rows": 2}], CHECKED))
    r.put(MODEL_TAG, "prices_raw.2013.parquet", parquet([prices_raw_2013(A, "2013-01-02", 130.0)], RAW_SCHEMA))
    r.put(MODEL_TAG, "prices_raw.manifest.json", b'{"files": {"prices_raw.2013.parquet": {"first": "2013-01-02", "last": "2013-01-02"}}, "newest": "2013-01-02"}')
    r.put(MODEL_TAG, "stock_shard.1.json", b"{}")
    r.put(MODEL_TAG, "payload_today.json", b"{}")
    return r


@pytest.fixture
def folder(remote, tmp_path):
    out = tmp_path / "local"
    real_history.fetch(remote, out)
    return out


def test_fetch_copies_what_the_replay_reads_and_leaves_the_screens_files_behind(remote, tmp_path):
    out = tmp_path / "local"
    real_history.fetch(remote, out)
    local = DirReleases(out)
    assert {"prices-NSE-2010.parquet", "isin_map.parquet", "corporate_actions.parquet"} <= set(local.assets(HISTORY_TAG))
    assert set(local.assets(MODEL_TAG)) == {"prices_raw.2013.parquet", "prices_raw.manifest.json"}  # no shard, no payload


def test_a_second_fetch_downloads_nothing_it_already_holds(remote, tmp_path):
    out = tmp_path / "local"
    real_history.fetch(remote, out)
    remote.reads.clear()
    assert real_history.fetch(remote, out) == 0
    assert not remote.reads


def test_a_download_the_connection_drops_is_asked_for_again(remote, tmp_path):
    drops = []

    class Flaky(DirReleases):
        def get(self, tag, name):
            if name == "isin_map.parquet" and len(drops) < 2:
                drops.append(name)
                raise ConnectionResetError("reset by peer")
            return super().get(tag, name)

    flaky = Flaky(remote.root)
    assert real_history.fetch(flaky, tmp_path / "local", sleep=lambda s: None) > 0
    assert len(drops) == 2 and (tmp_path / "local" / HISTORY_TAG / "isin_map.parquet").exists()


def test_prices_before_2013_are_joined_into_prices_raw_by_isin(folder):
    real_history.join_early_prices(folder)
    reader = PriceReader(ModelReader(DirReleases(folder)))
    bars = reader.bars([A, B, C], "2010-01-01", "2013-12-31", columns=["exchange"])
    assert [(b["date"], b["close"], b["exchange"]) for b in bars[A]] == [(D("2010-01-04"), 100.0, "NSE"), (D("2010-01-05"), 101.0, "NSE"), (D("2012-06-01"), 120.0, "NSE"),
                                                                       (D("2013-01-02"), 130.0, "NSE")]  # 2013 on is the model's own year file, untouched
    assert [b["close"] for b in bars[B]] == [50.0]  # a delisted name stays
    assert [(b["date"], b["close"]) for b in bars[C]] == [(D("2010-01-04"), 20.0)]  # no ISIN in the BSE row: found through isin_map by its code


def test_the_join_is_rerunnable_and_keeps_the_manifest_true(folder):
    real_history.join_early_prices(folder)
    first = {p.name: p.read_bytes() for p in (folder / MODEL_TAG).iterdir()}
    real_history.join_early_prices(folder)
    assert {p.name: p.read_bytes() for p in (folder / MODEL_TAG).iterdir()} == first
    assert ModelReader(DirReleases(folder)).newest("prices_raw") == "2013-01-02"


def test_a_row_whose_isin_no_map_names_is_counted_not_kept(remote, tmp_path):
    remote.put(HISTORY_TAG, "prices-BSE-2012.parquet", parquet([bar("BSE", None, "2012-01-02", 9.0, None, code="999999", series="B")], NSE_SCHEMA))
    out = tmp_path / "local"
    real_history.fetch(remote, out)
    assert real_history.join_early_prices(out).unmapped == {2012: 1}
    assert "2012: 50% of the rows have no ISIN and are left out" in RealHistory(out, tri_csv=out / "none.csv").coverage().gaps
    assert [b["date"] for b in PriceReader(ModelReader(DirReleases(out))).bars([A, C], "2012-01-01", "2012-12-31")[A]] == [D("2012-06-01")]


def test_the_report_names_years_exchanges_the_index_span_and_every_gap(folder, tmp_path):
    real_history.join_early_prices(folder)
    tri = tmp_path / "tri.csv"
    tri.write_text("date,tri,ntr\n2010-01-04,100.0,\n2010-01-05,101.0,99.0\n")
    report = RealHistory(folder, tri_csv=tri).coverage()
    assert report.price_years == {"NSE": [2010, 2012, 2013], "BSE": [2010]}
    assert report.price_span == {"NSE": ("2010-01-04", "2013-01-02"), "BSE": ("2010-01-04", "2010-01-04")}
    assert report.tri_span == ("2010-01-04", "2010-01-05") and report.tri_rows == 2
    text = report.render()
    assert "NSE: 2010, 2012-2013" in text and "tri: 2010-01-04 to 2010-01-05" in text
    assert {"NSE has no prices for 2011", "model table results is missing", "model table master is missing", "model table index_levels is missing"} <= set(report.gaps)
    assert text.count("GAP ") == len(report.gaps)


def test_master_coverage_is_the_dated_labels_it_holds(folder):
    schema = pa.schema([("isin", pa.string()), ("industry", pa.string()), ("delisted_on", pa.date32()), ("known_from", pa.date32())])
    (folder / MODEL_TAG / "master.parquet").write_bytes(parquet([
        {"isin": A, "industry": "Banks", "delisted_on": None, "known_from": D("2026-12-07")},
        {"isin": B, "industry": None, "delisted_on": D("2015-01-01"), "known_from": D("2026-12-07")}], schema))
    master = RealHistory(folder).coverage().master
    assert master == {"stocks": 2, "labelled": 1, "delisted": 1, "known_from": ("2026-12-07", "2026-12-07")}


def test_nothing_real_is_missing_loudly_not_made_up(tmp_path):
    with pytest.raises(HistoryMissing, match="run the loader"):
        RealHistory(tmp_path / "nothing").prices()
    (tmp_path / "empty" / MODEL_TAG).mkdir(parents=True)
    with pytest.raises(HistoryMissing):
        RealHistory(tmp_path / "empty").prices()


def test_past_data_reads_only_the_local_release_folder_never_the_made_up_seed():
    source = Path(real_history.__file__).read_text() + Path(price_reader.__file__).read_text()
    for forbidden in ("previewseed", "tools/fake", "dev-local", "stockpilot.db", "SQLITE_PATH", "SEED"):
        assert forbidden not in source


def test_prices_are_read_through_the_price_reader_over_the_folder(folder):
    real_history.join_early_prices(folder)
    assert RealHistory(folder).prices().latest([A], "2012-06-05")[A]["close"] == 120.0
