"""quotes (#449): Yahoo's delayed quotes every 15 minutes in market hours, batched 20 symbols a call, into the prices overlay.
Seams: the Job through the source port (a fake Yahoo answering the cookie, crumb and `v7/quote` batches) and the overlay it publishes
through a fake screen-store sink. No network, no Cloudflare."""
import io
import json
from datetime import date, datetime
from urllib.parse import parse_qs, unquote, urlparse

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from stockpilot.io.clock import IST
from stockpilot.io.schemas import check
from stockpilot.jobs import quotes
from stockpilot.platform import Job, run, screens
from stockpilot.platform.client import Request, Response
from stockpilot.platform.publish import read_table
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-07"
AT = datetime(2026, 12, 7, 11, 30, tzinfo=IST)  # Yahoo's regularMarketTime of a quote read at 11:45: a quarter hour behind


def epoch(h, m, day=7):
    return int(datetime(2026, 12, day, h, m, tzinfo=IST).timestamp())


class SinkRecorder:
    """The screen store as the sink sees it."""

    def __init__(self):
        self.puts: list[tuple[str, dict]] = []

    def put(self, key, body):
        self.puts.append((key, json.loads(body)))


class Yahoo:
    """The test adapter of the source port: answers like Yahoo's `v7/quote`. `quotes` is {symbol: (price, prev_close, regularMarketTime)};
    a symbol not in it is left out of the answer, as Yahoo does for a name it does not know. `fail_after` makes every quote call after
    that many a 429; `down` makes every quote call a 500."""

    def __init__(self, prices, fail_after=None, down=False):
        self.prices, self.fail_after, self.down = prices, fail_after, down
        self.batches: list[list[str]] = []

    def __call__(self, req: Request) -> Response:
        if "fc.yahoo.com" in req.url:
            return Response(404, b"", {"set-cookie": "A3=cookie; Domain=.yahoo.com"})
        if "finance.yahoo.com/quote/" in req.url:
            return Response(200, b"<html></html>", {"set-cookie": "A3=cookie; Domain=.yahoo.com"})
        if req.url.endswith("/v1/test/getcrumb"):
            return Response(200, b"crumb1")
        url = urlparse(req.url)
        assert url.path.endswith("/v7/finance/quote"), req.url
        q = parse_qs(url.query)
        assert q["crumb"] == ["crumb1"] and req.headers.get("cookie") == "A3=cookie"
        asked = [unquote(s).removesuffix(".NS") for s in q["symbols"][0].split(",")]
        self.batches.append(asked)
        if self.fail_after is not None and len(self.batches) > self.fail_after:
            return Response(429, b"Too Many Requests")
        if self.down:
            return Response(500, b"")
        result = [{"symbol": f"{s}.NS", "regularMarketPrice": p, "regularMarketPreviousClose": prev, "regularMarketTime": t}
                  for s in asked if s in self.prices for p, prev, t in [self.prices[s]]]
        return Response(200, json.dumps({"quoteResponse": {"result": result, "error": None}}).encode())


def put_master(store, symbols):
    rows = [{"isin": f"X{i}", "kind": "stock", "nse_symbol": s, "delisted_on": None} for i, s in enumerate(symbols)]
    rows.append({"isin": "G1", "kind": "stock", "nse_symbol": "GONE", "delisted_on": "2020-01-01"})
    t = pa.table({"isin": [r["isin"] for r in rows], "kind": ["stock"] * len(rows), "nse_symbol": [r["nse_symbol"] for r in rows],
                  "delisted_on": pa.array([r["delisted_on"] for r in rows], pa.string())})
    buf = io.BytesIO()
    pq.write_table(t, buf)
    store.put("model", "master.parquet", buf.getvalue())


@pytest.fixture
def store(tmp_path):
    return DirReleases(tmp_path / "rel")


def symbols(n):
    return [f"S{i:02d}" for i in range(n)]


def everyone(names, t=None, price=100.0):
    return {s: (price + i, price + i - 1, t or epoch(11, 30)) for i, s in enumerate(names)}


def go(store, yahoo, sink=None):
    return run([Job.from_module("quotes", quotes)], releases=store, transport=yahoo, env={}, start=DAY, end=DAY, sleep=lambda s: None,
               workers=1, payload_sink=sink, refresh=True)[0]


