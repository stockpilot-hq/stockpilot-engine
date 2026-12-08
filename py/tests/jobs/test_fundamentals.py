"""fundamentals on the Job platform: Yahoo's quoteSummary, one call per stock, through the source port.
The test adapter is a recorded-shape fixture folder (tests/fixtures/yahoo) answering the cookie, crumb and per-stock calls. No network."""
import io
import json
import re
from pathlib import Path
from urllib.parse import unquote

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import fundamentals
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response
from stockpilot.platform.publish import read_table
from stockpilot.platform.releases import DirReleases

FIXTURES = Path(__file__).parent.parent / "fixtures" / "yahoo"
MONDAY, NEXT_MONDAY = "2026-12-07", "2026-12-14"


class YahooFixture:
    """The test adapter of the source port: answers like Yahoo from recorded-shape files. `down` symbols get a 500; `slow_after` makes the
    nth quoteSummary call a 429."""

    def __init__(self, down=(), slow_after=None, no_crumb=False):
        self.down, self.slow_after, self.no_crumb = set(down), slow_after, no_crumb
        self.calls: list[str] = []

    def __call__(self, req: Request) -> Response:
        self.calls.append(req.url)
        if "fc.yahoo.com" in req.url:
            return Response(404, b"", {"set-cookie": "A3=cookie; Domain=.yahoo.com\nB=other; Path=/"})
        if "finance.yahoo.com/quote/" in req.url:
            return Response(200, b"<html></html>", {"set-cookie": "A3=cookie; Domain=.yahoo.com\nB=other; Path=/"})
        if req.url.endswith("/v1/test/getcrumb"):
            return Response(200 if not self.no_crumb else 401, b"crumb1" if not self.no_crumb else b"")
        m = re.search(r"quoteSummary/(.+?)\.NS\?", req.url)
        assert m, req.url
        assert "crumb=crumb1" in req.url and req.headers.get("cookie") == "A3=cookie; B=other"
        sym = unquote(m.group(1))
        if self.slow_after is not None and len([c for c in self.calls if "quoteSummary" in c]) > self.slow_after:
            return Response(429, b"Too Many Requests")
        if sym in self.down:
            return Response(500, b"")
        f = FIXTURES / f"{sym}.json"
        return Response(200, f.read_bytes()) if f.exists() else Response(404, b"")


@pytest.fixture
def store(tmp_path):
    s = DirReleases(tmp_path / "rel")
    put_master(s, ["ALPHA", "BETA", "DELTA"])
    return s


def put_master(store, symbols):
    rows = [{"isin": f"X{i}", "kind": "stock", "nse_symbol": s, "delisted_on": None} for i, s in enumerate(symbols)]
    rows.append({"isin": "F1", "kind": "fund", "nse_symbol": None, "delisted_on": None})
    rows.append({"isin": "G1", "kind": "stock", "nse_symbol": "GONE", "delisted_on": "2020-01-01"})
    t = pa.table({"isin": [r["isin"] for r in rows], "kind": [r["kind"] for r in rows], "nse_symbol": [r["nse_symbol"] for r in rows],
                  "delisted_on": pa.array([r["delisted_on"] for r in rows], pa.string())})
    buf = io.BytesIO()
    pq.write_table(t, buf)
    store.put("model", "master.parquet", buf.getvalue())


def go(store, yahoo, day=MONDAY):
    return run([Job.from_module("fundamentals", fundamentals)], releases=store, transport=yahoo, env={}, start=day, end=day, sleep=lambda s: None, workers=1)[0]


def table(store):
    return {(r["symbol"], r["field"]): r for r in read_table(store, "fundamentals")}  # one row per ISIN and field; the symbol is a label


