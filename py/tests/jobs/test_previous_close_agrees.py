"""One stock on one day: the stock head, the chart, the news card and the model read's price all show the same previous close, whichever way the exchange's
file gave it (the price reader's previous-close rule). Two days of one stock, in memory."""
from datetime import date, datetime

import pytest
from helpers import list_stocks

from stockpilot.platform import stock_panel
from stockpilot.jobs import model_read, news_tag, stock_chart
from stockpilot.jobs.prices_nse import OUTPUT
from stockpilot.platform.publish import ModelReader, publish_table
from stockpilot.platform.releases import DirReleases

ISIN = "INE000AAA018"


def row(day, close, prev):
    return {"isin": ISIN, "symbol": "AAA", "series": "EQ", "date": date.fromisoformat(day), "open": close, "high": close, "low": close, "close": close,
            "prev_close": prev, "volume": 100, "turnover": 5e7, "trades": 1, "delivery_qty": None, "delivery_pct": None, "exchange": "NSE"}


@pytest.mark.parametrize("exchange_prev", [100.0, None], ids=["the exchange gave it", "the exchange left it empty"])
def test_head_chart_news_card_and_model_read_show_one_previous_close(tmp_path, monkeypatch, exchange_prev):
    store = DirReleases(tmp_path)
    publish_table(store, OUTPUT, [row("2026-12-02", 100.0, 99.0), row("2026-12-03", 102.0, exchange_prev)])
    list_stocks(store, ISIN, day="2026-12-03")
    model = ModelReader(store)
    built = {sec.section: sec.build(model) for sec in stock_chart.SECTIONS}
    monkeypatch.setattr(news_tag, "ist_now", lambda: datetime(2026, 12, 4, 9, 0))

    head = built["head"]["AAA"]["prev_close"]
    chart = built["chart"]["AAA"]["c"][-2]
    card = news_tag._quotes(model, {"AAA"})["AAA"]["prev_close"]
    read = model_read._day_prices(model.table("prices_raw", list(stock_panel.COLUMNS)), "2026-12-03")[ISIN][1]
    assert head == chart == card == read == 100.0
