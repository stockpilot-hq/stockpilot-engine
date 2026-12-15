"""valuation (#456): one stock's price-to-earnings figure against its own quarter-end history and against its sector's middle figure, the
`valuation` section of the stock payload. Seams: `valuation.build` (the rules, on plain rows) and the fundamentals Job's section over model
tables (the glue). The figures are built to shape: no real Yahoo or exchange answer reaches a builder, so the first real run is the proof."""
from datetime import date, timedelta

import pyarrow as pa
import pytest

from stockpilot.jobs import fundamentals
from stockpilot.jobs.fundamentals import valuation

AS_OF = "2026-12-07"


def f(number=None, text=None, day=AS_OF, stale=0):
    return {"number": number, "text": text, "as_of": day, "stale": stale}


def quarter_ends(n, last=date(2026, 9, 30)):
    """The n quarter ends up to and including `last`, oldest first."""
    ends = []
    y, m = last.year, last.month
    for _ in range(n):
        d = date(y, m, 1) + timedelta(days=32)
        ends.append(date(d.year, d.month, 1) - timedelta(days=1))
        m -= 3
        if m < 1:
            m, y = m + 12, y - 1
    return sorted(ends)


def history(n=12, eps=5.0, price=300.0, basis="consolidated"):
    """n quarters of EPS and a close on each quarter end: the trailing four quarters add to 4 x eps, so the PE at every point is price / (4 x eps)."""
    ends = quarter_ends(n)
    quarters = [{"period_end": e, "basis": basis, "eps": eps, "filed_on": e + timedelta(days=45)} for e in ends]
    closes = [(e, price) for e in ends]
    return quarters, closes


def go(pe=24.0, n=12, peers=(), sector="Industrials", splits=(), quarters_closes=None, **fields):
    quarters, closes = quarters_closes or history(n)
    have = {"pe": f(pe), "sector": f(text=sector), **fields}
    if pe is None:
        del have["pe"]
    return valuation.build("ALPHA", have, quarters, closes, list(splits), list(peers), as_of=AS_OF, stale=False)


def test_a_price_above_its_own_usual_level_says_above_with_the_median_and_the_span():
    got = go(pe=24.0)  # 300 / 20 = 15 at every quarter end
    assert got["own"] == {"median": 15.0, "years": 2.0, "points": 9} and got["vs_own"] == "above" and got["pe"] == 24.0


def test_near_is_within_fifteen_percent_of_the_median_and_below_is_cheaper():
    assert go(pe=16.0)["vs_own"] == "near" and go(pe=13.0)["vs_own"] == "near"
    assert go(pe=12.0)["vs_own"] == "below"


def test_fewer_than_eight_quarter_end_points_is_no_own_history():
    got = go(pe=24.0, n=11, peers=[10, 11, 12, 13, 14])  # 11 quarters give 8 points: enough; 10 give 7: not
    assert got["own"]["points"] == 8
    got = go(pe=24.0, n=10, peers=[10, 11, 12, 13, 14])
    assert got["own"] is None and got["vs_own"] is None and got["sector"]["median"] == 12.0


def test_a_quarter_with_a_loss_in_its_year_or_a_missing_eps_is_no_point():
    quarters, closes = history(20)  # 17 points
    quarters[10]["eps"] = -30.0  # the years ending at quarters 10 to 13 add to a loss
    quarters[12]["eps"] = None  # the years ending at quarters 12 to 15 have a gap
    got = go(pe=24.0, quarters_closes=(quarters, closes))
    assert got["own"]["points"] == 17 - 6  # quarters 10 to 15 are gone


def test_a_year_that_mixes_consolidated_and_standalone_is_no_point():
    quarters, closes = history(20)
    for q in quarters[:10]:
        q["basis"] = "standalone"
    got = go(pe=24.0, quarters_closes=(quarters, closes))
    assert got["own"]["points"] == 17 - 3  # the years ending at quarters 10 to 12 mix the two


def test_a_split_or_bonus_in_the_year_before_a_quarter_end_drops_that_point():
    quarters, closes = history(20)
    ex = quarters[10]["period_end"] - timedelta(days=10)  # inside the year ending at quarters 10 to 13
    got = go(pe=24.0, quarters_closes=(quarters, closes), splits=[ex])
    assert got["own"]["points"] == 17 - 4
    assert go(pe=24.0, n=20, splits=[date(2001, 1, 1)])["own"]["points"] == 17


def test_a_split_after_the_quarter_end_but_before_it_was_filed_drops_that_point():
    quarters, closes = history(20)
    end = quarters[10]["period_end"]
    kept = lambda ex: [d for d, _ in valuation.own_history(quarters, closes, [ex])]  # noqa: E731
    assert end not in kept(end + timedelta(days=20)), "EPS filed after the split is on the new share count, the close on the quarter end is not"
    assert end in kept(end + timedelta(days=60)), "a split after the filing leaves that point alone"


def test_only_the_last_twenty_quarter_ends_count():
    got = go(pe=24.0, n=30)
    assert got["own"]["points"] == 20 and got["own"]["years"] == 4.7


