"""The news adapter: Google News topic feeds in the India, US and UK editions, Indian publisher feeds and free world business feeds
-> reports for the merge step, each tagged with its publisher, its `source_kind` and its `region` (india or world).
`isins` are the listed stocks the title names, by name or symbol (`tags`): they keep two stories that name different stocks apart and are
the hint `news_tag` hands Haiku. A stock's quote page that a feed lists among its stories is dropped (`rss.is_quote_page`).
A feed that answers an error, or XML that is no feed, is a gap in the report and a changed source in health, not a failed run; Business Standard and NDTV Profit refused the recorder.
`source_kind` is wire for an agency or an established outlet (every publisher feed below, and the publishers in `WIRES` when Google names them)
and blog for any other publisher Google names. The world feeds' recordings were built to the recorded shape of the India ones: the builders
cannot reach those sources.
Read for rules only: v2's news collector (feeds, name matching), never imported."""
from stockpilot.events.merge import SEP, key_of
from stockpilot.platform.job import Source
from stockpilot.sources import news_feeds
from stockpilot.sources.news_feeds import GOOGLE_FEEDS, PUBLISHERS
from stockpilot.sources.outcome import Changed

from . import tags
from .rss import is_quote_page

# Publishers Google names that count as wire: agencies and established outlets. Any other publisher is a blog.
WIRES = frozenset(p.lower() for p in (
    "Reuters", "Bloomberg", "Associated Press", "AP News", "AFP", "PTI", "Press Trust of India", "ANI", "Dow Jones", "Financial Times",
    "The Wall Street Journal", "The Economist", "Barron's", "Yahoo Finance", "CNN", "Fortune", "Forbes", "The Times of India", "Hindustan Times",
    "The Hindu", "The Indian Express", "NDTV", "Zee Business", "CNBC TV18", "Moneycontrol", "Mint", "Economic Times", "The Economic Times",
    "Business Standard", "BusinessLine", "The Hindu BusinessLine", "BBC", "BBC News", "CNBC", "MarketWatch", "The Guardian", "The New York Times",
    "The Washington Post", "Sky News", "The Telegraph", "The Times", "Al Jazeera", "France 24", "DW"))
# One Source per feed: the raw layer keeps one file a day per source and year, so a feed is a source (365 files a year each).
SOURCES = [Source(name, [url], news_feeds.POLICY) for name, (url, _) in GOOGLE_FEEDS.items()] + [Source(k, [url], news_feeds.POLICY) for k, (_, url, _) in PUBLISHERS.items()]
ALL_FEEDS = (*GOOGLE_FEEDS, *PUBLISHERS)


def kind_of(publisher: str) -> str:
    """wire for an agency or an established outlet, blog for any other publisher Google names."""
    return "wire" if publisher.lower() in WIRES else "blog"


def _read(raw):
    """(feed, region, own publisher, answer) for each file of each feed: stories, or `Changed` for one that is no feed."""
    for source in ALL_FEEDS:
        own = PUBLISHERS.get(source)  # a publisher's own feed names its publisher; a Google answer names it in each story
        region = own[2] if own else GOOGLE_FEEDS[source][1]
        for f in raw.get(source, []):
            yield source, region, own, news_feeds.feed_rows(f.body, own[0] if own else None)


def reports(raw, tables) -> list[dict]:
    """One report for each story of each feed that answered in a shape it knows; one that did not is a gap (`changed`), never a failed Job."""
    uni = tags.universe(tables.get("master", []))
    out = []
    for source, region, own, stories in _read(raw):
        if isinstance(stories, Changed):
            continue
        for s in stories:
            if not is_quote_page(s.title):
                out.append({"title": s.title, "url": s.link, "text_ref": "", "source": s.source, "published_at": s.published_at.isoformat(timespec="seconds"),
                            "isins": SEP.join(tags.match(s.title, uni)), "thumbnail": s.thumbnail, "summary": "", "filing_kind": "", "key": key_of(s.source, s.link),
                            "source_kind": "wire" if own else kind_of(s.source), "region": region})
    return out


def changed(raw) -> dict[str, str]:
    """The `news_feeds` system, with the feeds that answered something that is no feed and what each said, for source health."""
    what = [f"{source}: {got.what}" for source, _, _, got in _read(raw) if isinstance(got, Changed)]
    return {"news_feeds": "; ".join(dict.fromkeys(what))} if what else {}


def notes(raw) -> dict:
    got = sum(1 for source in ALL_FEEDS if raw.get(source))
    return {"feeds": f"{got} of {len(ALL_FEEDS)} answered"}
