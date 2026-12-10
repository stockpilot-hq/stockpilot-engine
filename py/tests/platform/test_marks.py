"""Marks: what changed between the previous published run and this one, per stock (spec #426, ticket #430). A verdict change, a chance
move of 8 points or more, a new result, a new announcement and a new news item each make a mark; the screen `marks` keeps the last
runs' marks so a person who was away still sees them."""
import json

from stockpilot.platform.marks import HISTORY_RUNS, MARKS_STATE, MOVE_POINTS, marks_screen, next_state
from stockpilot.platform.screens import publish_screens
from stockpilot.platform.releases import DirReleases


def stock(isin, verdict="Hold", chance=0.5, symbol=None):
    symbol = symbol or isin[6:9]
    return {"symbol": symbol, "isin": isin, "name": f"{symbol} Mills", "verdict": verdict, "chance": chance}


def event(id, isin, kind="orders", headline="Filed"):
    return {"id": id, "isin": isin, "kind": kind, "headline": headline}


def story(id, symbols, title="In the news"):
    return {"id": id, "title": title, "stocks": [{"symbol": s} for s in symbols]}


def screens(stocks=(), events=(), stories=(), day="2026-12-04"):
    return {
        "today": {"key": "today", "as_of": day, "built_at": f"{day}T20:00:00+05:30",
                  "body": {"version": 1, "sections": {"stocks": {"as_of": day, "stocks": list(stocks)}, "events": {"as_of": day, "events": list(events)}}}},
        "market": {"key": "market", "as_of": day, "built_at": "x", "body": {"version": 1, "sections": {"news": {"as_of": day, "stories": list(stories)}}}},
    }


def items(state):
    return [i for h in state["history"] for i in h["items"]]


def kinds(state, run_id):
    return sorted((i["isin"], i["kind"]) for h in state["history"] if h["run"] == run_id for i in h["items"])


def test_the_first_run_has_nothing_to_compare_so_it_marks_nothing():
    state = next_state(None, screens([stock("INE000AAA000")], [event("e1", "INE000AAA000")]), "r1")
    assert items(state) == []


def test_a_verdict_change_makes_a_mark_with_the_old_and_new_word():
    s1 = next_state(None, screens([stock("INE000AAA000", "Hold")]), "r1")
    s2 = next_state(s1, screens([stock("INE000AAA000", "Buy")], day="2026-12-05"), "r2")
    assert [(i["kind"], i["from"], i["to"], i["run"]) for i in items(s2)] == [("verdict", "Hold", "Buy", "r2")]


def test_a_stock_getting_or_losing_its_first_view_is_not_a_change_of_call():
    none, isin = "No view yet", "INE000AAA000"
    s1 = next_state(None, screens([stock(isin, none, None)]), "r1")
    s2 = next_state(s1, screens([stock(isin, "Hold")], day="2026-12-05"), "r2")
    s3 = next_state(s2, screens([stock(isin, none, None)], day="2026-12-06"), "r3")
    assert items(s3) == []


def test_a_chance_move_of_eight_points_makes_a_mark_and_seven_does_not():
    assert MOVE_POINTS == 8
    s1 = next_state(None, screens([stock("INE000AAA000", chance=0.50), stock("INE000BBB000", chance=0.50)]), "r1")
    s2 = next_state(s1, screens([stock("INE000AAA000", chance=0.58), stock("INE000BBB000", chance=0.57)]), "r2")
    assert [(i["isin"], i["kind"], i["from"], i["to"]) for i in items(s2)] == [("INE000AAA000", "chance", "50", "58")]


def test_a_new_result_announcement_and_news_item_each_make_a_mark_once():
    a = "INE000AAA000"
    base = screens([stock(a)], [event("e1", a, "orders")], [story("n1", ["AAA"])])
    s1 = next_state(None, base, "r1")
    more = screens([stock(a)], [event("e1", a, "orders"), event("e2", a, "results", "Q2 results"), event("e3", a, "dividend", "Dividend")],
                   [story("n1", ["AAA"]), story("n2", ["AAA"], "Big order")])
    s2 = next_state(s1, more, "r2")
    assert kinds(s2, "r2") == [(a, "announcement"), (a, "news"), (a, "result")]
    assert {i["kind"]: i["to"] for i in items(s2)} == {"result": "Q2 results", "announcement": "Dividend", "news": "Big order"}
    s3 = next_state(s2, more, "r3")  # nothing new since
    assert kinds(s3, "r3") == []


def test_a_mark_carries_who_it_is_so_a_page_needs_no_join():
    s1 = next_state(None, screens([stock("INE000AAA000", "Hold", symbol="AAA")]), "r1")
    s2 = next_state(s1, screens([stock("INE000AAA000", "Sell", symbol="AAA")]), "r2")
    assert items(s2)[0]["symbol"] == "AAA" and items(s2)[0]["name"] == "AAA Mills"


def test_the_screen_keeps_the_last_runs_marks_and_forgets_older_ones():
    state = next_state(None, screens([stock("INE000AAA000", chance=0.1)]), "r000")
    for n in range(1, HISTORY_RUNS + 3):
        state = next_state(state, screens([stock("INE000AAA000", chance=0.1 + 0.2 * (n % 2))]), f"r{n:03d}")
    runs = sorted({i["run"] for i in items(state)})
    assert len(runs) == HISTORY_RUNS and runs[-1] == f"r{HISTORY_RUNS + 2:03d}"


def test_the_marks_screen_is_the_envelope_the_client_checks():
    s1 = next_state(None, screens([stock("INE000AAA000", "Hold")]), "r1")
    s2 = next_state(s1, screens([stock("INE000AAA000", "Buy")], day="2026-12-05"), "r2")
    scr = marks_screen(s2, screens(day="2026-12-05"))
    assert (scr["key"], scr["as_of"], scr["body"]["version"]) == ("marks", "2026-12-05", 1)
    assert len(scr["hash"]) == 64
    assert scr["body"]["sections"]["changes"]["items"][0]["kind"] == "verdict"


def test_publishing_writes_the_marks_screen_with_the_run_and_keeps_state_for_the_next_run(tmp_path):
    rel = DirReleases(tmp_path)

    class Sink:
        def __init__(self):
            self.puts = []

        def put(self, key, body):
            self.puts.append((key, body))

    def put_screens(scr):
        for name, sc in scr.items():
            sections = {k: {"as_of": sc["as_of"], "body": v} for k, v in sc["body"]["sections"].items()}
            rel.put("model", f"payload_{name}.json", json.dumps({"sections": sections, "built_at": "t"}).encode())

    put_screens(screens([stock("INE000AAA000", "Hold")]))
    sink = Sink()
    assert publish_screens(rel, sink, "r1") is True
    assert "screen:r1:marks" in [k for k, _ in sink.puts]
    put_screens(screens([stock("INE000AAA000", "Buy")], day="2026-12-05"))
    sink = Sink()
    assert publish_screens(rel, sink, "r2") is True
    body = json.loads(dict(sink.puts)["screen:r2:marks"])
    assert [(i["kind"], i["run"]) for i in body["body"]["sections"]["changes"]["items"]] == [("verdict", "r2")]
    assert json.loads(rel.get("model", MARKS_STATE))["history"][-1]["run"] == "r2"