def test_every_listed_stock_is_quoted_twenty_to_a_call_and_a_delisted_one_is_not(store):
    names = symbols(45)
    put_master(store, names)
    yahoo = Yahoo(everyone(names))
    rep = go(store, yahoo)
    assert rep.ok, rep.error
    assert [len(b) for b in yahoo.batches] == [20, 20, 5]
    assert sorted(s for b in yahoo.batches for s in b) == names
    rows = {r["symbol"]: r for r in read_table(store, "quotes")}
    assert len(rows) == 45
    assert rows["S03"] == {"symbol": "S03", "isin": "X3", "close": 103.0, "prev_close": 102.0, "day": date(2026, 12, 7), "at": "2026-12-07T11:30:00+05:30",
                           "market_cap": None, "pe": None, "eps": None, "pb": None}


def test_a_symbol_with_an_ampersand_is_asked_for_by_its_url_escaped_name(store):
    put_master(store, ["M&M"])
    yahoo = Yahoo({"M&M": (1500.0, 1490.0, epoch(11, 30))})
    assert go(store, yahoo).ok
    assert yahoo.batches == [["M&M"]]


def test_the_prices_overlay_is_the_newest_quotes_with_their_time_and_nothing_else_is_published(store, monkeypatch):
    names = symbols(5)
    put_master(store, names)
    monkeypatch.setattr(screens, "current_screens", lambda *_: pytest.fail("a quotes run builds no screens: that would read every stock shard"))
    sink = SinkRecorder()
    assert go(store, Yahoo(everyone(names)), sink).ok
    assert [k for k, _ in sink.puts] == ["pointer:overlay:prices"]
    body = sink.puts[0][1]
    check("overlay.prices", body)
    assert body["as_of"] == DAY and body["at"] == "2026-12-07T11:30:00+05:30"
    assert body["prices"]["S02"] == {"close": 102.0, "prev_close": 101.0}
    assert set(body["prices"]) == set(names)


def test_quotes_that_did_not_change_write_nothing(store):
    names = symbols(5)
    put_master(store, names)
    sink = SinkRecorder()
    go(store, Yahoo(everyone(names)), sink)
    sink.puts.clear()
    again = go(store, Yahoo(everyone(names)), sink)
    assert again.ok and again.rows_written == 0
    assert sink.puts == []
    go(store, Yahoo(everyone(names, t=epoch(11, 45))), sink)  # a newer quote time: the label changes, so it is written
    assert [k for k, _ in sink.puts] == ["pointer:overlay:prices"] and sink.puts[0][1]["at"] == "2026-12-07T11:45:00+05:30"


def test_a_stock_whose_quote_is_from_an_earlier_day_keeps_the_screens_close(store):
    names = symbols(4)
    put_master(store, names)
    prices = everyone(names)
    prices["S01"] = (50.0, 49.0, epoch(15, 30, day=4))  # halted: its last trade is days old
    sink = SinkRecorder()
    assert go(store, Yahoo(prices), sink).ok
    assert set(sink.puts[0][1]["prices"]) == {"S00", "S02", "S03"}


def test_a_quote_with_no_price_or_a_zero_price_is_dropped(store):
    names = symbols(5)
    put_master(store, names)
    prices = everyone(names)
    prices["S00"] = (0.0, 99.0, epoch(11, 30))
    prices["S01"] = (None, 99.0, epoch(11, 30))
    sink = SinkRecorder()
    assert go(store, Yahoo(prices), sink).ok
    assert set(sink.puts[0][1]["prices"]) == {"S02", "S03", "S04"}


def test_a_stock_yahoo_does_not_know_never_fails_the_run(store):
    names = symbols(10)
    put_master(store, names)
    prices = everyone(names)
    del prices["S07"]
    sink = SinkRecorder()
    rep = go(store, Yahoo(prices), sink)
    assert rep.ok and "S07" not in sink.puts[0][1]["prices"] and len(sink.puts[0][1]["prices"]) == 9


