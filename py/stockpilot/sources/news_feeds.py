"""The news-feeds adapter (ADR 0030, #657): Google News topic feeds in the India, US and UK editions and the publishers' own feeds, RSS or Atom, as stories.
It owns the addresses (the topic query, the edition's language and region), the publisher list, the polite policy, the check that an answer is a feed and
not a page, and the reading of a feed: title, link, time, the publisher and a thumbnail. A Google answer names each story's publisher in `<source>` and
suffixes the title with it; a publisher's own feed is named by the caller. Google's story links are its own redirect links (`news.google.com/rss/articles/...`),
kept as they come: the outbound call's transport follows an HTTP redirect, and a later reader of the story page lands on the publisher.

The adapter class (`NewsFeeds`) reads through the outbound call; `GOOGLE_FEEDS`, `PUBLISHERS`, `POLICY` and `feed_rows` serve a Job on the platform, whose
runner fetches each feed and parses what it kept. The recordings hold no Atom feed and none of the world feeds' answers are real (the builders could not
reach those sources, so they were built to the shape of the India ones): the Atom tests use a hand-built feed in the shape of Atom 1.0."""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from urllib.parse import quote

from stockpilot.platform.client import BROWSER_AGENT, Client, Missing
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Policy
from stockpilot.sources.outcome import Absent, Changed, Refused

