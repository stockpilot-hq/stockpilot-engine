"""recompute's selector (#527, spec #510 phase C): trigger rules turn the day's state into the tracked stocks to recompute.
Seam: `triggers.select(snapshot)`. Pure data in, picks out; C2 (#528) adds rules to `RULES`, not a second selector."""
from stockpilot.jobs.recompute import triggers
from stockpilot.jobs.recompute.triggers import Quote, Snapshot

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