def test_a_source_that_throttles_midway_keeps_the_quotes_it_got_and_says_how_many_were_skipped(store):
    names = symbols(60)
    put_master(store, names)
    sink = SinkRecorder()
    assert go(store, Yahoo(everyone(names)), sink).ok
    sink.puts.clear()
    yahoo = Yahoo(everyone(names, t=epoch(12, 0)), fail_after=1)  # one batch of three answers, then a 429
    rep = go(store, yahoo, sink)
    assert rep.ok, rep.error
    assert len(yahoo.batches) == 2  # it stopped at the first 429: no third call
    assert rep.notes["skipped"] == "40 of 60 quotes skipped (throttled)"
    fresh = {r["symbol"] for r in read_table(store, "quotes") if r["at"] == "2026-12-07T12:00:00+05:30"}
    assert fresh == set(names[:20])  # the list shrank to the first batch; the rest keep their earlier quote
    assert set(sink.puts[0][1]["prices"]) == set(names)


def test_a_run_throttled_on_its_first_call_fails_and_keeps_the_last_good_quotes(store):
    names = symbols(30)
    put_master(store, names)
    sink = SinkRecorder()
    assert go(store, Yahoo(everyone(names)), sink).ok
    sink.puts.clear()
    rep = go(store, Yahoo(everyone(names, t=epoch(12, 0)), fail_after=0), sink)
    assert not rep.ok and "no quote" in rep.error
    assert sink.puts == []
    assert {r["at"] for r in read_table(store, "quotes")} == {"2026-12-07T11:30:00+05:30"}


def test_a_fully_answered_run_reports_nothing_skipped(store):
    names = symbols(25)
    put_master(store, names)
    rep = go(store, Yahoo(everyone(names)))
    assert rep.ok and rep.notes["skipped"] == "0 of 25 quotes skipped"


def test_a_source_that_is_down_fails_the_run_and_writes_nothing(store):
    names = symbols(10)
    put_master(store, names)
    sink = SinkRecorder()
    rep = go(store, Yahoo(everyone(names), down=True), sink)
    assert not rep.ok
    assert sink.puts == [] and read_table(store, "quotes") == []


def test_the_run_keeps_no_raw_file_of_a_quote(store, tmp_path):
    put_master(store, symbols(3))
    go(store, Yahoo(everyone(symbols(3))))
    assert sorted(p.name for p in (tmp_path / "rel").iterdir()) == ["model"]  # a quote is worthless a quarter hour later: no raw release


def test_a_run_that_got_no_quote_says_why_yahoo_refused(store):
    names = symbols(45)
    put_master(store, names)

    class NoCookie(Yahoo):
        def __call__(self, req):
            return Response(200, b"<html></html>") if "yahoo.com/quote/" in req.url or "fc.yahoo.com" in req.url else super().__call__(req)

    rep = go(store, NoCookie(everyone(names)))
    assert not rep.ok and "no quote came back" in rep.error
    assert rep.error.endswith("the source refused: 3x sign-in failed: no cookie (HTTP 200, HTTP 200)")  # one count a call asked: 3 batches


def test_a_throttled_run_with_no_quote_names_the_429(store):
    names = symbols(45)
    put_master(store, names)
    rep = go(store, Yahoo(everyone(names), fail_after=0))
    assert not rep.ok and "HTTP 429" in rep.error and "stopped" in rep.error


def test_a_quote_carries_the_company_figures_yahoo_holds_and_a_loss_keeps_its_negative_eps(store):
    put_master(store, ["S00", "S01"])
    full = {"symbol": "S00.NS", "regularMarketPrice": 100.0, "regularMarketPreviousClose": 99.0, "regularMarketTime": epoch(11, 30),
            "marketCap": 1.5e9, "trailingPE": 25.5, "epsTrailingTwelveMonths": 3.92, "priceToBook": 4.1}
    loss = {"symbol": "S01.NS", "regularMarketPrice": 50.0, "regularMarketPreviousClose": 51.0, "regularMarketTime": epoch(11, 30),
            "marketCap": 2.0e8, "epsTrailingTwelveMonths": -1.2}

    def transport(req):
        if "/v7/finance/quote" not in req.url:
            return Yahoo({})(req)
        return Response(200, json.dumps({"quoteResponse": {"result": [full, loss], "error": None}}).encode())

    rep = go(store, transport)
    assert rep.ok, rep.error
    rows = {r["symbol"]: r for r in read_table(store, "quotes")}
    assert (rows["S00"]["market_cap"], rows["S00"]["pe"], rows["S00"]["eps"], rows["S00"]["pb"]) == (1.5e9, 25.5, 3.92, 4.1)
    assert (rows["S01"]["pe"], rows["S01"]["eps"], rows["S01"]["pb"]) == (None, -1.2, None)
    assert "market_cap 2" in rep.notes["company_figures"]
