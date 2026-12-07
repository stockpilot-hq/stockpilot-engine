"""News ranking, the Job's half (#445): what the news_tag Job publishes on each story so the browser can rank it. Source weight (filing 3,
wire 2, blog 1), agreement (how many sources told it), fade (12-hour half-life; 7-day straight line for a large story) and the story's
sector. Closeness needs the owner's stocks, which a Job never sees, so the browser adds it (`contract/src/news/rank.ts`).
Seams: the pure ranking numbers (`rank`), the section `build_section` publishes, the answer `tag_rows` keeps for a sector-only story,
and the whole Job on the recorded events."""
import json
from datetime import datetime

import pytest
from stockpilot.io.clock import IST
from stockpilot.jobs import news_tag
from stockpilot.jobs.news_tag import rank
from test_news_tag import MASTER, Scripted, answer, ran, story, tags_of  # noqa: F401 - `ran` is a fixture

NOW = datetime(2026, 12, 4, 22, 0, tzinfo=IST)


def test_a_filing_outweighs_a_wire_and_a_wire_outweighs_a_blog():
    assert [rank.weight(k) for k in ("filing", "wire", "blog")] == [3, 2, 1]


@pytest.mark.parametrize("age, fast", [(0, 1.0), (12, 0.5), (36, 0.25), (168, 1 / 15)])
def test_most_news_halves_in_twelve_hours(age, fast):
    assert rank.fade(age) == pytest.approx(fast)


def test_a_story_from_the_future_does_not_fade_below_its_first_hour():
    assert rank.fade(-3) == 1.0 and rank.slow_fade(-3) == 1.0


@pytest.mark.parametrize("age, slow", [(0, 1.0), (72, 1 - 72 / 168), (168, 0.0), (400, 0.0)])
def test_a_large_story_fades_in_a_straight_line_over_seven_days(age, slow):
    assert rank.slow_fade(age) == pytest.approx(slow)


def test_a_three_day_old_large_story_keeps_more_than_half_where_a_small_one_keeps_a_seventh():
    assert rank.slow_fade(72) > 0.5 > rank.fade(72) and rank.fade(72) == pytest.approx(1 / 7)


def test_the_size_of_a_story_is_its_largest_tag():
    tags = [{"size": "small"}, {"size": "large"}, {"size": "medium"}]
    assert rank.size_of(tags) == "large" and rank.size_of(tags[:1]) == "small" and rank.size_of([]) is None


def _row(sid, **over):
    return {**story(sid, f"headline {sid}", at="2026-12-04T10:00:00+05:30"), "source_kind": "wire", "region": "india", **over}


def _tag(isin="ISIN-A", size="large"):
    return {"isin": isin, "direction": "good", "size": size, "why_en": "Orders rise.", "why_bn": "অর্ডার বাড়ছে।"}


BY_ISIN = {"ISIN-A": {"isin": "ISIN-A", "symbol": "ALFA", "name": "Alfa Motors Limited", "sector": "Autos"},
           "ISIN-B": {"isin": "ISIN-B", "symbol": "BETA", "name": "Beta Bank Limited", "sector": "Banks"}}


def build(rows, tags=None, sectors=None):
    return news_tag.build_section(rows, tags or {}, BY_ISIN, sectors or {}, NOW)


def test_each_story_carries_its_weight_agreement_fade_size_and_region():
    r = _row("s1", source_kind="filing", sources="NSE|Mint", region="world")
    [s] = build([r], {"s1": [_tag(size="large")]})["stories"]
    assert (s["weight"], s["source_count"], s["region"], s["size"]) == (3, 2, "world", "large")
    assert s["fade"] == pytest.approx(rank.fade(12), abs=1e-4) and s["slow_fade"] == pytest.approx(rank.slow_fade(12), abs=1e-4)  # published to 4 places


def test_a_story_naming_stocks_carries_each_stocks_sector_and_isin():
    [s] = build([_row("s1")], {"s1": [_tag("ISIN-A"), _tag("ISIN-B", size="small")]})["stories"]
    assert [(x["symbol"], x["isin"], x["sector"]) for x in s["stocks"]] == [("ALFA", "ISIN-A", "Autos"), ("BETA", "ISIN-B", "Banks")]


def test_a_story_tagged_to_no_stock_has_no_size_and_keeps_the_sector_the_model_gave():
    [s] = build([_row("s1")], {}, sectors={"s1": "Banks"})["stories"]
    assert s["stocks"] == [] and s["size"] is None and s["sector"] == "Banks"
    [s2] = build([_row("s2")])["stories"]
    assert s2["sector"] is None


