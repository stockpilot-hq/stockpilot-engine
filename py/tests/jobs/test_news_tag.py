"""news_tag on the Job platform: Haiku tags each new story of the last 14 days to the stocks it affects, with a one-line
impact in English and Bengali; the Job owns the `market.news` section and the per-stock `news` Parts. Seams: the platform's
`run` on the real recordings with the fake model (what is published), and `tag_rows` with a scripted model (what is kept
and what is refused). No network, no Claude."""
import io
import json
import shutil
from pathlib import Path

import pyarrow.parquet as pq
import pytest
from helpers import REAL_ENV, REAL_START, screen
from stockpilot.jobs import news_tag
from stockpilot.model import fake
from stockpilot.platform import Job, run
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-03"
MASTER = [
    {"isin": "ISIN-A", "nse_symbol": "ALFA", "name": "Alfa Motors Limited", "series": "EQ", "kind": "stock", "delisted_on": None},
    {"isin": "ISIN-B", "nse_symbol": "BETA", "name": "Beta Bank Limited", "series": "EQ", "kind": "stock", "delisted_on": None},
]


def story(sid, title, at="2026-12-04T10:00:00+05:30", isins=""):
    return {"id": sid, "title": title, "url": "https://x.example/" + sid, "source": "Mint", "sources": "Mint", "published_at": at,
            "thumbnail": "", "isins": isins, "filing_kind": ""}


def answer(*items):
    return json.dumps([{"id": i, "touches": t} for i, t in items], ensure_ascii=False)


def touch(symbol="ALFA", **over):
    return {"symbol": symbol, "direction": "good", "size": "small", "why_en": "Orders rise.", "why_bn": "অর্ডার বাড়ছে।", **over}


class Scripted:
    def __init__(self, *replies):
        self.replies, self.briefs = list(replies), []

    def __call__(self, brief):
        self.briefs.append(brief)
        return self.replies.pop(0)


def tag(stories, ask, known=(), **kw):
    return news_tag.tag_rows({"master": MASTER, "events": stories, "news_tags": list(known)}, ask, **kw)


def tags_of(row):
    return json.loads(row["tags"])


def test_a_story_is_tagged_to_the_stocks_the_model_names_with_their_impact_line():
    s = story("s1", "Alfa Motors wins a big order")
    [row] = tag([s], Scripted(answer(("s1", [touch("ALFA"), touch("BETA", direction="bad", size="large")]))))
    assert row["id"] == "s1"
    assert [(t["isin"], t["direction"], t["size"]) for t in tags_of(row)] == [("ISIN-A", "good", "small"), ("ISIN-B", "bad", "large")]
    assert tags_of(row)[0]["why_en"] == "Orders rise." and tags_of(row)[0]["why_bn"] == "অর্ডার বাড়ছে।"


def test_the_brief_hands_the_model_the_stocks_the_headline_names_as_a_hint():
    ask = Scripted(answer(("s1", [])))
    tag([story("s1", "Alfa Motors wins a big order", isins="ISIN-A")], ask)
    assert "id:s1|Alfa Motors wins a big order|Mint|stocks:ALFA" in ask.briefs[0]


@pytest.mark.parametrize("bad", [
    touch("NOSUCH"),                       # not on the master list
    touch(direction="up"),                 # not a direction
    touch(size="huge"),                    # not a size
    touch(why_en=""),                      # no impact line
    touch(why_bn="no bengali here"),       # the Bengali is missing
])
def test_a_tag_the_checks_refuse_is_dropped_not_stored(bad):
    [row] = tag([story("s1", "Alfa Motors wins a big order")], Scripted(answer(("s1", [bad, touch("BETA")]))))
    assert [t["isin"] for t in tags_of(row)] == ["ISIN-B"]


def test_a_story_the_model_says_touches_nothing_is_recorded_as_tagged_so_it_is_not_asked_again():
    s = story("s1", "Markets end flat")
    [row] = tag([s], Scripted(answer(("s1", []))))
    assert tags_of(row) == []
    assert tag([s], Scripted(), known=[row]) == [row]  # nothing asked: a Scripted with no replies would fail


