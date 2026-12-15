"""Two views (#459, ADR 0028): the model's latest read of a stock beside the mechanical call, dated, with a mark when they disagree. Seam:
`two_views.current` on a store holding `model_views` and the calls history (the shapes the Jobs write). No model, no network."""
from stockpilot.jobs.model_read import COLUMNS, OUTPUT
from stockpilot.model import two_views
from stockpilot.platform import calls_history
from stockpilot.platform.publish import ModelReader, publish_table
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-03"


def read(isin, day, call="buy", chance=70, code_call="avoid", **over):
    base = {c: None for c in COLUMNS}
    return {**base, "date": day, "isin": isin, "symbol": isin[-1], "tier": "action", "triggers": "verdict changed", "call": call, "chance_pct": chance,
            "code_call": code_call, "code_chance_pct": 35, "summary_en": "s", "summary_bn": "ব", "reasons_json": "[]", "risks_json": "[]", "model": "haiku", **over}


def forecast(isin, verdict, day=DAY):
    return calls_history.row(date=day, isin=isin, symbol=isin[-1], exchange="NSE", kind="forecast", horizon_days=63, verdict=verdict, chance=0.4,
                             sell_at_once_at=1.0)


def store_with(tmp_path, reads, forecasts):
    store = DirReleases(tmp_path)
    for r in reads:
        publish_table(store, OUTPUT, [r])
    for f in forecasts:
        publish_table(store, calls_history.CALLS, [f])
    return ModelReader(store)


def test_the_model_disagreeing_with_todays_mechanical_call_marks_two_views(tmp_path):
    model = store_with(tmp_path, [read("A", DAY, call="buy")], [forecast("A", "Weak")])
    got = two_views.current(model)["A"]
    assert (got["on"], got["call"], got["chance_pct"], got["two_views"]) == (DAY, "buy", 70, True)


def test_the_same_word_is_one_view_and_no_mark(tmp_path):
    model = store_with(tmp_path, [read("A", DAY, call="avoid")], [forecast("A", "Sell")])  # Sell and Weak both read "avoid"
    assert two_views.current(model)["A"]["two_views"] is False


def test_a_read_older_than_the_stale_days_is_shown_with_its_date_but_marks_nothing(tmp_path):
    model = store_with(tmp_path, [read("A", "2026-11-20", call="buy")], [forecast("A", "Weak")])
    got = two_views.current(model)["A"]
    assert got["on"] == "2026-11-20" and got["call"] == "buy" and got["two_views"] is False


def test_the_newest_read_of_a_stock_is_the_one_kept(tmp_path):
    model = store_with(tmp_path, [read("A", "2026-12-01", call="avoid"), read("A", DAY, call="buy")], [forecast("A", "Weak")])
    got = two_views.current(model)["A"]
    assert (got["on"], got["call"]) == (DAY, "buy")


def test_a_stock_with_no_forecast_is_not_marked(tmp_path):
    model = store_with(tmp_path, [read("A", DAY, call="buy")], [forecast("B", "Weak")])
    assert two_views.current(model)["A"]["two_views"] is False


def test_no_reads_yet_is_no_views(tmp_path):
    assert two_views.current(store_with(tmp_path, [], [forecast("A", "Weak")])) == {}