def test_a_quarter_end_with_no_close_within_a_week_is_no_point():
    quarters, closes = history(12)
    closes = [c for c in closes if c[0] != quarters[9]["period_end"]]
    assert go(pe=24.0, quarters_closes=(quarters, closes))["own"]["points"] == 8


def test_the_sector_figure_is_the_middle_of_five_or_more_peers_and_names_the_sector():
    got = go(pe=30.0, n=4, peers=[10.0, 20.0, 12.0, 18.0, 14.0, 100.0])  # no own history: 4 quarters give no point
    assert got["sector"] == {"name": "Industrials", "median": 16.0, "peers": 6} and got["vs_sector"] == "above" and got["own"] is None
    assert go(pe=30.0, n=4, peers=[10.0, 20.0, 12.0, 18.0]) is None, "four peers are too few, and there is no own history either"


def test_no_pe_from_the_source_or_a_loss_making_pe_is_no_card():
    assert go(pe=None, peers=[1, 2, 3, 4, 5]) is None
    assert go(pe=-3.0, peers=[1, 2, 3, 4, 5]) is None
    assert go(pe=0.0, peers=[1, 2, 3, 4, 5]) is None


def test_a_stock_with_no_sector_has_no_sector_comparison():
    got = go(pe=24.0, peers=[10, 11, 12, 13, 14], sector=None)
    assert got["sector"] is None and got["vs_own"] == "above"


def test_stale_and_the_day_come_from_the_caller():
    quarters, closes = history(12)
    got = valuation.build("ALPHA", {"pe": f(24.0), "sector": f(text="X")}, quarters, closes, [], [], as_of="2026-11-30", stale=True)
    assert got["as_of"] == "2026-11-30" and got["stale"] is True and got["symbol"] == "ALPHA"


# ---- the section over model tables ----

class Tables:
    """Model tables by name, read like the platform's ModelReader."""

    def __init__(self, **tables):
        self.t = {k: pa.Table.from_pylist(v) for k, v in tables.items()}

    def table(self, name, columns=None, since=None, as_of=None):
        return self.t[name].select(columns) if columns else self.t[name]

    def rows(self, name, columns=None, since=None, as_of=None):
        return self.table(name, columns).to_pylist()


def price(isin, symbol, day, close):
    return {"date": day, "isin": isin, "symbol": symbol, "series": "EQ", "exchange": "NSE", "open": close, "high": close, "low": close, "close": close,
            "prev_close": close, "volume": 1000, "turnover": 1.0, "delivery_pct": None}


def model():
    quarters, closes = history(12)
    last = date(2026, 12, 4)
    fund = []
    for i, (sym, pe) in enumerate([("ALPHA", 24.0), ("P1", 10.0), ("P2", 11.0), ("P3", 12.0), ("P4", 13.0), ("P5", 14.0), ("ODD", 50.0)]):
        sector = "Other" if sym == "ODD" else "Industrials"
        fund += [{"isin": f"I{i}", "symbol": sym, "field": "pe", "number": pe, "text": None, "as_of": date.fromisoformat(AS_OF), "stale": 0},
                 {"isin": f"I{i}", "symbol": sym, "field": "sector", "number": None, "text": sector, "as_of": date.fromisoformat(AS_OF), "stale": 0}]
    prices = [price("I0", "ALPHA", c[0], c[1]) for c in closes] + [price("I0", "ALPHA", last, 300.0)]
    kept = [{"isin": "I0", "symbol": "ALPHA", "field": "eps", "number": 1.0, "text": None, "as_of": date.fromisoformat(AS_OF), "stale": 0, "known_from": date.fromisoformat(AS_OF)}]
    return Tables(fundamentals=kept, price_figures=fund, master=[{"isin": f"I{i}", "kind": "stock"} for i in range(7)], prices_raw=prices,
                  results=[{"isin": "I0", "period_end": q["period_end"], "basis": q["basis"], "eps": q["eps"], "filed_on": q["period_end"] + timedelta(days=40)} for q in quarters],
                  corporate_actions=[{"isin": "I0", "symbol": "ALPHA", "ex_date": date(2001, 1, 1), "kind": "split", "amount": None, "share_factor": 2.0}])


def test_the_fundamentals_section_gives_a_valuation_to_a_stock_with_a_pe_and_leaves_the_rest_out():
    numbers, facts, val = fundamentals.SECTIONS
    assert val.section == "valuation" and val.stock
    out = val.build(model())
    assert out["ALPHA"]["own"]["median"] == 15.0 and out["ALPHA"]["vs_own"] == "above"
    assert out["ALPHA"]["sector"] == {"name": "Industrials", "median": 12.0, "peers": 5} and out["ALPHA"]["vs_sector"] == "above"
    assert out["ALPHA"]["as_of"] == AS_OF and out["ALPHA"]["stale"] is False
    assert out["P1"]["own"] is None and out["P1"]["sector"]["median"] == 13.0, "a peer with no filed quarters still has its sector comparison"
    assert set(out) == {"ALPHA", "P1", "P2", "P3", "P4", "P5"}, "ODD is alone in its sector and has no history: no card"


def test_a_section_body_stays_small_because_every_shard_holds_many_stocks():
    import json
    out = fundamentals.SECTIONS[2].build(model())
    assert len(json.dumps(out["ALPHA"])) < 400
