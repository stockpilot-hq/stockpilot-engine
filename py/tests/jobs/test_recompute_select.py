"""recompute's selector (#527, spec #510 phase C): trigger rules turn the day's state into the tracked stocks to recompute.
Seam: `triggers.select(snapshot)`. Pure data in, picks out; C2 (#528) adds rules to `RULES`, not a second selector."""
from dataclasses import replace
from datetime import datetime

from stockpilot.jobs.recompute import triggers
from stockpilot.jobs.recompute.triggers import Moves, Quote, Snapshot

DAY = "2026-12-08"


def snap(quotes, tracked, reference=None, forecast_day="2026-12-07", **more):
    """`quotes`: {isin: price}. The reference (the price at the stock's last forecast) defaults to 100 for each."""
    return Snapshot(day=DAY, tracked=frozenset(tracked),
                    quotes={i: Quote(f"S{i}", p) for i, p in quotes.items()},
                    reference={i: 100.0 for i in quotes} | (reference or {}),
                    forecast_day={i: forecast_day for i in quotes}, **more)


def test_a_tracked_stock_that_moved_over_two_percent_since_its_forecast_is_picked():
    picks = triggers.select(snap({"A": 102.5, "B": 97.0, "C": 101.0}, {"A", "B", "C"}))
    assert [(p.isin, p.symbol, p.price, p.triggers) for p in picks] == [
        ("B", "SB", 97.0, ("price moved -3.0%",)), ("A", "SA", 102.5, ("price moved 2.5%",))]


def test_an_untracked_stock_is_never_picked_however_far_it_moved():
    assert triggers.select(snap({"A": 150.0, "B": 150.0}, {"A"})) == [triggers.Pick("A", "SA", 150.0, ("price moved 50.0%",))]


def test_without_the_owners_lists_nothing_is_picked():
    assert triggers.select(snap({"A": 150.0}, set()) ) == []


def test_a_stock_is_not_picked_again_until_it_moves_from_the_price_of_its_last_recompute():
    assert triggers.select(snap({"A": 103.0}, {"A"}, reference={"A": 102.0})) == []
    assert [p.isin for p in triggers.select(snap({"A": 105.0}, {"A"}, reference={"A": 102.0}))] == ["A"]


def test_a_stock_whose_forecast_already_holds_todays_close_is_left_alone():
    assert triggers.select(snap({"A": 150.0}, {"A"}, forecast_day=DAY)) == []
    assert triggers.select(snap({"A": 150.0}, {"A"}, forecast_day=None)) == []  # no forecast: nothing to recompute


def test_picks_are_capped_largest_move_first():
    quotes = {f"I{n:02d}": 100.0 + n for n in range(3, 30)}
    got = triggers.select(snap(quotes, set(quotes)), cap=5)
    assert [p.isin for p in got] == ["I29", "I28", "I27", "I26", "I25"]


def test_every_rule_in_the_list_adds_its_trigger_to_the_stock():
    always = lambda s: {"A": "big story", "B": "big story", "Z": "big story"}  # noqa: E731  (Z has no quote: it cannot be priced, so it is left out)
    got = triggers.select(snap({"A": 103.0, "B": 100.0}, {"A", "B", "Z"}), rules=(*triggers.RULES, always))
    assert [(p.isin, p.triggers) for p in got] == [("A", ("price moved 3.0%", "big story")), ("B", ("big story",))]


# --- #528: a tagged story or filing, a sector move, a Nifty move ---

def at(hhmm):
    return datetime.fromisoformat(f"{DAY}T{hhmm}:00+05:30")


def test_a_story_or_filing_tagged_to_a_tracked_stock_after_the_last_recompute_picks_it():
    got = triggers.select(snap({"A": 100.0, "B": 100.0, "C": 100.0}, {"A", "B", "C"},
                               news_at={"A": at("11:00"), "B": at("11:00"), "Z": at("11:00")}, last_at={"B": at("11:30")}))
    assert [(p.isin, p.triggers) for p in got] == [("A", ("new story or filing",))]  # B's last recompute is later than its story; C has none; Z is untracked and unquoted


def test_a_story_from_before_the_morning_forecast_is_not_news_to_the_call():
    assert triggers.select(snap({"A": 100.0}, {"A"}, news_at={"A": at("08:00")})) == []


def test_a_sharp_sector_move_picks_the_tracked_stocks_in_that_sector_only():
    moves = Moves(sector_of={"A": "Banks", "B": "Banks", "C": "IT"}, sector={"Banks": -0.03, "IT": 0.004})
    got = triggers.select(snap({"A": 100.0, "B": 100.0, "C": 100.0, "D": 100.0}, {"A", "C", "D"}, moves=moves))
    assert [(p.isin, p.triggers) for p in got] == [("A", ("sector moved -3.0%",))]


def test_a_sector_is_measured_from_where_a_stock_was_last_recomputed():
    moves = Moves(sector_of={"A": "Banks"}, sector={"Banks": 0.03}, sector_seen={"A": 0.02})
    assert triggers.select(snap({"A": 100.0}, {"A"}, moves=moves)) == []
    assert [p.isin for p in triggers.select(snap({"A": 100.0}, {"A"}, moves=replace(moves, sector_seen={"A": 0.0})))] == ["A"]


def test_a_sharp_nifty_move_picks_every_tracked_stock_once_per_further_move():
    quotes = {"A": 100.0, "B": 100.0, "C": 100.0}
    got = triggers.select(snap(quotes, {"A", "B"}, moves=Moves(nifty=-0.02)))
    assert [(p.isin, p.triggers) for p in got] == [("A", ("Nifty moved -2.0%",)), ("B", ("Nifty moved -2.0%",))]
    again = triggers.select(snap(quotes, {"A", "B"}, moves=Moves(nifty=-0.02, nifty_seen={"A": -0.019, "B": 0.0})))
    assert [p.isin for p in again] == ["B"]
    assert triggers.select(snap(quotes, {"A", "B"}, moves=Moves(nifty=0.01))) == []


def test_a_calm_day_with_no_news_picks_nothing():
    assert triggers.select(snap({"A": 100.5}, {"A"}, moves=Moves(sector_of={"A": "IT"}, sector={"IT": 0.01}, nifty=0.002))) == []


def test_the_moves_are_medians_of_the_day_changes_and_need_enough_stocks(monkeypatch):
    changes = {f"B{n}": -0.03 for n in range(5)} | {f"I{n}": 0.001 for n in range(4)} | {f"M{n}": 0.001 for n in range(6)} | {"X": 0.5}
    sector_of = {f"B{n}": "Banks" for n in range(5)} | {f"I{n}": "IT" for n in range(4)}
    monkeypatch.setattr(triggers, "MIN_MARKET", 10)
    market, sectors = triggers.moves(changes, sector_of)
    assert market == 0.001
    assert sectors == {"Banks": -0.03}  # IT has four stocks: too few to call a sector
