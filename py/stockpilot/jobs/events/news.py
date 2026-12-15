"""The news adapter: Google News topic feeds in the India, US and UK editions, Indian publisher feeds and free world business feeds
-> reports for the merge step, each tagged with its publisher, its `source_kind` and its `region` (india or world).
`isins` are the listed stocks the title names, by name or symbol (`tags`): they keep two stories that name different stocks apart and are
the hint `news_tag` hands Haiku. A stock's quote page that a feed lists among its stories is dropped (`rss.is_quote_page`).
A feed that answers an error is a gap in the report, not a failed run; Business Standard and NDTV Profit refused the recorder.
`source_kind` is wire for an agency or an established outlet (every publisher feed below, and the publishers in `WIRES` when Google names them)
and blog for any other publisher Google names. The world feeds' recordings were built to the recorded shape of the India ones: the builders
cannot reach those sources.
Read for rules only: v2's news collector (feeds, name matching), never imported."""
import re
from urllib.parse import quote

from stockpilot.platform.job import Policy, Source

from . import tags
from stockpilot.events.merge import SEP, key_of
from .rss import is_quote_page, parse

GOOGLE = "https://news.google.com/rss/search?q={q}+when:1d&hl={hl}&gl={gl}&ceid={gl}:en"
# edition -> (hl, gl, region, topics). The India edition keeps its original feed names.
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
# Publishers Google names that count as wire: agencies and established outlets. Any other publisher is a blog.
WIRES = frozenset(p.lower() for p in (
    "Reuters", "Bloomberg", "Associated Press", "AP News", "AFP", "PTI", "Press Trust of India", "ANI", "Dow Jones", "Financial Times",
    "The Wall Street Journal", "The Economist", "Barron's", "Yahoo Finance", "CNN", "Fortune", "Forbes", "The Times of India", "Hindustan Times",
    "The Hindu", "The Indian Express", "NDTV", "Zee Business", "CNBC TV18", "Moneycontrol", "Mint", "Economic Times", "The Economic Times",
    "Business Standard", "BusinessLine", "The Hindu BusinessLine", "BBC", "BBC News", "CNBC", "MarketWatch", "The Guardian", "The New York Times",
    "The Washington Post", "Sky News", "The Telegraph", "The Times", "Al Jazeera", "France 24", "DW"))
# One Source per feed: the raw layer keeps one file a day per source and year, so a feed is a source (365 files a year each).
POLICY = Policy(min_interval=0.5, retries=2, backoff=2.0, breaker=5,
                headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"},
                reject=lambda r: "not an RSS feed" if b"<rss" not in r.body[:3000].lower() else None)


def _slug(prefix: str, topic: str) -> str:
    return "google_" + prefix + re.sub(r"\W+", "_", topic.lower()).strip("_")


GOOGLE_FEEDS = {_slug(prefix, t): (GOOGLE.format(q=quote(t), hl=hl, gl=gl), region)
                for prefix, (hl, gl, region, topics) in EDITIONS.items() for t in topics}  # feed name -> (url, region)
SOURCES = [Source(name, [url], POLICY) for name, (url, _) in GOOGLE_FEEDS.items()] + [Source(k, [url], POLICY) for k, (_, url, _) in PUBLISHERS.items()]
ALL_FEEDS = (*GOOGLE_FEEDS, *PUBLISHERS)


def kind_of(publisher: str) -> str:
    """wire for an agency or an established outlet, blog for any other publisher Google names."""
    return "wire" if publisher.lower() in WIRES else "blog"


def reports(raw, tables) -> list[dict]:
    """One report for each story of each feed that answered."""
    uni = tags.universe(tables.get("master", []))
    out = []
    for source in ALL_FEEDS:
        own = PUBLISHERS.get(source)  # a publisher's own feed names its publisher; a Google answer names it in each story
        region = own[2] if own else GOOGLE_FEEDS[source][1]
        for f in raw.get(source, []):
            for s in parse(f.body, own[0] if own else None):
                if not is_quote_page(s.title):
                    out.append({"title": s.title, "url": s.link, "text_ref": "", "source": s.source, "published_at": s.published_at.isoformat(timespec="seconds"),
                                "isins": SEP.join(tags.match(s.title, uni)), "thumbnail": s.thumbnail, "summary": "", "filing_kind": "", "key": key_of(s.source, s.link),
                                "source_kind": "wire" if own else kind_of(s.source), "region": region})
    return out


def notes(raw) -> dict:
    got = sum(1 for source in ALL_FEEDS if raw.get(source))
    return {"feeds": f"{got} of {len(ALL_FEEDS)} answered"}
