"""news_feed: public market news from 12 Google News topic feeds and 6 publisher feeds -> model table `news_feed` (one row per
story), the `news` section of the `market` payload (Market & News tiles), and the `news` section of each stock's payload (that
stock's own stories). A Job on the platform (ADR 0018).

A story is one event: reports of it from several sources, within 48 hours and sharing most of their title words, are one row
that counts its sources. The row keeps the best report's link and thumbnail (a publisher's own link with a picture first).
Tags are the listed stocks the title names, by name or symbol (`tags`); Haiku tagging replaces them in #386. The table keeps 90
days and replaces itself each run (it is read back as `news_feed` and regrouped with the new reports). Read for rules only:
v2's news collector (feeds, same-event grouping, name matching), never imported.
A stock's quote page that a feed lists among its stories is dropped (`rss.is_quote_page`).
A feed that answers an error is a gap in the report, not a failed run; Business Standard and NDTV Profit refused the recorder."""
import hashlib
import re
from bisect import bisect_left, insort
from datetime import datetime, timedelta
from urllib.parse import quote

from stockpilot.platform.job import Extra, Output, Payload, Policy, Source, StockSection

from . import tags
from .rss import GOOGLE_HOST, Story, is_quote_page, parse

AFTER = ("prices_nse", "master")  # the price day the stock Parts join, and the master list the tags come from
READS = ("master", "news_feed")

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

KEEP_DAYS = 90
SAME_EVENT = 0.6  # share of title words two reports must have in common
SAME_EVENT_HOURS = 48
MARKET_DAYS = 3  # the Market & News tiles: the newest story's day and the two before it
MARKET_TILES = 100  # the owner's cap (29 Nov 2026)
STOCK_DAYS = 14
STOCK_STORIES = 20  # the owner's cap per stock (29 Nov 2026)
SEP = "|"
STOP_WORDS = frozenset({"the", "a", "an", "of", "in", "on", "to", "for", "and", "at", "by", "with", "as", "is", "its", "ltd", "limited"})

COLUMNS = {"id": "string", "title": "string", "link": "string", "source": "string", "sources": "string", "published_at": "string",
           "thumbnail": "string", "isins": "string"}


def _words(title: str) -> frozenset:
    return frozenset(w for w in re.findall(r"[a-z0-9]+", title.lower()) if w not in STOP_WORDS)


def _same(a: frozenset, b: frozenset) -> bool:
    return len(a & b) / max(1, len(a | b)) >= SAME_EVENT


def _stocks_of(row: dict) -> frozenset:
    return frozenset(filter(None, row["isins"].split(SEP)))


def _compatible(a: frozenset, b: frozenset) -> bool:
    """Reports that name different stocks are different events, however alike their titles ("A Share Price Highlights", "B Share Price Highlights")."""
    return a <= b or b <= a


def _at(row: dict) -> datetime:
    return datetime.fromisoformat(row["published_at"])


def _best(a: dict, b: dict) -> dict:
    """The report to lead a story: its own publisher's link with a picture, then any picture, then its own publisher's link."""
    own = lambda r: GOOGLE_HOST not in r["link"]
    rank = lambda r: (own(r) and bool(r["thumbnail"]), bool(r["thumbnail"]), own(r))
    return b if rank(b) > rank(a) else a


def _row(s: Story, uni: tags.Universe) -> dict:
    words = " ".join(sorted(_words(s.title)))
    return {"id": hashlib.sha1(words.encode()).hexdigest()[:16], "title": s.title, "link": s.link, "source": s.source, "sources": s.source,
            "published_at": s.published_at.isoformat(timespec="seconds"), "thumbnail": s.thumbnail, "isins": SEP.join(tags.match(s.title, uni))}


def _join(row: dict, report: dict) -> dict:
    """Add one more report of the same event to a story row."""
    lead = _best(row, report)
    sources = sorted({*row["sources"].split(SEP), *report["sources"].split(SEP)})
    isins = sorted({*filter(None, row["isins"].split(SEP)), *filter(None, report["isins"].split(SEP))})
    first = min(_at(row), _at(report))
    return {**lead, "id": row["id"], "sources": SEP.join(sources), "isins": SEP.join(isins), "published_at": first.isoformat(timespec="seconds")}


def group(known: list[dict], fresh: list[dict]) -> list[dict]:
    """Stories after adding `fresh` reports to the `known` rows: a report joins the story whose title it mostly repeats within 48 hours."""
    stories = [{**r} for r in known]
    words = [_words(r["title"]) for r in stories]
    named = [_stocks_of(r) for r in stories]
    by_time = sorted((_at(r), i) for i, r in enumerate(stories))  # (time, index): the stories a report can join are a slice of it
    window = timedelta(hours=SAME_EVENT_HOURS)
    for rep in sorted(fresh, key=lambda r: (_at(r), r["id"])):
        w, n, t = _words(rep["title"]), _stocks_of(rep), _at(rep)
        near = by_time[bisect_left(by_time, (t - window,)):bisect_left(by_time, (t + window,))]
        at = next((i for _, i in near if _same(w, words[i]) and _compatible(n, named[i])), None)
        if at is None:
            at = len(stories)
            stories.append(rep)
            words.append(w)
            named.append(n)
            insort(by_time, (t, at))
            continue
        stories[at] = _join(stories[at], rep)
        named[at] = _stocks_of(stories[at])
    return sorted(stories, key=lambda r: (_at(r), r["id"]))


