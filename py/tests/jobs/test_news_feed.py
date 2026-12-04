"""news_feed on the Job platform, replayed from the real recordings: 12 Google News topic feeds and 6 publisher feeds, some of
which the recorder saw refused (Business Standard, NDTV Profit). Seams: the platform's `run` (raw layer, `news_feed` table,
`market.news` section, the per-stock `news` Parts) and the pure tagger. No network.
Tags here are symbol and name matches against the master list; Haiku tagging comes with #386."""
import io
import shutil
from datetime import date

import pyarrow.parquet as pq
import pytest
from helpers import REAL_ENV, REAL_START
from stockpilot.jobs import news_feed
from stockpilot.jobs.news_feed import rss, tags
from stockpilot.platform import Job, run
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-03"


class Sink:
    def __init__(self):
        self.screens: list[tuple[str, dict]] = []
        self.stock: list[tuple[str, dict]] = []

    def publish(self, key, envelope):
        self.screens.append((key, envelope))

    def publish_stock(self, as_of, parts):
        self.stock.append((as_of, parts))


@pytest.fixture(scope="module")
def ran(real_run, tmp_path_factory):
    """news_feed run once on a copy of the real run's store (it holds the prices and the master list the Job reads)."""
    src, _ = real_run
    dst = tmp_path_factory.mktemp("news_run")
    shutil.copytree(src.root, dst, dirs_exist_ok=True)
    store, sink = DirReleases(dst), Sink()
    reports = run([Job.from_module("news_feed", news_feed)], releases=store, env=REAL_ENV, start=REAL_START, end=DAY, payload_sink=sink)
    return store, sink, reports[0]


def rows(store):
    return {r["id"]: r for r in pq.read_table(io.BytesIO(store.get("model", "news_feed.parquet"))).to_pylist()}


def by_title(store, start):
    return next(r for r in rows(store).values() if r["title"].startswith(start))


def test_the_run_reads_every_recorded_feed_and_names_the_two_refused(ran):
    _, _, rep = ran
    assert rep.ok, rep.error
    assert rep.coverage == pytest.approx(16 / 18)
    assert sorted(g.what.split("//")[1].split("/")[0] for g in rep.gaps) == ["www.business-standard.com", "www.ndtvprofit.com"]


def test_a_publisher_story_keeps_its_link_time_source_and_thumbnail(ran):
    store, _, _ = ran
    mint = by_title(store, "AI breakthrough rattles Bitcoin")
    assert mint["source"] == "Mint"
    assert mint["link"].startswith("https://www.livemint.com/market/stock-market-news/ai-breakthrough-rattles-bitcoin")
    assert mint["published_at"] == "2026-12-04T23:04:57+05:30"
    assert mint["thumbnail"].startswith("https://www.livemint.com/lm-img/img/2026/12/04/1600x900/logo/Bitcoin_")
    et = by_title(store, "Blackstone private credit fund redemption requests dip")
    assert et["source"] == "Economic Times" and et["thumbnail"] == "https://img.etimg.com/photo/msid-136459616,imgsize-91474.cms"
    bl = by_title(store, "BIS moves to ban Rhenium")
    assert bl["source"] == "BusinessLine" and bl["thumbnail"].startswith("https://bl-i.thgim.com/public/incoming/")


def test_a_google_story_takes_its_publisher_as_source_and_has_no_thumbnail(ran):
    store, _, _ = ran
    r = by_title(store, "Is the middle-class being taxed unfairly?")
    assert r["source"] == "Scroll.in" and r["thumbnail"] == "" and not r["title"].endswith("Scroll.in")
    assert r["link"].startswith("https://news.google.com/rss/articles/")


def test_a_feed_that_is_months_stale_adds_no_story(ran):
    store, _, _ = ran
    assert not [r for r in rows(store).values() if r["source"] == "Moneycontrol"]  # its recorded answer is 2024's


def test_one_event_reported_by_several_sources_is_one_story_that_counts_them(ran):
    store, _, _ = ran
    got = list(rows(store).values())
    assert len({r["id"] for r in got}) == len(got)
    many = [r for r in got if len(r["sources"].split("|")) > 1]
    assert many and all(r["source"] in r["sources"].split("|") for r in many)
    titles = [r["title"] for r in got]
    assert len(titles) == len(set(titles))


