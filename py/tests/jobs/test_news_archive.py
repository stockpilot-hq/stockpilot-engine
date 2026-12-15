"""The news archive (#458): every kept story browsable by day. `overlays(model)` makes one bundle for each month that holds news
(`news.<month>`: its days, each the market section's shape) and one listing the days (`news-days`). Seams: the bundles for recorded stories, and that a
day's bundle never changes once the day is over (so only a changed day is ever written again)."""
import json

from stockpilot.jobs import news_tag
from stockpilot.platform import Job
from test_news_rank import BY_ISIN, _row, _tag
from test_news_tag import ran  # noqa: F401 - the recorded run, a fixture


class Model:
    """The model tables a Job reads, in memory."""

    def __init__(self, events, tags=(), master=()):
        self.tables = {"events": events, "news_tags": list(tags), "master": list(master)}

    def rows(self, table, columns=None, since=None, as_of=None):
        return self.tables.get(table, [])

    def table(self, name, columns, since=None, as_of=None):
        """A table as Arrow: these stories come with no prices, so `prices_raw` is empty."""
        import pyarrow as pa

        rows = self.tables.get(name, [])
        return pa.table({c: [r.get(c) for r in rows] for c in columns})


MASTER = [{"isin": i["isin"], "kind": "stock", "series": "EQ", "nse_symbol": i["symbol"], "name": i["name"], "delisted_on": None, "industry": i["sector"]}
          for i in BY_ISIN.values()]


def tagged(sid, *tags, sector=""):
    return {"id": sid, "tagged_at": "t", "tags": json.dumps(list(tags)), "sector": sector}


def make(events, tags=()):
    return news_tag.archive_overlays(Model(events, tags, MASTER))


def day(got, d):
    """One day's bundle, out of its month's key."""
    [one] = [x for x in got[f"news.{d[:7]}"]["days"] if x["as_of"] == d]
    return one


def test_each_month_with_news_gets_one_bundle_of_its_days_and_the_days_are_listed_newest_first():
    got = make([_row("a", published_at="2026-12-04T10:00:00+05:30"), _row("b", published_at="2026-12-04T11:00:00+05:30"),
                _row("c", published_at="2026-11-20T09:00:00+05:30")])
    assert got["news-days"] == {"days": [{"day": "2026-12-04", "count": 2}, {"day": "2026-11-20", "count": 1}]}
    assert {s["id"] for s in day(got, "2026-12-04")["stories"]} == {"a", "b"}
    assert set(got) == {"news-days", "news.2026-12", "news.2026-11"}
    assert [x["as_of"] for x in got["news.2026-12"]["days"]] == ["2026-12-04"]
    assert day(got, "2026-11-20")["as_of"] == "2026-11-20" and [s["id"] for s in day(got, "2026-11-20")["stories"]] == ["c"]


def test_a_filing_is_not_a_story():
    got = make([_row("a"), _row("f", filing_kind="results")])
    assert [s["id"] for s in day(got, "2026-12-04")["stories"]] == ["a"]


def test_a_busy_day_keeps_every_story_not_just_the_markets_hundred():
    got = make([_row(f"s{n:03d}", published_at=f"2026-12-04T{n % 24:02d}:00:00+05:30") for n in range(250)])
    assert len(day(got, "2026-12-04")["stories"]) == 250 and got["news-days"]["days"][0]["count"] == 250


def test_the_bundles_are_the_shapes_the_client_checks():
    from stockpilot.io.schemas import check

    got = make([_row("a"), _row("b", published_at="2026-11-20T09:00:00+05:30")], [tagged("a", _tag("ISIN-A"))])
    check("overlay.news_days", got["news-days"])
    check("overlay.news_month", got["news.2026-12"])
    check("overlay.news_month", got["news.2026-11"])
    check("overlay.news_day", day(got, "2026-12-04"))


def test_the_recorded_run_publishes_the_archive_with_the_screens_and_writes_nothing_twice(ran):
    from stockpilot.io.schemas import check
    from stockpilot.platform.screens import publish_screens

    store, _ = ran
    job = Job.from_module("news_tag", news_tag)
    assert job.overlays is news_tag.overlays  # a module's OVERLAYS is what the platform serves beside the screens

    class Sink:
        def __init__(self):
            self.puts = {}

        def put(self, key, body):
            self.puts[key] = json.loads(body)

    sink = Sink()
    assert publish_screens(store, sink, "r1", [job.overlays]) is True
    days = sink.puts["pointer:overlay:news-days"]
    check("overlay.news_days", days)
    assert days["days"] and {f"pointer:overlay:news.{d['day'][:7]}" for d in days["days"]} <= set(sink.puts)
    for d in days["days"]:
        body = sink.puts[f"pointer:overlay:news.{d['day'][:7]}"]
        check("overlay.news_month", body)
        assert len(day({f"news.{d['day'][:7]}": body}, d["day"])["stories"]) == d["count"]
    assert publish_screens(store, Sink(), "r2", [job.overlays]) is False