SOURCE = "news_feeds"
IST = timezone(timedelta(hours=5, minutes=30))
GOOGLE = "https://news.google.com/rss/search?q={q}+when:1d&hl={hl}&gl={gl}&ceid={gl}:en"
# edition prefix -> (hl, gl, region, topics). The India edition keeps its original feed names.
EDITIONS = {
    "": ("en-IN", "IN", "india", ["Sensex Nifty", "RBI monetary policy", "FII DII flows India", "IPO India", "India quarterly results", "SEBI order",
                                  "crude oil rupee", "India budget GST", "bank stocks India", "IT stocks India", "auto sales India", "pharma stocks India"]),
    "us_": ("en-US", "US", "world", ["Wall Street stocks", "Federal Reserve interest rates", "oil prices OPEC", "US inflation jobs report", "China economy markets"]),
    "uk_": ("en-GB", "GB", "world", ["FTSE 100 London stocks", "Bank of England interest rates", "eurozone economy ECB"]),
}
PUBLISHERS = {  # key -> (name, url, region)
    "et": ("Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", "india"),
    "mint": ("Mint", "https://www.livemint.com/rss/markets", "india"),
    "bs": ("Business Standard", "https://www.business-standard.com/rss/markets-106.rss", "india"),
    "bl": ("BusinessLine", "https://www.thehindubusinessline.com/markets/feeder/default.rss", "india"),
    "mc": ("Moneycontrol", "https://www.moneycontrol.com/rss/marketreports.xml", "india"),
    "ndtv": ("NDTV Profit", "https://www.ndtvprofit.com/rss/markets", "india"),
    "bbc": ("BBC News", "https://feeds.bbci.co.uk/news/business/rss.xml", "world"),
    "cnbc": ("CNBC", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", "world"),
    "marketwatch": ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories", "world"),
    "guardian": ("The Guardian", "https://www.theguardian.com/business/rss", "world"),
    "nyt": ("The New York Times", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", "world"),
}
FEED_START = (b"<rss", b"<feed", b"<rdf:rdf")  # what a feed's opening bytes hold: RSS 2.0, Atom, RSS 1.0


def _not_a_feed(res) -> str | None:
    head = res.body[:3000].lower()
    return None if any(m in head for m in FEED_START) else "not a feed"


# One Source per feed in a Job: the raw layer keeps one file a day per source and year, so a feed is a source (365 files a year each).
POLICY = Policy(min_interval=0.5, retries=2, backoff=2.0, breaker=5, headers={"User-Agent": BROWSER_AGENT}, reject=_not_a_feed, system="news_feeds")


def _slug(prefix: str, topic: str) -> str:
    return "google_" + prefix + re.sub(r"\W+", "_", topic.lower()).strip("_")


GOOGLE_FEEDS = {_slug(prefix, t): (GOOGLE.format(q=quote(t), hl=hl, gl=gl), region)
                for prefix, (hl, gl, region, topics) in EDITIONS.items() for t in topics}  # feed name -> (url, region)


# reading a feed: bytes in, stories or Changed out

@dataclass(frozen=True)
class Story:
    title: str
    link: str
    source: str
    published_at: datetime  # aware, India time
    thumbnail: str  # "" when the feed gave none


IMG_TAG = re.compile(r"<img[^>]+src=[\"']([^\"']+)[\"']", re.IGNORECASE)
IMAGE_FILE = re.compile(r"\.(jpe?g|png|webp|gif)(\?|$)", re.IGNORECASE)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(el: ET.Element, name: str) -> ET.Element | None:
    return next((c for c in el if _local(c.tag) == name), None)


def _text(el: ET.Element, name: str) -> str:
    c = _child(el, name)
    return re.sub(r"\s+", " ", unescape("".join(c.itertext()) if c is not None else "")).strip()


def _https(url: str | None) -> str:
    url = (url or "").strip()
    return url if url.startswith("https://") else ""


def _link(item: ET.Element) -> str:
    """An RSS item's `<link>` text, or an Atom entry's `<link href>` (the alternate one, or the one with no `rel`)."""
    for c in item:
        if _local(c.tag) == "link":
            if c.get("href") is not None:
                if c.get("rel", "alternate") == "alternate":
                    return c.get("href", "").strip()
            elif (c.text or "").strip():
                return c.text.strip()
    return ""


def _time(item: ET.Element) -> datetime | None:
    for name in ("pubDate", "published", "updated", "date"):
        text = _text(item, name)
        if not text:
            continue
        try:
            at = parsedate_to_datetime(text) if name == "pubDate" else datetime.fromisoformat(text)
        except (TypeError, ValueError):
            continue
        return at.astimezone(IST) if at.tzinfo else at.replace(tzinfo=timezone.utc).astimezone(IST)
    return None


def _thumbnail(item: ET.Element) -> str:
    """The first picture an item names: a media:content or media:thumbnail image, an image enclosure, or the first <img> of its text."""
    for el in item:
        a = el.attrib
        is_image = a.get("medium") == "image" or a.get("type", "").startswith("image/") or IMAGE_FILE.search(a.get("url", ""))
        if _local(el.tag) in ("content", "thumbnail", "enclosure") and is_image and _https(a.get("url")):
            return _https(a["url"])
    body = next((c.text for name in ("description", "summary", "content") if (c := _child(item, name)) is not None and c.text), "")
    m = IMG_TAG.search(unescape(body or ""))
    return _https(m[1]) if m else ""


def feed_rows(body: bytes, publisher: str | None = None) -> list[Story] | Changed:
    """The stories of one feed, RSS or Atom. `publisher` names a publisher's own feed; None reads a Google News answer, whose stories each name theirs. An
    item without a title, an https link or a readable time is skipped. An answer that is not XML, or is XML with no feed in it, is `Changed`."""
    try:
        root = ET.fromstring(body)
    except ET.ParseError as e:
        return Changed(f"news feed: not XML ({e})")
    if _local(root.tag).lower() not in ("rss", "feed", "rdf"):
        return Changed(f"news feed: the root is <{_local(root.tag)}>, not a feed")
    out = []
    for item in root.iter():
        if _local(item.tag) not in ("item", "entry"):
            continue
        title, link = _text(item, "title"), _link(item)
        source = publisher
        if publisher is None:
            src = _child(item, "source")
            source = (_text(src, "title") if src is not None and len(src) else _text(item, "source")) or "Google News"
            if title.endswith(f" - {source}"):
                title = title[: -len(source) - 3].rstrip()
        at = _time(item)
        if at is not None and title and _https(link):
            out.append(Story(title, link, source, at, _thumbnail(item)))
    return out


# the adapter over the outbound call

class NewsFeeds:
    """Reads a feed through one outbound call. Answers stories, or `Absent` (a 404), `Refused(reason)` (it would not answer, or answered a page) or `Changed(what)`."""

    def __init__(self, client: Client):
        self.client = client

    def _read(self, url: str, publisher: str | None):
        try:
            res = self.client.get(url)
        except Missing as e:
            return Absent(str(e))
        except RefusedCall as e:
            return Refused(str(e))
        return feed_rows(res.body, publisher)

    def google(self, feed: str) -> list[Story] | Absent | Refused | Changed:
        """A Google News topic feed by its name in `GOOGLE_FEEDS`."""
        return self._read(GOOGLE_FEEDS[feed][0], None)

    def publisher(self, key: str) -> list[Story] | Absent | Refused | Changed:
        """A publisher's own feed by its key in `PUBLISHERS`."""
        name, url, _ = PUBLISHERS[key]
        return self._read(url, name)