def test_every_listed_stock_gets_its_fields_with_source_and_date(store):
    put_master(store, ["ALPHA", "BETA", "DELTA", "GAMMA"])
    rep = go(store, YahooFixture())
    assert rep.ok, rep.error
    t = table(store)
    a = {f: t[("ALPHA", f)] for f in ("market_cap", "pe", "pb", "eps", "beta", "dividend", "week52_low", "week52_high", "insider_pct",
                                      "profit_margin", "operating_margin", "debt_to_equity", "sector", "industry", "profile")}
    assert (a["market_cap"]["number"], a["pe"]["number"], a["pb"]["number"], a["eps"]["number"], a["beta"]["number"]) == (5e11, 21.5, 3.1, 14.2, 0.9)
    assert (a["dividend"]["number"], a["week52_low"]["number"], a["week52_high"]["number"]) == (2.5, 100.0, 180.0)
    assert (a["insider_pct"]["number"], a["profit_margin"]["number"], a["operating_margin"]["number"], a["debt_to_equity"]["number"]) == (52.0, 11.0, 15.0, 45.0)
    assert (a["sector"]["text"], a["industry"]["text"], a["profile"]["text"]) == ("Industrials", "Machinery", "Makes widgets.")
    assert all(r["source"] == "yahoo" and str(r["as_of"]) == MONDAY and r["stale"] == 0 for r in a.values())
    assert ("GONE", "pe") not in t and not any(s == "GAMMA" for s, _ in t)  # a delisted stock is not asked; a stock Yahoo does not know has no rows


def test_a_field_the_source_leaves_out_has_no_row(store):
    go(store, YahooFixture())
    t = table(store)
    assert ("BETA", "dividend") not in t and ("BETA", "insider_pct") not in t and ("BETA", "pe") in t


def test_the_source_is_asked_politely_once_per_stock_with_one_session(store):
    y = YahooFixture()
    go(store, y)
    assert sum(c.endswith("getcrumb") for c in y.calls) == 1
    assert sum("quoteSummary" in c for c in y.calls) == 3  # ALPHA, BETA, DELTA: no fund, no delisted stock
    assert fundamentals.SOURCES[0].policy.min_interval == 1.0 and fundamentals.SOURCES[0].policy.halt == (429,)


def test_a_stock_the_source_fails_on_keeps_its_last_value_marked_stale(store):
    go(store, YahooFixture(), MONDAY)
    rep = go(store, YahooFixture(down=["ALPHA"]), NEXT_MONDAY)
    assert rep.ok and rep.gaps
    t = table(store)
    assert t[("ALPHA", "pe")]["number"] == 21.5 and t[("ALPHA", "pe")]["stale"] == 1 and str(t[("ALPHA", "pe")]["as_of"]) == MONDAY
    assert t[("BETA", "pe")]["stale"] == 0 and str(t[("BETA", "pe")]["as_of"]) == NEXT_MONDAY


def test_a_field_that_vanished_from_a_good_answer_is_stale_not_deleted(store):
    go(store, YahooFixture(), MONDAY)
    both = YahooFixture()
    both_call = both.__call__

    def drop_dividend(req):
        res = both_call(req)
        if "ALPHA" in req.url and res.status == 200 and "quoteSummary" in req.url:
            d = json.loads(res.body)
            d["quoteSummary"]["result"][0]["summaryDetail"].pop("dividendRate")
            return Response(200, json.dumps(d).encode())
        return res

    go(store, drop_dividend, NEXT_MONDAY)
    t = table(store)
    assert t[("ALPHA", "dividend")]["stale"] == 1 and str(t[("ALPHA", "dividend")]["as_of"]) == MONDAY
    assert t[("ALPHA", "pe")]["stale"] == 0


def test_a_429_stops_the_sweep_and_keeps_what_arrived(store):
    put_master(store, ["ALPHA", "BETA", "DELTA", "EPSILON"])
    y = YahooFixture(slow_after=3)
    rep = go(store, y)
    assert rep.ok, rep.error  # one of four missing is under the limit
    assert sum("quoteSummary" in c for c in y.calls) == 4  # the 429 was the last call: nothing more was asked
    assert {s for s, _ in table(store)} == {"ALPHA", "BETA", "DELTA"} and any("429" in g.reason for g in rep.gaps)