def test_a_story_carries_its_tags_and_the_sectors_of_the_stocks_it_names():
    got = make([_row("a")], [tagged("a", _tag("ISIN-A"))])
    [s] = day(got, "2026-12-04")["stories"]
    assert [x["symbol"] for x in s["stocks"]] == ["ALFA"]
    assert day(got, "2026-12-04")["sectors"] == {"Autos": ["ALFA"]}


def test_a_days_bundle_is_the_same_whenever_it_is_built():
    """Faded as at the day's end, so nothing in it depends on the clock: a past day is written once."""
    events, tags = [_row("a", published_at="2026-11-20T09:00:00+05:30")], [tagged("a", _tag("ISIN-A"))]
    first = json.dumps(day(make(events, tags), "2026-11-20"), sort_keys=True)
    assert json.dumps(day(make(events, tags), "2026-11-20"), sort_keys=True) == first


def test_the_latest_news_is_one_bundle_of_the_market_sections_shape_and_says_when_it_was_made():
    from stockpilot.io.schemas import check

    got = news_tag.overlays(Model([_row("a", published_at="2026-12-04T10:00:00+05:30"), _row("old", published_at="2026-11-20T09:00:00+05:30")], [tagged("a", _tag("ISIN-A"))], MASTER))
    latest = got["news-latest"]
    check("overlay.news_latest", latest)
    assert [s["id"] for s in latest["stories"]] == ["a"]  # the newest story's day and the two before it, as Market shows them
    assert latest["as_of"] == "2026-12-04" and latest["ranked_at"]  # `ranked_at` is the hh:mm the page shows as 'updated'
    assert next(iter(got)) == "news-latest"  # first, so a catch-up that is capped never leaves it out


def test_the_latest_news_of_the_same_stories_is_not_written_again_a_quarter_hour_later(tmp_path):
    from stockpilot.platform.releases import DirReleases
    from stockpilot.platform.screens import publish_overlays

    events, tags = [_row("a", published_at="2026-12-04T10:00:00+05:30")], [tagged("a", _tag("ISIN-A"))]

    class Sink:
        def put(self, key, body):
            pass

    first = news_tag.overlays(Model(events, tags, MASTER))
    rel = DirReleases(tmp_path)
    assert publish_overlays(rel, Sink(), [lambda model: first]) == 3  # the latest, the month, the day list
    aged = {**first, "news-latest": {**first["news-latest"], "ranked_at": "2026-12-04T10:15:00+05:30",
                                     "stories": [{**s, "fade": s["fade"] / 2} for s in first["news-latest"]["stories"]]}}
    assert publish_overlays(rel, Sink(), [lambda model: aged]) == 0


def test_no_news_makes_no_bundles():
    assert make([]) == {}


def test_rows_stored_before_source_kind_and_region_existed_still_make_bundles():
    """The stored `events` table predates these two columns: its rows lack the keys (or hold null). A story row is an Indian wire story."""
    old = {k: v for k, v in _row("old", published_at="2026-11-20T09:00:00+05:30").items() if k not in ("source_kind", "region")}
    null = {**_row("null", published_at="2026-11-20T10:00:00+05:30"), "source_kind": None, "region": None}
    got = make([old, null, _row("new")])
    stories = {s["id"]: s for s in day(got, "2026-11-20")["stories"]}
    assert {(s["kind"], s["region"]) for s in stories.values()} == {("wire", "india")}
    assert set(stories) == {"old", "null"}


def test_a_catch_up_over_a_long_archive_writes_one_key_per_month_touched(tmp_path):
    from stockpilot.platform.releases import DirReleases
    from stockpilot.platform.screens import publish_overlays

    events = [_row(f"s{n}", published_at=f"{d}T10:00:00+05:30") for n, d in enumerate(
        [f"2026-10-{n:02d}" for n in range(1, 29)] + [f"2026-11-{n:02d}" for n in range(1, 29)] + [f"2026-12-{n:02d}" for n in range(1, 5)])]

    class Sink:
        def __init__(self):
            self.keys = []

        def put(self, key, body):
            self.keys.append(key)

    sink = Sink()
    assert publish_overlays(DirReleases(tmp_path), sink, [lambda model: news_tag.archive_overlays(Model(events, (), MASTER))]) == 4
    assert sorted(sink.keys) == ["pointer:overlay:news-days", "pointer:overlay:news.2026-10", "pointer:overlay:news.2026-11", "pointer:overlay:news.2026-12"]


def test_a_finished_months_bundle_changes_only_when_its_stories_change():
    events = [_row("a", published_at="2026-11-20T09:00:00+05:30"), _row("b", published_at="2026-12-04T10:00:00+05:30")]
    first = make(events)
    more = make([*events, _row("c", published_at="2026-12-05T10:00:00+05:30")])
    assert more["news.2026-11"] == first["news.2026-11"]
    assert more["news.2026-12"] != first["news.2026-12"]
    assert make(events) == first
