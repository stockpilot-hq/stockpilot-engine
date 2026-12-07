"""model_read, the choice of stocks (#447): which stocks the model reads today and in what order. Seam: `triggers.choose` on plain tables
(the shapes the calls history, prices, stories, results and filings have), the cap and the day's earlier reads in. No model, no network."""
from stockpilot.jobs.model_read import triggers

DAY = "2026-12-03"
BEFORE = "2026-12-02"
FRESH = f"{DAY}T09:00:00+05:30"


def forecast(isin, verdict="Hold", day=DAY, **over):
    return {"date": day, "isin": isin, "symbol": isin[-1], "kind": "forecast", "verdict": verdict, "chance": 0.5, "up_at": None, "down_at": None,
            "sell_at_once_at": None, "could_rise_to": None, **over}


def ranked(isin, rank, day=DAY):
    return {"date": day, "isin": isin, "symbol": isin[-1], "kind": "rank", "rank": rank}


def pick(forecasts=(), ranks=(), prices=None, stories=(), results=(), filings=(), cap=30, done=()):
    return triggers.choose(forecasts=list(forecasts), ranks=list(ranks), prices=prices or {}, stories=list(stories), results=list(results),
                           filings=list(filings), day=DAY, cap=cap, done=set(done))


def shape(picks):
    return [(p.isin, p.tier, p.triggers) for p in picks]


def test_a_stock_whose_verdict_changed_since_the_last_forecast_is_picked_as_needing_action():
    got = pick([forecast("A", "Weak"), forecast("A", "Hold", BEFORE), forecast("B", "Hold"), forecast("B", "Hold", BEFORE)])
    assert shape(got) == [("A", "action", ("verdict changed",))]


def test_a_first_view_is_not_a_change():
    assert pick([forecast("A", "Buy"), forecast("A", "No view yet", BEFORE)]) == []


def test_a_level_the_last_forecast_named_is_crossed_when_the_close_goes_through_it():
    got = pick([forecast("A"), forecast("A", day=BEFORE, down_at=95.0, up_at=110.0), forecast("B"), forecast("B", day=BEFORE, up_at=110.0)],
               prices={"A": (94.0, 96.0), "B": (105.0, 104.0)})  # isin -> (close, previous close)
    assert shape(got) == [("A", "action", ("level crossed",))]


def test_a_stock_just_outside_the_ideas_list_and_climbing_is_about_to_enter_it():
    top, margin = triggers.IDEAS_TOP, triggers.IDEAS_MARGIN
    got = pick(ranks=[ranked("A", top + 3), ranked("A", top + 9, BEFORE),
                      ranked("B", top + 3), ranked("B", top + 1, BEFORE),
                      ranked("C", top + margin + 1), ranked("C", 900, BEFORE),
                      ranked("D", 3), ranked("D", 20, BEFORE)],
               forecasts=[forecast(i) for i in "ABCD"])
    assert shape(got) == [("A", "ideas", ("about to enter Ideas",))]


def test_a_large_story_new_results_or_a_filing_picks_a_stock_but_a_small_or_old_one_does_not():
    old = "2026-11-20T09:00:00+05:30"
    got = pick([forecast(i) for i in "ABCDE"],
               stories=[{"isin": "A", "size": "large", "published_at": FRESH}, {"isin": "B", "size": "small", "published_at": FRESH},
                        {"isin": "C", "size": "large", "published_at": old}],
               results=[{"isin": "D", "filed_on": DAY}], filings=[{"isin": "E", "published_at": FRESH}])
    assert shape(got) == [("A", "changed", ("large story",)), ("D", "changed", ("new results",)), ("E", "changed", ("filing",))]


def test_a_stock_with_no_forecast_today_is_never_picked():
    assert pick([forecast("A", "Weak", BEFORE)], stories=[{"isin": "A", "size": "large", "published_at": FRESH}]) == []


def test_order_is_action_then_ideas_then_changed_and_more_triggers_come_first_in_a_tier():
    got = pick([forecast("S", "Weak"), forecast("S", "Hold", BEFORE), forecast("I"), forecast("N"), forecast("T"), forecast("U")],
               ranks=[ranked("I", triggers.IDEAS_TOP + 2), ranked("I", triggers.IDEAS_TOP + 5, BEFORE)],
               stories=[{"isin": "N", "size": "large", "published_at": FRESH}, {"isin": "T", "size": "large", "published_at": FRESH}],
               filings=[{"isin": "T", "published_at": FRESH}, {"isin": "U", "published_at": FRESH}])
    assert [(p.isin, p.tier) for p in got] == [("S", "action"), ("I", "ideas"), ("T", "changed"), ("N", "changed"), ("U", "changed")]
    assert got[2].triggers == ("large story", "filing")


def test_the_cap_cuts_the_list_from_the_bottom_and_the_days_earlier_reads_count_against_it():
    forecasts = [forecast(f"S{i}", "Weak") for i in range(10)] + [forecast(f"S{i}", "Hold", BEFORE) for i in range(10)]
    assert [p.isin for p in pick(forecasts, cap=3)] == ["S0", "S1", "S2"]
    assert [p.isin for p in pick(forecasts, cap=3, done={"S0"})] == ["S1", "S2"]
    assert pick(forecasts, cap=3, done={"S0", "S1", "S2", "S3"}) == []
