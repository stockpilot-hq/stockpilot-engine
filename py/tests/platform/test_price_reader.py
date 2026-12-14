"""The price reader: a stock's price on a day, over the `prices_raw` model table. Seam: `PriceReader(ModelReader(store))` with its two answers,
`bars` and `latest`, and the pure `one_per_day`. One day of small in-memory rows in the table's own shape; nothing replays long history."""
from datetime import date

from stockpilot.platform import price_reader
from stockpilot.platform.price_reader import PriceReader
from stockpilot.platform.publish import ModelReader, publish_table
from stockpilot.platform.releases import DirReleases

from stockpilot.jobs.prices_nse import OUTPUT

D1, D2, D3 = "2026-12-01", "2026-12-02", "2026-12-03"


def bar(isin, day, close, prev, series="EQ", exchange="NSE", symbol=None, turnover=5e7):
    return {"isin": isin, "symbol": symbol or isin[-3:], "series": series, "date": date.fromisoformat(day), "open": close, "high": close, "low": close, "close": close,
            "prev_close": prev, "volume": 100, "turnover": turnover, "trades": 1, "delivery_qty": None, "delivery_pct": None, "exchange": exchange}


def reader(tmp_path, rows):
    store = DirReleases(tmp_path)
    publish_table(store, OUTPUT, rows)
    return PriceReader(ModelReader(store))


MAIN, SME, BSEONLY = "INE000AAA", "INE000SME", "INE000BSE"
RECORDED = [  # the shapes the exchanges' files give: a main-board stock priced twice on a day, an SME stock, a BSE-only stock, a stock whose previous close is empty
    bar(MAIN, D2, 100.0, 99.0), bar(MAIN, D3, 102.0, 100.0), bar(MAIN, D3, 90.0, 88.0, series="BE"),
    bar(SME, D3, 50.0, 48.0, series="SM", symbol="SMECO"),
    bar(BSEONLY, D3, 61.0, 60.0, series="X", exchange="BSE", symbol="ONLYBSE"),
    bar("INE000NEW", D2, 20.0, 19.0), bar("INE000NEW", D3, 21.0, None),
]


def test_the_best_series_wins_and_a_stock_has_one_row_a_day(tmp_path):
    bars = reader(tmp_path, RECORDED).bars([MAIN], since=D1)[MAIN]
    assert [(str(b["date"]), b["series"], b["close"]) for b in bars] == [(D2, "EQ", 100.0), (D3, "EQ", 102.0)]


def test_a_better_series_wins_whatever_the_file_order():
    rows = [bar(MAIN, D3, 90.0, 88.0, series="BE"), bar(MAIN, D3, 102.0, 100.0, series="EQ"), bar(MAIN, D3, 70.0, 70.0, series="SM")]
    assert [b["series"] for b in price_reader.one_per_day(rows)] == ["EQ"]


def test_a_row_with_no_close_or_a_series_that_is_not_a_stock_is_not_a_bar():
    rows = [bar(MAIN, D3, 0.0, 100.0), bar(MAIN, D2, 101.0, 100.0), bar(MAIN, D3, 130.0, 100.0, series="GB")]
    assert [str(b["date"]) for b in price_reader.one_per_day(rows)] == [D2]


def test_the_latest_close_comes_with_the_exchanges_previous_close(tmp_path):
    q = reader(tmp_path, RECORDED).latest([MAIN])[MAIN]
    assert (str(q["date"]), q["close"], q["prev_close"]) == (D3, 102.0, 100.0)


def test_an_empty_previous_close_is_the_previous_trading_days_close(tmp_path):
    q = reader(tmp_path, RECORDED).latest(["INE000NEW"])["INE000NEW"]
    assert (q["close"], q["prev_close"]) == (21.0, 20.0)


def test_a_stock_with_one_day_and_no_previous_close_has_none(tmp_path):
    rows = [bar(MAIN, D3, 102.0, None)]
    assert reader(tmp_path, rows).latest([MAIN])[MAIN]["prev_close"] is None


def test_an_sme_stock_and_a_bse_only_stock_are_priced_like_any_other(tmp_path):
    got = reader(tmp_path, RECORDED).latest([SME, BSEONLY])
    assert (got[SME]["series"], got[SME]["close"], got[SME]["prev_close"]) == ("SM", 50.0, 48.0)
    assert (got[BSEONLY]["exchange"], got[BSEONLY]["close"], got[BSEONLY]["prev_close"]) == ("BSE", 61.0, 60.0)


def test_latest_with_no_stocks_named_answers_every_stock_priced(tmp_path):
    assert set(reader(tmp_path, RECORDED).latest()) == {MAIN, SME, BSEONLY, "INE000NEW"}


def test_latest_can_be_keyed_by_symbol(tmp_path):
    assert reader(tmp_path, RECORDED).latest(["ONLYBSE"], by="symbol")["ONLYBSE"]["close"] == 61.0


def test_a_stock_not_priced_in_the_window_is_absent(tmp_path):
    rows = [bar(MAIN, "2026-10-01", 100.0, 99.0), bar(SME, D3, 50.0, 48.0, series="SM")]
    assert set(reader(tmp_path, rows).latest([MAIN, SME])) == {SME}


def test_latest_as_of_a_day_ignores_later_days(tmp_path):
    q = reader(tmp_path, RECORDED).latest([MAIN], as_of=D2)[MAIN]
    assert (str(q["date"]), q["close"]) == (D2, 100.0)


def test_bars_cover_the_window_asked_for(tmp_path):
    bars = reader(tmp_path, RECORDED).bars([MAIN, SME], since=D3)
    assert {k: [str(b["date"]) for b in v] for k, v in bars.items()} == {MAIN: [D3], SME: [D3]}




def test_the_latest_close_fetches_no_year_file_before_its_window(tmp_path):
    store = DirReleases(tmp_path)
    publish_table(store, OUTPUT, [bar(MAIN, "2024-12-30", 90.0, 89.0), bar(MAIN, D3, 102.0, 100.0)])
    store.reads.clear()
    assert PriceReader(ModelReader(store)).latest([MAIN])[MAIN]["close"] == 102.0
    assert sorted(name for _, name in store.reads) == ["prices_raw.2026.parquet", "prices_raw.manifest.json"]