def test_every_story_is_https_with_a_time_and_only_known_stocks(ran):
    store, _, _ = ran
    master = {r["isin"] for r in pq.read_table(io.BytesIO(store.get("model", "master.parquet"))).to_pylist()}
    for r in rows(store).values():
        assert r["link"].startswith("https://") and (r["thumbnail"] == "" or r["thumbnail"].startswith("https://"))
        assert r["published_at"][:4] == "2026" and r["published_at"].endswith("+05:30")
        assert set(filter(None, r["isins"].split("|"))) <= master


def test_the_market_section_holds_the_newest_tiles_with_the_stocks_each_story_names(ran):
    _, sink, _ = ran
    [(_, env)] = [s for s in sink.screens if s[0] == "market"]
    sec = env["body"]["sections"]["news"]
    assert sec["as_of"] == "2026-12-04" and 0 < len(sec["stories"]) <= 100
    stamps = [s["published_at"] for s in sec["stories"]]
    assert stamps == sorted(stamps, reverse=True)
    assert set(sec["stories"][0]) == {"id", "title", "link", "source", "source_count", "published_at", "thumbnail", "stocks"}
    assert any(s["thumbnail"] for s in sec["stories"]) and any(s["stocks"] for s in sec["stories"])
    assert all(set(x) == {"symbol", "name"} for s in sec["stories"] for x in s["stocks"])


def test_a_stocks_news_part_holds_only_stories_that_name_it(ran):
    _, sink, _ = ran
    [(as_of, parts)] = sink.stock
    assert as_of == DAY, "the Parts join the price day's run, not the news day's"
    assert parts and all(name.endswith(".news") for name in parts)
    market = {s["id"]: s for s in next(e for k, e in sink.screens if k == "market")["body"]["sections"]["news"]["stories"]}
    for part in parts.values():
        body = part["body"]
        assert body["as_of"] == DAY and part["section"] == "news" and 0 < len(body["stories"]) <= 20
        assert all(any(x["symbol"] == body["symbol"] for x in s["stocks"]) for s in body["stories"])
        for s in body["stories"]:
            if s["id"] in market:
                assert market[s["id"]]["title"] == s["title"]


def test_the_sections_are_sent_once_and_only_when_they_changed(ran):
    store, _, _ = ran
    again = Sink()
    run([Job.from_module("news_feed", news_feed)], releases=store, env=REAL_ENV, start=REAL_START, end=DAY, payload_sink=again)
    assert again.screens == []


def test_the_stock_parts_stay_inside_the_daily_budget_line(ran):
    import json
    from pathlib import Path

    _, sink, rep = ran
    budget = json.loads((Path(__file__).resolve().parents[3] / "config" / "daily-budget.json").read_text())
    [(_, parts)] = sink.stock
    assert rep.payloads_sent - len(parts) == 1  # the market payload: its Part and the run record are the Job's own line
    assert budget["jobs"]["news_feed"]["rows_written"] >= 2
    assert len(parts) + 1 <= budget["jobs"]["stock payloads"]["rows_written"] - 7800


# ---- the tagger ----

UNIVERSE = tags.universe([
    {"isin": "ISIN-A", "nse_symbol": "ALFA", "name": "Alfa Motors Limited", "series": "EQ", "kind": "stock", "delisted_on": None, "name_variants": []},
    {"isin": "ISIN-B", "nse_symbol": "BETA", "name": "Beta Bank Limited", "series": "EQ", "kind": "stock", "delisted_on": None, "name_variants": ["BETA BANK LTD."]},
    {"isin": "ISIN-C", "nse_symbol": "BSE", "name": "BSE Limited", "series": "EQ", "kind": "stock", "delisted_on": None, "name_variants": []},
    {"isin": "ISIN-D", "nse_symbol": "GAMMA", "name": "Gamma Limited", "series": "SM", "kind": "stock", "delisted_on": None, "name_variants": []},
    {"isin": "ISIN-E", "nse_symbol": "OLDCO", "name": "Old Company Limited", "series": "EQ", "kind": "stock", "delisted_on": date(2025, 1, 1), "name_variants": []},
    {"isin": "ISIN-F", "nse_symbol": "FUNDX", "name": "Fund X Growth", "series": None, "kind": "fund", "delisted_on": None, "name_variants": []},
])


