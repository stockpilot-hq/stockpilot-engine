"""The stock panel (GLOSSARY: Stock panel): action lookups, the head of a stock and the stock lookups the Jobs ask in one place. Seams: the module's
functions over rows and over a `ModelReader` on a small in-memory store. No network."""

from stockpilot.platform import stock_panel
from stockpilot.platform.publish import ModelReader


def action(ex, kind, share_factor=None, amount=None):
    return {"ex_date": ex, "kind": kind, "share_factor": share_factor, "amount": amount}


def row(day, close, prev, series="EQ"):
    return {"date": day, "symbol": "ABC", "series": series, "isin": "INE000A01010", "open": close, "high": close, "low": close, "close": close,
            "prev_close": prev, "volume": 10, "turnover": 1.0}


def test_a_day_with_no_delivery_figure_gives_none_never_zero():
    day = {**row("2026-12-03", 10.0, 10.0), "delivery_pct": None}
    assert stock_panel.head_of([day], {"INE000A01010": "Abc Ltd"}, "ABC")["delivery_pct"] is None


def test_one_action_listed_twice_adjusts_once():
    # the exchange can list a split under two subjects, or under a stock's old and new ISIN: same day, kind and size is one event
    twice = {"INE000A01010": [action("2026-11-04", "split", 10.0)], "INE000A01011": [action("2026-11-04", "split", 10.0), action("2026-11-04", "dividend", amount=1.0)]}
    got = stock_panel.actions_of([{"isin": "INE000A01010"}, {"isin": "INE000A01011"}], twice)
    assert [(a["kind"], a["share_factor"], a["amount"]) for a in got] == [("split", 10.0, None), ("dividend", None, 1.0)]


def test_a_stock_whose_isin_changed_finds_its_actions_under_the_old_isin_by_symbol():
    # the stock's rows hold only its new ISIN (its old one's NSE rows end the day before, too far from its first BSE row to be one history),
    # but the exchange listed the face-value split and bonus under the old ISIN and the same symbol
    old = {"INE000A01010": [{**action("2026-11-04", "split", 2.0), "symbol": "ABC"}, {**action("2026-11-04", "bonus", 2.0), "symbol": "ABC"}]}
    index = stock_panel.ActionIndex(old, {"ABC": old["INE000A01010"]})
    got = stock_panel.actions_of([{"isin": "INE000A01099", "symbol": "ABC"}], index)
    assert [(a["kind"], a["share_factor"]) for a in got] == [("split", 2.0), ("bonus", 2.0)]
    assert stock_panel.actions_of([{"isin": "INE000A01099", "symbol": "XYZ"}], index) == []


def test_actions_found_by_isin_and_by_symbol_count_once(tmp_path):
    from datetime import date

    from stockpilot.jobs import corporate_actions
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    r = {"symbol": "ABC", "isin": "INE000A01010", "ex_date": date(2026, 11, 4), "record_date": None, "kind": "split", "subject": "Split Rs 10 to Rs 1",
         "amount": None, "share_factor": 10.0, "face_value": 10.0, "source": "nse"}
    publish_table(store, corporate_actions.OUTPUT, [r], known_from="2026-11-01")
    index = stock_panel.actions_by_isin(ModelReader(store))
    assert len(stock_panel.actions_of([{"isin": "INE000A01010", "symbol": "ABC"}], index)) == 1
    assert len(stock_panel.actions_of([{"isin": "INE000A01010", "symbol": "ABC"}, {"isin": "INE000A01099", "symbol": "ABC"}], index)) == 1
    assert len(stock_panel.actions_of([{"isin": "INE000A01099", "symbol": "ABC"}], index)) == 1


def test_the_corporate_actions_table_is_read_by_isin_and_empty_before_its_first_run(tmp_path):
    from datetime import date

    from stockpilot.jobs import corporate_actions
    from stockpilot.platform.publish import publish_table
    from stockpilot.platform.releases import DirReleases

    store = DirReleases(tmp_path)
    assert stock_panel.actions_by_isin(ModelReader(store)) == {}
    r = {"symbol": "ABC", "isin": "INE000A01010", "ex_date": date(2026, 11, 4), "record_date": None, "kind": "split", "subject": "Split Rs 10 to Rs 1",
         "amount": None, "share_factor": 10.0, "face_value": 10.0, "source": "nse"}
    publish_table(store, corporate_actions.OUTPUT, [r], known_from="2026-11-01")
    [a] = stock_panel.actions_by_isin(ModelReader(store))["INE000A01010"]
    assert (a["kind"], a["share_factor"], str(a["ex_date"])) == ("split", 10.0, "2026-11-04")
