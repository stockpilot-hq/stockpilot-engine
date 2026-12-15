"""The Yahoo adapter (#656): delayed quotes, twenty symbols a call, on the outbound call's cookie-then-crumb sign-in session. A 401 mid-sweep
renews the session once and the sweep goes on; a 429 stops it and keeps what arrived. The recordings hold no Yahoo answer (the weekly live
check adds them), so every answer here is hand-built in the shape of `v7/finance/quote` the quotes Job parsed before the move. No network."""
import json
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import pytest

from stockpilot.io.clock import IST
from stockpilot.platform.client import Client, Request, Response
from stockpilot.platform.job import Window
from stockpilot.sources import yahoo
from stockpilot.sources.outcome import Changed, Refused
from stockpilot.sources.yahoo import Yahoo

T = int(datetime(2026, 12, 7, 11, 30, tzinfo=IST).timestamp())
WINDOW = Window("2026-12-07", "2026-12-07")


def answer(symbols, **over):
    result = [{"symbol": f"{s}.NS", "regularMarketPrice": 100.0 + i, "regularMarketPreviousClose": 99.0 + i, "regularMarketTime": T, **over} for i, s in enumerate(symbols)]
    return Response(200, json.dumps({"quoteResponse": {"result": result, "error": None}}).encode())


class Wire:
    """Yahoo as a transport: the cookie pages, the crumb (a new one each sign-in) and the quote calls, answered by `script`
    (a list of statuses or Responses, one per quote call; the rest answer 200)."""

    def __init__(self, script=()):
        self.script, self.signins, self.quote_calls, self.crumbs_used = list(script), 0, [], []

    def __call__(self, req: Request) -> Response:
        if "fc.yahoo.com" in req.url:
            return Response(404, b"", {"set-cookie": "A3=cookie; Path=/"})
        if req.url.endswith("/v1/test/getcrumb"):
            self.signins += 1
            return Response(200, f"crumb{self.signins}".encode())
        q = parse_qs(urlparse(req.url).query)
        asked = [unquote(s).removesuffix(".NS") for s in q["symbols"][0].split(",")]
        self.quote_calls.append(asked)
        self.crumbs_used.append(q["crumb"][0])
        nxt = self.script.pop(0) if self.script else 200
        return nxt if isinstance(nxt, Response) else (answer(asked) if nxt == 200 else Response(nxt, b""))


def adapter(wire):
    return Yahoo(Client(wire, yahoo.POLICY, "r0", sleep=lambda s: None, source="yahoo", signin=yahoo.signin))


def names(n):
    return [f"S{i:02d}" for i in range(n)]


def test_quotes_are_asked_twenty_symbols_a_call_and_come_back_as_typed_rows():
    wire = Wire()
    got = adapter(wire).quotes(names(45))
    assert [len(c) for c in wire.quote_calls] == [20, 20, 5]
    assert got.stopped is None and len(got.rows) == 45
    assert got.rows[3] == {"symbol": "S03", "close": 103.0, "prev_close": 102.0, "at": datetime.fromtimestamp(T, IST)}


def test_a_symbol_with_an_ampersand_goes_in_the_address_url_escaped():
    seen = []
    adapter(lambda req: seen.append(req.url) or Response(200, b"{}") if "getcrumb" not in req.url and "fc.yahoo" not in req.url else Wire()(req)).quotes(["M&M"])
    assert "symbols=M%26M.NS" in seen[0]


def test_the_session_is_signed_in_once_and_rides_every_call():
    wire = Wire()
    adapter(wire).quotes(names(45))
    assert wire.signins == 1 and set(wire.crumbs_used) == {"crumb1"}


def test_a_401_mid_sweep_signs_in_again_once_and_the_sweep_goes_on():
    wire = Wire([200, 401, 200])
    got = adapter(wire).quotes(names(60))
    assert wire.signins == 2
    assert wire.crumbs_used == ["crumb1", "crumb1", "crumb2", "crumb2"]  # the second call retried with the new crumb, and so did the third
    assert len(got.rows) == 60 and got.stopped is None


def test_a_429_stops_the_sweep_and_keeps_what_arrived():
    wire = Wire([200, 429, 200])
    got = adapter(wire).quotes(names(60))
    assert len(wire.quote_calls) == 2  # no third call
    assert [r["symbol"] for r in got.rows] == names(20)
    assert "429" in got.stopped and got.asked == 3 and got.answered == 1


def test_a_429_on_the_first_call_is_a_refusal_naming_it():
    got = adapter(Wire([429])).quotes(names(30))
    assert isinstance(got, Refused) and "HTTP 429" in got.reason


def test_a_source_that_is_down_is_a_refusal():
    assert isinstance(adapter(Wire([500] * 9)).quotes(names(10)), Refused)


def test_no_cookie_is_a_refusal_naming_what_each_page_answered():
    got = adapter(lambda req: Response(200, b"<html></html>")).quotes(names(10))
    assert isinstance(got, Refused) and "no cookie (HTTP 200, HTTP 200)" in got.reason


@pytest.mark.parametrize("body", [b"not json", b'{"finance": {"error": "x"}}', b'{"quoteResponse": {"result": "none"}}'])
def test_an_answer_in_a_shape_the_adapter_does_not_know_is_changed(body):
    assert isinstance(adapter(Wire([Response(200, body)])).quotes(names(3)), Changed)


def test_a_quote_with_no_price_a_zero_price_or_no_time_is_dropped_and_an_unknown_name_is_simply_absent():
    res = json.loads(answer(["A", "B", "C", "D"]).body)
    res["quoteResponse"]["result"][0]["regularMarketPrice"] = 0
    res["quoteResponse"]["result"][1]["regularMarketPrice"] = None
    res["quoteResponse"]["result"][2]["regularMarketTime"] = "yesterday"
    res["quoteResponse"]["result"][3]["regularMarketPreviousClose"] = None
    got = adapter(Wire([Response(200, json.dumps(res).encode())])).quotes(["A", "B", "C", "D", "UNKNOWN"])
    assert [(r["symbol"], r["prev_close"]) for r in got.rows] == [("D", None)]


def test_the_quote_items_are_the_batches_the_run_asks_for():
    items = list(yahoo.quote_items(names(45), WINDOW))
    assert [i.url.count(",") + 1 for i in items] == [20, 20, 5] and {i.day for i in items} == {"2026-12-07"}
    assert all(i.url.startswith(yahoo.HOST + "/v7/finance/quote?symbols=") for i in items)


def test_the_quotes_job_names_no_yahoo_host_and_reads_only_the_adapter():
    src = (Path(__file__).parents[2] / "stockpilot" / "jobs" / "quotes" / "__init__.py").read_text()
    assert "yahoo.com" not in src and "HOST" not in src and "json.loads" not in src
