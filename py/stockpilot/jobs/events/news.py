"""The news adapter: 12 Google News topic feeds and 6 publisher feeds -> reports for the merge step, each tagged with its publisher.
`isins` are the listed stocks the title names, by name or symbol (`tags`): they keep two stories that name different stocks apart and are
the hint `news_tag` hands Haiku. A stock's quote page that a feed lists among its stories is dropped (`rss.is_quote_page`).
A feed that answers an error is a gap in the report, not a failed run; Business Standard and NDTV Profit refused the recorder.
Read for rules only: v2's news collector (feeds, name matching), never imported."""
import re
from urllib.parse import quote

from stockpilot.platform.job import Policy, Source

from . import tags
from .merge import SEP, key_of
from .rss import is_quote_page, parse

GOOGLE = "https://news.google.com/rss/search?q={q}+when:1d&hl=en-IN&gl=IN&ceid=IN:en"
TOPICS = ["Sensex Nifty", "RBI monetary policy", "FII DII flows India", "IPO India", "India quarterly results", "SEBI order",
          "crude oil rupee", "India budget GST", "bank stocks India", "IT stocks India", "auto sales India", "pharma stocks India"]
PUBLISHERS = {
    "et": ("Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    "mint": ("Mint", "https://www.livemint.com/rss/markets"),
    "bs": ("Business Standard", "https://www.business-standard.com/rss/markets-106.rss"),
    "bl": ("BusinessLine", "https://www.thehindubusinessline.com/markets/feeder/default.rss"),
    "mc": ("Moneycontrol", "https://www.moneycontrol.com/rss/marketreports.xml"),
    "ndtv": ("NDTV Profit", "https://www.ndtvprofit.com/rss/markets"),
}
# One Source per feed: the raw layer keeps one file a day per source and year, so a feed is a source (365 files a year each).
POLICY = Policy(min_interval=0.5, retries=2, backoff=2.0, breaker=5,
                headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"},
                reject=lambda r: "not an RSS feed" if b"<rss" not in r.body[:3000].lower() else None)


def _slug(topic: str) -> str:
    return "google_" + re.sub(r"\W+", "_", topic.lower()).strip("_")


GOOGLE_FEEDS = {_slug(t): GOOGLE.format(q=quote(t)) for t in TOPICS}
SOURCES = [Source(name, [url], POLICY) for name, url in GOOGLE_FEEDS.items()] + [Source(k, [url], POLICY) for k, (_, url) in PUBLISHERS.items()]


def reports(raw, tables) -> list[dict]:
    """One report for each story of each feed that answered."""
    uni = tags.universe(tables.get("master", []))
    publisher = {k: name for k, (name, _) in PUBLISHERS.items()}
    out = []
    for source in (*GOOGLE_FEEDS, *PUBLISHERS):
        for f in raw.get(source, []):
            for s in parse(f.body, publisher.get(source)):
                if not is_quote_page(s.title):
                    out.append({"title": s.title, "url": s.link, "text_ref": "", "source": s.source, "published_at": s.published_at.isoformat(timespec="seconds"),
                                "isins": SEP.join(tags.match(s.title, uni)), "thumbnail": s.thumbnail, "summary": "", "filing_kind": "", "key": key_of(s.source, s.link)})
    return out


def notes(raw) -> dict:
    got = sum(1 for source in (*GOOGLE_FEEDS, *PUBLISHERS) if raw.get(source))
    return {"feeds": f"{got} of {len(GOOGLE_FEEDS) + len(PUBLISHERS)} answered"}