@pytest.mark.parametrize("title,expected", [
    ("Alfa Motors posts record sales in November", ["ISIN-A"]),
    ("Brokerages upbeat on BETA after results", ["ISIN-B"]),
    ("Beta Bank, Alfa Motors lead the Nifty gainers", ["ISIN-A", "ISIN-B"]),
    ("Sensex ends flat as BSE volumes rise", []),            # the exchange's own name is not the stock
    ("Alfa Motorsports league starts", []),                   # a name is matched as whole words
    ("Gamma Limited wins an order", []),                      # SME board stocks are not tagged
    ("Old Company Limited delisted last year", []),           # a stock that left the exchange is not tagged
    ("Fund X Growth beats its peers", []),                    # funds are not stocks
    ("alfa motors in the news", ["ISIN-A"]),
    ("", []),
])
def test_a_headline_tags_the_listed_stocks_it_names_by_symbol_or_name(title, expected):
    assert tags.match(title, UNIVERSE) == expected


# ---- one event or two ----

def report(title, source, at, isins="", thumbnail="", link=None):
    return {"id": "x" + title[:3], "title": title, "link": link or f"https://{source.lower()}.example/{title[:5]}", "source": source, "sources": source,
            "published_at": f"2026-12-04T{at}:00+05:30", "thumbnail": thumbnail, "isins": isins}


def test_two_sources_reporting_one_event_become_one_story_led_by_the_publisher_with_a_picture():
    google = report("Bank stocks rally after RBI hikes repo rate", "Zee Business", "13:14", link="https://news.google.com/rss/articles/abc")
    mint = report("RBI hikes repo rate; bank stocks rally", "Mint", "13:40", thumbnail="https://img.example/m.jpg")
    [story] = news_feed.group([], [google, mint])
    assert story["source"] == "Mint" and story["thumbnail"] == "https://img.example/m.jpg" and story["link"] == mint["link"]
    assert story["sources"] == "Mint|Zee Business" and story["published_at"] == "2026-12-04T13:14:00+05:30"
    assert story["id"] == google["id"], "a story keeps the id of its first report"


def test_a_story_seen_again_on_the_next_run_stays_one_story_and_does_not_count_its_source_twice():
    first = report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14")
    known = news_feed.group([], [first])
    assert news_feed.group(known, [dict(first)]) == known


def test_titles_from_one_template_that_name_different_stocks_are_different_stories():
    a = report("Alfa Share Price Highlights: Alfa Stock Price History", "Economic Times", "10:02", isins="ISIN-A")
    b = report("Beta Share Price Highlights: Beta Stock Price History", "Economic Times", "10:02", isins="ISIN-B")
    assert len(news_feed.group([], [a, b])) == 2


def test_reports_more_than_two_days_apart_are_different_stories():
    a = report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14")
    b = {**a, "published_at": "2026-12-07T13:14:00+05:30", "source": "Zee Business", "sources": "Zee Business"}
    assert len(news_feed.group([], [a, b])) == 2


# ---- a quote page is not a story ----

@pytest.mark.parametrize("title,page", [
    ("Apollo Hospital Share Price Highlights: Apollo Hospital Stock Price History", True),
    ("ITC Share Price", True),
    ("Apollo Hospitals Share Price - Live NSE: APOLLOHOSP Stock Price & Chart", True),
    ("HDFC Bank Limited (HDB) Stock Price, News, Quote & History", True),
    ("Why Tata Motors share price jumped 5% today", False),
    ("Stocks to watch: Infosys share price may react to the order win", False),
    ("RBI hikes repo rate by 50 bps", False),
])
def test_a_stock_quote_page_is_told_from_a_headline(title, page):
    assert rss.is_quote_page(title) is page


def test_no_quote_page_becomes_a_story(ran):
    store, _, _ = ran
    assert not [r["title"] for r in rows(store).values() if rss.is_quote_page(r["title"])]
    assert not [r for r in rows(store).values() if "Share Price Highlights" in r["title"]]