def test_a_run_sends_only_the_stories_not_tagged_before_and_asks_nothing_when_all_are_tagged():
    old, new = story("s1", "already tagged"), story("s2", "fresh news")
    [kept] = tag([old], Scripted(answer(("s1", [touch()]))))
    ask = Scripted(answer(("s2", [])))
    rows = tag([old, new], ask, known=[kept])
    assert len(ask.briefs) == 1 and "id:s2|" in ask.briefs[0] and "id:s1|" not in ask.briefs[0]
    assert {r["id"] for r in rows} == {"s1", "s2"}


def test_a_story_the_model_skipped_or_a_garbled_answer_is_left_for_the_next_run():
    rows = tag([story("s1", "a"), story("s2", "b")], Scripted(answer(("s1", [touch()]))))
    assert [r["id"] for r in rows] == ["s1"]
    assert tag([story("s1", "a")], Scripted("not json at all")) == []


def test_the_model_is_asked_in_batches_newest_first_and_only_for_the_last_14_days():
    stories = [story(f"s{i:02d}", f"headline {i}", at=f"2026-12-04T{i % 24:02d}:00:00+05:30") for i in range(25)]
    stories.append(story("old", "ancient", at="2026-11-01T10:00:00+05:30"))
    ask = Scripted(*[answer() for _ in range(3)])
    tag(stories, ask)
    assert len(ask.briefs) == 3 and "ancient" not in "".join(ask.briefs)
    assert ask.briefs[0].index("id:s23|") < ask.briefs[0].index("id:s22|")


def test_a_refresh_caps_the_stories_it_asks_about_and_the_rest_wait_for_the_next_one():
    """The 15-minute refresh (#446) spends at most `limit` stories (so limit/10 Haiku calls) a run: 24 runs a day cap the day's calls."""
    stories = [story(f"s{i:02d}", f"headline {i}", at=f"2026-12-04T{i % 24:02d}:00:00+05:30") for i in range(25)]
    ask = Scripted(answer(), answer())
    tag(stories, ask, limit=20)
    assert len(ask.briefs) == 2
    assert "id:s23|" in ask.briefs[0] and "id:s03|" not in "".join(ask.briefs)  # the newest 20 are asked; the oldest 5 wait


def test_the_cap_of_a_run_is_read_from_the_environment_and_a_full_run_has_the_default():
    assert news_tag.limit_of({}) == news_tag.MAX_TAGGED_PER_RUN
    assert news_tag.limit_of({"NEWS_TAG_LIMIT": "40"}) == 40
    assert news_tag.limit_of({"NEWS_TAG_LIMIT": ""}) == news_tag.MAX_TAGGED_PER_RUN


def test_no_model_token_leaves_the_known_tags_as_they_are():
    from stockpilot.model.client import NoModelToken

    def refuse(_):
        raise NoModelToken("no token")
    known = {"id": "s1", "tagged_at": "x", "tags": "[]"}
    assert tag([story("s1", "a"), story("s2", "b")], refuse, known=[known]) == [known]


def test_tags_of_a_story_that_left_the_feed_are_dropped():
    assert tag([story("s1", "a")], Scripted(answer(("s1", []))), known=[{"id": "gone", "tagged_at": "x", "tags": "[]"}])[0]["id"] == "s1"


# ---- the whole Job on the real recordings, with the fake model ----

@pytest.fixture(scope="module")
def ran(real_run, tmp_path_factory):
    """A copy of the store the recorded run left, with the news_tag Job's table (tagged by the fake model): (store, reports). A copy, since tests publish from it."""
    shutil.copytree(real_run[0].root, root := tmp_path_factory.mktemp("news_tag_run"), dirs_exist_ok=True)
    return DirReleases(root), [real_run[1]["news_tag"]]


def test_the_job_runs_and_keeps_one_row_per_tagged_story(ran):
    store, reports = ran
    assert all(r.ok for r in reports), [r.error for r in reports]
    rows = pq.read_table(io.BytesIO(store.get("model", "news_tags.parquet"))).to_pylist()
    assert rows and len({r["id"] for r in rows}) == len(rows)


def test_the_market_section_carries_each_stocks_impact_line_in_both_languages(ran):
    store, _ = ran
    stories = screen(store, "market")["body"]["sections"]["news"]["stories"]
    tagged = [x for s in stories for x in s["stocks"]]
    assert tagged and all(set(x) == {"symbol", "isin", "name", "sector", "direction", "size", "why_en", "why_bn"} for x in tagged)
    assert all(x["why_en"] == "Fixed fake-model answer." for x in tagged)