def test_the_section_lists_the_stocks_of_each_sector_a_story_names_so_the_browser_can_find_the_owners_sector():
    master = BY_ISIN | {"ISIN-C": {"isin": "ISIN-C", "symbol": "GAMMA", "name": "Gamma Bank Limited", "sector": "Banks"},
                        "ISIN-D": {"isin": "ISIN-D", "symbol": "DELTA", "name": "Delta Steel Limited", "sector": "Steel"}}
    section = news_tag.build_section([_row("s1"), _row("s2")], {"s1": [_tag("ISIN-A")]}, master, {"s2": "Banks"}, NOW)
    assert section["sectors"] == {"Autos": ["ALFA"], "Banks": ["BETA", "GAMMA"]}  # Steel: no story names it
    assert section["ranked_at"] == "2026-12-04T22:00:00+05:30"


def test_the_section_keeps_the_three_day_window_and_lists_newest_first():
    rows = [_row("mid", published_at="2026-12-03T20:00:00+05:30"), _row("new", published_at="2026-12-04T20:00:00+05:30"),
            _row("old", published_at="2026-12-01T20:00:00+05:30")]
    assert [s["id"] for s in build(rows)["stories"]] == ["new", "mid"]


def test_the_model_may_name_a_sector_for_a_story_that_moves_no_stock():
    ask = Scripted(answer(("s1", [])).replace('"touches": []', '"touches": [], "sector": "Banks"'))
    [row] = news_tag.tag_rows({"master": [{**m, "industry": "Banks"} for m in MASTER], "events": [story("s1", "RBI cuts the repo rate")], "news_tags": []}, ask)
    assert row["sector"] == "Banks" and tags_of(row) == []


def test_a_sector_that_is_not_an_industry_on_the_master_list_is_dropped():
    ask = Scripted(answer(("s1", [])).replace('"touches": []', '"touches": [], "sector": "Spaceships"'))
    [row] = news_tag.tag_rows({"master": [{**m, "industry": "Banks"} for m in MASTER], "events": [story("s1", "x")], "news_tags": []}, ask)
    assert row["sector"] == ""


def test_the_recorded_run_publishes_the_ranking_numbers_on_every_story(ran):
    from helpers import screen

    store, _ = ran
    body = screen(store, "market")["body"]["sections"]["news"]
    assert body["stories"] and body["ranked_at"]
    for s in body["stories"]:
        assert s["kind"] in ("wire", "blog") and s["weight"] == {"wire": 2, "blog": 1}[s["kind"]] and s["region"] in ("india", "world")
        assert 0 < s["fade"] <= 1 and 0 <= s["slow_fade"] <= 1
        assert s["source_count"] >= 1
    assert {s["weight"] for s in body["stories"]} == {1, 2}


def test_market_holds_india_and_world_stories_and_today_holds_only_those_naming_a_stock(ran):
    from helpers import screen

    store, _ = ran
    market = screen(store, "market")["body"]["sections"]["news"]["stories"]
    today = screen(store, "today")["body"]["sections"]["news"]
    assert {s["region"] for s in market} == {"india", "world"}
    assert today["stories"] and all(s["stocks"] for s in today["stories"]) and len(today["stories"]) <= 100
    assert json.dumps(today["sectors"]) == "{}"


def test_a_stock_keeps_its_stories_for_180_days_up_to_forty_and_older_ones_live_in_the_archive():
    rows = [_row(f"s{n:02d}", published_at=f"2026-12-04T{n % 24:02d}:{n:02d}:00+05:30") for n in range(45)] + [
        _row("old", published_at="2026-06-10T10:00:00+05:30"), _row("ancient", published_at="2026-05-01T10:00:00+05:30")]
    tags = {r["id"]: [_tag("ISIN-A")] for r in rows}
    mine = news_tag.stock_sections(rows, tags, BY_ISIN, "2026-12-04", NOW)["ALFA"]["stories"]
    assert len(mine) == 40 and "old" not in {s["id"] for s in mine}
    few = news_tag.stock_sections([rows[0], *rows[45:]], tags, BY_ISIN, "2026-12-04", NOW)["ALFA"]["stories"]
    assert [s["id"] for s in few] == ["s00", "old"]  # 177 days before the newest story: kept; the 1 May one is past 180