def _fresh(raw, uni: tags.Universe) -> list[dict]:
    publisher = {k: name for k, (name, _) in PUBLISHERS.items()}
    reports = []
    for source, files in raw.items():
        for f in files:
            reports += [_row(s, uni) for s in parse(f.body, publisher.get(source)) if not is_quote_page(s.title)]
    return reports


def transform(raw, tables):
    uni = tags.universe(tables.get("master", []))
    reports = _fresh(raw, uni)
    rows = group(tables.get("news_feed", []), reports)
    newest = max((_at(r) for r in rows), default=None)
    return [r for r in rows if newest - _at(r) <= timedelta(days=KEEP_DAYS)]


def also(rows, raw, tables):
    got = sum(1 for files in raw.values() if files)
    return Extra(notes={"feeds": f"{got} of {len(raw)} answered",
                        "stories": f"{len(rows)} kept, {sum(1 for r in rows if r['isins'])} naming a stock, {sum(1 for r in rows if r['thumbnail'])} with a picture"})


def _valid(rows, raw):
    for r in rows:
        if not r["title"] or not r["link"].startswith("https://") or (r["thumbnail"] and not r["thumbnail"].startswith("https://")):
            return f"story {r['id']} has no title, or a link or picture that is not https"
        try:
            datetime.fromisoformat(r["published_at"])
        except ValueError:
            return f"story {r['id']} has an unreadable published_at {r['published_at']!r}"
    return None


# Not cumulative: each run's rows are the whole table (the known rows regrouped with the new reports, 90 days), and the Job
# reads its own table back through READS.
OUTPUT = Output(table="news_feed", key=("id",), columns=COLUMNS, invariants=(_valid,), cumulative=False)


def _stocks(model) -> dict[str, dict]:
    """ISIN -> {symbol, name} of the main-board stocks the tags can name."""
    return {r["isin"]: {"symbol": r["nse_symbol"], "name": r["name"]}
            for r in model.rows("master", ["isin", "kind", "series", "nse_symbol", "name", "delisted_on"])
            if r["kind"] == "stock" and r["series"] == "EQ" and r["nse_symbol"] and not r["delisted_on"]}


def _story(r: dict, stocks: dict[str, dict]) -> dict:
    named = [stocks[i] for i in r["isins"].split(SEP) if i in stocks]
    return {"id": r["id"], "title": r["title"], "link": r["link"], "source": r["source"], "source_count": len(r["sources"].split(SEP)),
            "published_at": r["published_at"], "thumbnail": r["thumbnail"], "stocks": sorted(named, key=lambda s: s["symbol"])}


def _newest_first(rows: list[dict]) -> list[dict]:
    return sorted(rows, key=lambda r: (_at(r), r["id"]), reverse=True)


def _recent(rows: list[dict], days: int) -> list[dict]:
    """The newest story's day and the days-1 before it."""
    if not rows:
        return []
    newest = max(_at(r) for r in rows).date()
    since = (newest - timedelta(days=days - 1)).isoformat()
    return [r for r in rows if r["published_at"][:10] >= since]


def build_section(rows: list[dict], stocks: dict[str, dict]) -> dict:
    """The `market.news` section: the newest story's day and the two before it, newest first, at most 100 tiles."""
    shown = _newest_first(_recent(rows, MARKET_DAYS))[:MARKET_TILES]
    return {"as_of": shown[0]["published_at"][:10] if shown else None, "stories": [_story(r, stocks) for r in shown]}


def _market(_rows, model) -> dict:
    return build_section(model.rows("news_feed"), _stocks(model))


PAYLOADS = (Payload("market", "news", _market),)


def stock_sections(rows: list[dict], stocks: dict[str, dict], day: str) -> dict[str, dict]:
    """`{symbol: body}`: for each stock a story names, its newest 20 stories of the last 14 days. `day` is the price day the Parts join."""
    mine: dict[str, list[dict]] = {}
    for r in _newest_first(_recent(rows, STOCK_DAYS)):
        for isin in filter(None, r["isins"].split(SEP)):
            if isin in stocks:
                mine.setdefault(isin, []).append(r)
    return {stocks[i]["symbol"]: {"as_of": day, "symbol": stocks[i]["symbol"], "stories": [_story(r, stocks) for r in rs[:STOCK_STORIES]]}
            for i, rs in mine.items()}


def _stock_news(model) -> dict[str, dict]:
    rows = model.rows("news_feed")
    if not rows:
        return {}
    newest = max(_at(r) for r in rows).date()
    days = model.days("prices_raw", since=(newest - timedelta(days=STOCK_DAYS)).isoformat())
    return stock_sections(rows, _stocks(model), days[-1]) if days else {}


STOCK_SECTIONS = (StockSection("news", _stock_news),)