def test_a_sweep_that_is_mostly_missing_fails_loudly_and_leaves_the_table_as_it_was(store):
    go(store, YahooFixture(), MONDAY)
    before = table(store)
    rep = go(store, YahooFixture(down=["ALPHA", "BETA", "DELTA"]), NEXT_MONDAY)
    assert not rep.ok and "fundamentals" in rep.error and "3 of 3" in rep.error
    assert table(store) == before


def test_a_failed_sign_in_is_a_failed_job_never_a_crash(store):
    rep = go(store, YahooFixture(no_crumb=True))
    assert not rep.ok


def test_a_dead_yahoo_does_not_fail_the_rest_of_a_run(store):
    from fakes_platform import FakeSource, feed_job, ok

    jobs = [feed_job(), Job.from_module("fundamentals", fundamentals)]

    def transport(req):
        return FakeSource({"https://feed.test/a": [ok(b"a,1")], "https://feed.test/b": [ok(b"b,2")]})(req) if "feed.test" in req.url else YahooFixture(down=["ALPHA", "BETA", "DELTA"])(req)

    feed, fund = run(jobs, releases=store, transport=transport, env={}, start=MONDAY, end=MONDAY, sleep=lambda s: None)
    assert feed.ok and not fund.ok


# ---- the stock pane's sections (#442) ----

def sections(store):
    from stockpilot.platform.publish import ModelReader
    numbers, facts, _ = fundamentals.SECTIONS
    return numbers.build(ModelReader(store)), facts.build(ModelReader(store))


def test_the_numbers_section_has_market_cap_in_crore_and_the_52_week_range_with_the_day_read(store):
    go(store, YahooFixture())
    numbers, _ = sections(store)
    assert numbers["ALPHA"] == {"as_of": MONDAY, "symbol": "ALPHA", "market_cap_cr": 50000.0, "week52": {"low": 100.0, "high": 180.0}, "stale": False}


def test_a_stale_field_makes_the_numbers_stale_and_dated_by_the_oldest_figure(store):
    go(store, YahooFixture(), MONDAY)
    go(store, YahooFixture(down=["ALPHA"]), NEXT_MONDAY)
    numbers, facts = sections(store)
    assert numbers["ALPHA"]["stale"] is True and numbers["ALPHA"]["as_of"] == MONDAY
    assert numbers["BETA"]["stale"] is False and numbers["BETA"]["as_of"] == NEXT_MONDAY
    assert facts["ALPHA"]["stale"] is True


def test_a_stock_with_neither_market_cap_nor_range_has_no_numbers_section():
    from stockpilot.jobs.fundamentals import numbers_of
    row = lambda n: {"number": 1.0, "as_of": MONDAY, "stale": 0}  # noqa: E731
    assert numbers_of({}, "X") is None
    assert numbers_of({"pe": row("pe")}, "X") is None
    assert numbers_of({"week52_low": row("l")}, "X") is None, "half a range is no range"
    only_cap = numbers_of({"market_cap": {**row("c"), "number": 2e10}}, "X")
    assert only_cap["market_cap_cr"] == 2000.0 and only_cap["week52"] is None


def test_the_facts_section_names_the_sector_and_industry_and_says_what_the_company_does_in_one_sentence(store):
    go(store, YahooFixture())
    _, facts = sections(store)
    assert facts["ALPHA"] == {"as_of": MONDAY, "symbol": "ALPHA", "sector": "Industrials", "industry": "Machinery", "about": "Makes widgets.", "insiders_pct": 52.0, "stale": False}


def test_the_about_line_is_the_first_sentence_cut_short():
    from stockpilot.jobs.fundamentals import first_sentence
    assert first_sentence("Makes widgets. Also sells gadgets.") == "Makes widgets."
    long = "word " * 100
    assert len(first_sentence(long)) <= 241 and first_sentence(long).endswith("…")
    assert first_sentence("Acme Industries Ltd. makes widgets. It also sells gadgets.") == "Acme Industries Ltd. makes widgets."
    assert first_sentence("Acme Inc. is a maker. More.") == "Acme Inc. is a maker."