def test_a_stocks_news_holds_only_stories_tagged_to_it(ran):
    from stockpilot.platform.screens import current_screens

    store, _ = ran
    news = {sym: e["news"] for sc in current_screens(store).values() if sc["key"].startswith("stock-") for sym, e in sc["body"]["stocks"].items() if "news" in e}
    assert news
    for body in news.values():
        assert 0 < len(body["stories"]) <= 20
        assert all(any(x["symbol"] == body["symbol"] for x in s["stocks"]) for s in body["stories"])


def test_a_world_story_naming_no_stock_is_not_sent_to_the_model_but_one_naming_a_stock_is():
    world = {"region": "world"}
    ask = Scripted(answer(("w2", []), ("s1", [])))
    rows = tag([{**story("w1", "Oil slips as OPEC+ weighs cuts"), **world}, {**story("w2", "Alfa Motors wins a US order", isins="ISIN-A"), **world},
                {**story("s1", "Markets end flat"), "region": "india"}], ask)
    assert sorted(r["id"] for r in rows) == ["s1", "w2"] and "w1" not in ask.briefs[0]


def test_a_filing_is_not_a_story_and_is_never_tagged():
    filing = {**story("f1", "Alfa Motors: Change in Management"), "filing_kind": "management"}
    ask = Scripted(answer(("s1", [])))
    assert [r["id"] for r in tag([filing, story("s1", "Markets end flat")], ask)] == ["s1"]
    assert "f1" not in ask.briefs[0]


def test_the_market_section_keeps_every_story_that_names_a_stock_even_when_newer_ones_fill_the_cap():
    """An old story that names a stock must not fall off for the 100 newer ones that name none: the cards list all of a stock's stories."""
    from datetime import datetime
    from stockpilot.io.clock import IST

    by_isin = {"INE1": {"isin": "INE1", "symbol": "ALFA", "name": "Alfa", "sector": None}}
    def row(sid, hour):
        return {"id": sid, "title": sid, "url": f"https://n.example/{sid}", "source": "S", "sources": "S", "published_at": f"2026-12-04T{hour:02d}:00:00+05:30",
                "thumbnail": "", "source_kind": "wire", "region": "india"}
    rows = [row(f"x{i}", 12 + i // 60 % 10) | {"published_at": f"2026-12-04T{12 + i // 60:02d}:{i % 60:02d}:00+05:30"} for i in range(120)] + [row("old", 1)]
    tags = {"old": [{"isin": "INE1", "direction": "bad", "size": "large", "why_en": "w", "why_bn": "w"}]}
    section = news_tag.build_section(rows, tags, by_isin, {}, datetime(2026, 12, 4, 23, 0, tzinfo=IST))
    ids = [s["id"] for s in section["stories"]]
    assert "old" in ids
    assert len(ids) == 101


def test_the_quote_of_a_named_stock_is_its_newest_close_with_the_exchanges_previous_close(tmp_path, monkeypatch):
    from datetime import date, datetime

    from stockpilot.jobs.prices_nse import OUTPUT
    from stockpilot.platform.publish import ModelReader, publish_table
    from stockpilot.platform.releases import DirReleases

    def row(day, symbol, close, prev):
        return {"isin": f"INE{symbol}", "symbol": symbol, "series": "EQ", "date": date(2026, 12, day), "open": close, "high": close, "low": close, "close": close,
                "prev_close": prev, "volume": 1, "turnover": 1.0, "trades": 1, "delivery_qty": None, "delivery_pct": None, "exchange": "NSE"}

    store = DirReleases(tmp_path)
    publish_table(store, OUTPUT, [row(9, "ALFA", 10.0, 9.0), row(10, "ALFA", 11.0, 10.0), row(10, "BETA", 5.0, None), row(10, "OTHER", 1.0, 1.0)])
    monkeypatch.setattr(news_tag, "ist_now", lambda: datetime(2026, 12, 11, 9, 0))
    got = news_tag._quotes(ModelReader(store), {"ALFA", "BETA", "GONE"})
    assert got == {"ALFA": {"close": 11.0, "prev_close": 10.0, "as_of": "2026-12-10"}, "BETA": {"close": 5.0, "prev_close": None, "as_of": "2026-12-10"}}
