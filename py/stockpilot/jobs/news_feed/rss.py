"""Reading one RSS answer into stories: title, link, time, the publisher and a thumbnail when the feed gives one.
Pure: bytes in, `Story` rows out. A Google News answer names each story's publisher in `<source>` and suffixes the title with it;
a publisher's own feed is named by the caller. An item without a title, a link or a readable time is skipped."""
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape

IST = timezone(timedelta(hours=5, minutes=30))
GOOGLE_HOST = "news.google.com"
IMG_TAG = re.compile(r"<img[^>]+src=[\"']([^\"']+)[\"']", re.IGNORECASE)
IMAGE_FILE = re.compile(r"\.(jpe?g|png|webp|gif)(\?|$)", re.IGNORECASE)
# A stock's quote page, listed by a feed as if it were a story: "X Share Price Highlights: X Stock Price History", "X Share Price",
# "X Share Price - Live NSE: ...", "X (X.NS) stock price, news, quote and history". A headline that merely says "share price" is news.
QUOTE_PAGE = re.compile(r"share price highlights:|\bshare price$|share price - live|\bstock price,? (news, )?quote", re.IGNORECASE)


@dataclass(frozen=True)
class Story:
    title: str
    link: str
    source: str
    published_at: datetime  # aware, India time
    thumbnail: str  # "" when the feed gave none


def is_quote_page(title: str) -> bool:
    return QUOTE_PAGE.search(title) is not None


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _clean(text: str | None) -> str:
    return re.sub(r"\s+", " ", unescape(text or "")).strip()


def _https(url: str | None) -> str:
    url = (url or "").strip()
    return url if url.startswith("https://") else ""


def _thumbnail(item: ET.Element) -> str:
    """The first picture an item names: a media:content or media:thumbnail image, an image enclosure, or the first <img> of its text."""
    for el in item:
        name, a = _local(el.tag), el.attrib
        is_image = a.get("medium") == "image" or a.get("type", "").startswith("image/") or IMAGE_FILE.search(a.get("url", ""))
        if name in ("content", "thumbnail", "enclosure") and is_image and _https(a.get("url")):
            return _https(a["url"])
    m = IMG_TAG.search(unescape(item.findtext("description") or ""))
    return _https(m[1]) if m else ""


def parse(body: bytes, publisher: str | None = None) -> list[Story]:
    """The stories of one feed. `publisher` names a publisher's own feed; None reads a Google News answer."""
    out = []
    for item in ET.fromstring(body).iter("item"):
        title, link = _clean(item.findtext("title")), _clean(item.findtext("link"))
        source = publisher
        if publisher is None:
            source = _clean(item.findtext("source")) or "Google News"
            if title.endswith(f" - {source}"):
                title = title[: -len(source) - 3].rstrip()
        try:
            at = parsedate_to_datetime(item.findtext("pubDate") or "").astimezone(IST)
        except (TypeError, ValueError):
            continue
        if title and _https(link):
            out.append(Story(title, link, source, at, _thumbnail(item)))
    return out
