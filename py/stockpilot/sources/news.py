"""Google News RSS headlines for the brief (personal, non-commercial use per the feed's terms). Company announcements are the
announcements Job (jobs/announcements); the rest of this file goes with #338."""
import urllib.parse
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

RSS = "https://news.google.com/rss/search?q={q}&hl=en-IN&gl=IN&ceid=IN:en"


def headlines(query: str, fetch, limit: int = 5) -> list[dict]:
    root = ET.fromstring(fetch(RSS.format(q=urllib.parse.quote(f'"{query}"'))))
    out = []
    for item in root.iter("item"):
        source = item.findtext("source") or ""
        title = item.findtext("title") or ""
        if source and title.endswith(f" - {source}"):
            title = title[: -len(source) - 3]
        out.append({"title": title, "source": source, "link": item.findtext("link"),
                    "published": parsedate_to_datetime(item.findtext("pubDate")).isoformat()})
    out.sort(key=lambda h: h["published"], reverse=True)
    return out[:limit]
