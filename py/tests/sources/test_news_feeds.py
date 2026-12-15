"""The news-feeds adapter (#657): Google News topic feeds (the India, US and UK editions), publisher feeds in RSS and in Atom, read through the outbound
call with the replay transport over the recorded bundles. A Google story names its publisher and keeps Google's own redirect link; a publisher's feed is
named by the caller. The recordings hold no Atom feed: that answer is hand-built in the shape of Atom 1.0. A 404 reads as Absent, a refusal or a page that
is no feed as Refused, an answer that is not XML or not a feed as Changed. No network."""
from helpers import REAL

from stockpilot.platform.client import Client, Request, Response, replay_transport
from stockpilot.sources import news_feeds
from stockpilot.sources.news_feeds import NewsFeeds
from stockpilot.sources.outcome import Absent, Changed, Refused

ATOM = b"""<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <title>Markets</title>
  <entry>
    <title>Sensex ends higher on bank rally</title>
    <link rel="alternate" type="text/html" href="https://example.com/markets/sensex-bank-rally"/>
    <link rel="replies" href="https://example.com/comments/1"/>
    <published>2026-12-03T09:30:00Z</published>
    <updated>2026-12-03T10:00:00Z</updated>
    <media:thumbnail url="https://example.com/img/1.jpg"/>
  </entry>
  <entry>
    <title>Only an update time</title>
    <link href="https://example.com/markets/updated-only"/>
    <updated>2026-12-03T11:00:00+05:30</updated>
  </entry>
  <entry><title>No link, so no story</title><updated>2026-12-03T11:00:00Z</updated></entry>
  <entry><title>No readable time</title><link href="https://example.com/x"/><updated>soon</updated></entry>
</feed>"""


def adapter(transport=None):
    return NewsFeeds(Client(transport or replay_transport(REAL), news_feeds.POLICY, "r0", sleep=lambda s: None, source="news"))


def serving(res: Response):
    return lambda req: res


def test_a_google_answer_names_each_stories_publisher_and_keeps_googles_redirect_link():
    stories = adapter().google("google_sensex_nifty")
    assert len(stories) > 20
    first = stories[0]
    assert first.link.startswith("https://news.google.com/rss/articles/")
    assert first.source and not first.title.endswith(f" - {first.source}")
    assert first.published_at.utcoffset().total_seconds() == 5.5 * 3600


def test_the_us_and_uk_editions_ask_their_own_addresses():
    assert "hl=en-US&gl=US&ceid=US:en" in news_feeds.GOOGLE_FEEDS["google_us_wall_street_stocks"][0]
    assert "hl=en-GB&gl=GB&ceid=GB:en" in news_feeds.GOOGLE_FEEDS["google_uk_ftse_100_london_stocks"][0]
    assert news_feeds.GOOGLE_FEEDS["google_sensex_nifty"][1:] == ("india",)


def test_a_publisher_feed_is_named_by_the_caller_and_gives_a_thumbnail_when_it_has_one():
    stories = adapter().publisher("mint")
    assert stories and {s.source for s in stories} == {"Mint"}
    assert all(s.link.startswith("https://") for s in stories)


def test_every_recorded_publisher_feed_reads_or_is_absent_or_refused_never_a_crash():
    for key in news_feeds.PUBLISHERS:
        got = adapter().publisher(key)
        assert isinstance(got, list) or isinstance(got, (Absent, Refused)), key


def test_an_atom_feed_gives_stories_with_the_alternate_link_and_the_published_time():
    got = news_feeds.feed_rows(ATOM, "Example")
    assert [s.title for s in got] == ["Sensex ends higher on bank rally", "Only an update time"]
    first, second = got
    assert (first.link, first.source, first.thumbnail) == ("https://example.com/markets/sensex-bank-rally", "Example", "https://example.com/img/1.jpg")
    assert first.published_at.isoformat() == "2026-12-03T15:00:00+05:30"
    assert second.published_at.isoformat() == "2026-12-03T11:00:00+05:30" and second.thumbnail == ""


def test_an_atom_feed_is_read_through_the_adapter_too():
    got = adapter(serving(Response(200, ATOM))).publisher("mint")
    assert [s.source for s in got] == ["Mint", "Mint"]


def test_an_atom_answer_from_google_takes_the_publisher_from_the_entry_source():
    body = ATOM.replace(b"<updated>2026-12-03T10:00:00Z</updated>", b"<updated>2026-12-03T10:00:00Z</updated><source><title>Reuters</title></source>")
    body = body.replace(b"Sensex ends higher on bank rally", b"Sensex ends higher on bank rally - Reuters")
    first = news_feeds.feed_rows(body)[0]
    assert (first.title, first.source) == ("Sensex ends higher on bank rally", "Reuters")


def test_a_404_is_absent_a_refusal_is_refused():
    assert isinstance(adapter(serving(Response(404, b""))).publisher("mint"), Absent)
    assert isinstance(adapter(serving(Response(403, b"no"))).publisher("mint"), Refused)


def test_a_page_that_is_no_feed_is_refused_at_the_call():
    got = adapter(serving(Response(200, b"<html><body>Please enable JavaScript</body></html>"))).google("google_sensex_nifty")
    assert isinstance(got, Refused) and "not a feed" in got.reason


def test_an_answer_that_is_not_xml_or_not_a_feed_is_changed():
    assert isinstance(news_feeds.feed_rows(b"<rss><channel><item>"), Changed)
    assert isinstance(news_feeds.feed_rows(b'{"items": []}'), Changed)
    assert isinstance(news_feeds.feed_rows(b"<root><thing/></root>"), Changed)


def test_an_empty_feed_is_no_stories_not_a_change():
    assert news_feeds.feed_rows(b"<rss><channel><title>x</title></channel></rss>") == []
