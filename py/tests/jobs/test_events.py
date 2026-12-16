"""events on the Job platform, replayed from the real recordings: 12 Google News topic feeds, 6 publisher feeds (two of which the
recorder saw refused), NSE filings (X9 JSON, one file a day) and the BSE RSS (B2). Seams: the platform's `run` (raw layer, `events`
table, `events` payload), the merge step on reports, the section builder and the pure name matcher. No network.
The recorded BSE feed names a company and a scrip code but no subject ("Company Ltd (500112)"), so none of its filings can be
classified: BSE gives no events yet and the section names it as missing. The Market news section is `news_tag`'s (test_news_tag.py)."""
import io
import re
from datetime import date

import pyarrow.parquet as pq
import pytest
from helpers import ID, REAL_ENV
from stockpilot.jobs import events
from stockpilot.events import merge
from stockpilot.jobs.events import exchange, rss, tags
from stockpilot.platform import Job, run
from stockpilot.platform.publish import publish_table, read_table
from stockpilot.platform.raw_store import RawStore
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-03"


def table(store):
    return {r["id"]: r for r in pq.read_table(io.BytesIO(store.get("model", "events.parquet"))).to_pylist()}


def news(store):
    return {i: r for i, r in table(store).items() if not r["filing_kind"]}


def filings(store):
    return {i: r for i, r in table(store).items() if r["filing_kind"]}


def by_title(store, start):
    return next(r for r in news(store).values() if r["title"].startswith(start))


@pytest.fixture(scope="module")
def few_days(real_run, tmp_path_factory):
    """The events Job over the last three recorded days only, on the master list of the recorded run: what a rule about one story or filing needs."""
    from stockpilot.jobs import master

    store = DirReleases(tmp_path_factory.mktemp("few_days"))
    publish_table(store, master.OUTPUT, read_table(real_run[0], "master"), known_from=DAY)
    [rep] = run([Job.from_module("events", events)], releases=store, env=REAL_ENV, start="2026-12-01", end=DAY)
    assert rep.ok, rep.error
    return store


# ---- the recorded run ----

def test_the_recorded_window_becomes_events_with_the_allowed_filing_subjects_only(real_run):
    store, reports = real_run
    rep = reports["events"]
    assert rep.ok, rep.error
    rows = filings(store)
    assert len(rows) == 133
    assert {r["sources"] for r in rows.values()} == {"nse"}
    kinds = sorted(r["filing_kind"] for r in rows.values())
    assert [(k, kinds.count(k)) for k in sorted(set(kinds))] == [("board_meeting", 52), ("buy_back", 1), ("management", 43), ("orders", 26), ("results", 11)]


def test_an_nse_filing_carries_its_isin_time_text_and_filing_link(few_days):
    store = few_days
    [r] = [r for r in filings(store).values() if r["title"] == "Saksoft Limited: Change in Management"]
    assert re.fullmatch(r"IN[A-Z0-9]{10}", r["isins"]) and r["filing_kind"] == "management" and r["source"] == "nse"
    assert r["published_at"] == "2026-12-03T19:12:01+05:30"
    assert r["summary"] == "Saksoft Limited has informed the Exchange about change in Management"
    assert r["url"].endswith("SAKSOFT_03122026191146_IntimationtoSEforresignationofSMPfinalsigned.pdf") and r["text_ref"] == r["url"]


def test_every_event_row_carries_known_from_the_run_day_and_an_empty_type(few_days):
    store = few_days
    rows = table(store).values()
    assert rows and {str(r["known_from"]) for r in rows} == {DAY}
    assert {r["type"] for r in rows} == {""}


def test_the_report_names_what_was_left_out_and_the_two_refused_feeds(real_run):
    _, reports = real_run
    rep = reports["events"]
    assert rep.notes["nse"] == "1875 filings, 133 kept" and rep.notes["bse"] == "11165 filings, 0 kept"
    assert rep.notes["feeds"] == "29 of 31 answered"
    gaps = [g.what.split("//")[1].split("/")[0] for g in rep.gaps]
    assert sorted(g for g in gaps if "business-standard" in g or "ndtvprofit" in g) == ["www.business-standard.com", "www.ndtvprofit.com"]


def test_every_filing_is_kept_raw_whether_or_not_its_subject_is_allowed(real_run):
    store, _ = real_run
    raw = RawStore(store)
    assert len(raw.names("raw-x9-2026")) == 28  # one file a day for the last 28 days of the window
    (name,) = raw.names("raw-b2-2026")
    assert raw.get("raw-b2-2026", name).count(b"<item>") == 11165


def test_a_publisher_story_keeps_its_link_time_source_and_thumbnail(few_days):
    store = few_days
    mint = by_title(store, "AI breakthrough rattles Bitcoin")
    assert mint["source"] == "Mint"
    assert mint["url"].startswith("https://www.livemint.com/market/stock-market-news/ai-breakthrough-rattles-bitcoin")
    assert mint["published_at"] == "2026-12-04T23:04:57+05:30"
    assert mint["thumbnail"].startswith("https://www.livemint.com/lm-img/img/2026/12/04/1600x900/logo/Bitcoin_")
    et = by_title(store, "Blackstone private credit fund redemption requests dip")
    assert et["source"] == "Economic Times" and et["thumbnail"] == "https://img.etimg.com/photo/msid-136459616,imgsize-91474.cms"
    bl = by_title(store, "BIS moves to ban Rhenium")
    assert bl["source"] == "BusinessLine" and bl["thumbnail"].startswith("https://bl-i.thgim.com/public/incoming/")


def test_a_google_story_takes_its_publisher_as_source_and_has_no_thumbnail(few_days):
    store = few_days
    r = by_title(store, "Is the middle-class being taxed unfairly?")
    assert r["source"] == "Scroll.in" and r["thumbnail"] == "" and not r["title"].endswith("Scroll.in")
    assert r["url"].startswith("https://news.google.com/rss/articles/")


def test_a_feed_that_is_months_stale_adds_no_story(few_days):
    store = few_days
    assert not [r for r in news(store).values() if r["source"] == "Moneycontrol"]  # its recorded answer is 2024's


def test_a_story_carried_by_two_feeds_is_one_event_with_two_sources(few_days):
    store = few_days
    got = list(news(store).values())
    assert len({r["id"] for r in got}) == len(got)
    many = [r for r in got if len(r["sources"].split("|")) > 1]
    assert many and all(r["source"] in r["sources"].split("|") for r in many)
    titles = [r["title"] for r in got]
    assert len(titles) == len(set(titles))


def test_every_story_is_https_with_a_time_and_only_known_stocks(few_days):
    store = few_days
    master = {r["isin"] for r in pq.read_table(io.BytesIO(store.get("model", "master.parquet"))).to_pylist()}
    for r in news(store).values():
        assert r["url"].startswith("https://") and (r["thumbnail"] == "" or r["thumbnail"].startswith("https://"))
        assert r["published_at"][:4] == "2026" and r["published_at"].endswith("+05:30")
        assert set(filter(None, r["isins"].split("|"))) <= master


def test_no_quote_page_becomes_a_story(few_days):
    store = few_days
    assert not [r["title"] for r in news(store).values() if rss.is_quote_page(r["title"])]


def test_a_rerun_over_the_same_sources_appends_no_row_and_rewrites_none(tmp_path):
    store = DirReleases(tmp_path / "rel")
    go = lambda: run([Job.from_module("events", events)], releases=store, env=REAL_ENV, start="2026-12-01", end=DAY)[0]
    assert go().ok
    first = store.get("model", "events.parquet")
    again = go()
    assert again.ok, again.error
    assert store.get("model", "events.parquet") == first


def test_the_events_screen_is_built_once_and_only_changes_when_its_content_does(tmp_path):
    from helpers import screen

    store = DirReleases(tmp_path / "rel")
    go = lambda: run([Job.from_module("events", events)], releases=store, env=REAL_ENV, start="2026-12-01", end=DAY)
    go()
    env = screen(store, "events")
    assert env["key"] == "events" and env["as_of"] == DAY and len(env["hash"]) == 64
    go()
    assert screen(store, "events")["hash"] == env["hash"]
    sec = env["body"]["sections"]["events"]
    assert sec["as_of"] == DAY and len(sec["events"]) == 92 and sec["missing_sources"] == ["bse"]
    assert [e["disclosed_at"] for e in sec["events"]] == sorted((e["disclosed_at"] for e in sec["events"]), reverse=True)
    assert set(sec["events"][0]) == {"id", "isin", "source", "kind", "headline", "summary", "url", "disclosed_at"}


def test_a_second_source_arriving_later_appends_a_revision_and_an_earlier_day_still_sees_one_source(tmp_path):
    store = DirReleases(tmp_path / "rel")
    first = merge.merge([], [report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14")])
    publish_table(store, events.OUTPUT, first, known_from="2026-12-04")
    known = read_table(store, "events")
    second = merge.merge(known, [report("Bank stocks rally after RBI hikes repo rate", "Zee Business", "09:00", day="2026-12-05")])
    publish_table(store, events.OUTPUT, second, known_from="2026-12-05")
    [then] = read_table(store, "events", as_of="2026-12-04")
    [now] = read_table(store, "events")
    assert then["sources"] == "Mint" and now["sources"] == "Mint|Zee Business" and str(now["known_from"]) == "2026-12-05"
    assert len(read_table(store, "events", history=True)) == 2


def test_a_second_source_arriving_the_same_day_replaces_that_days_row_and_does_not_fail(tmp_path):
    store = DirReleases(tmp_path / "rel")
    story = "Bank stocks rally after RBI hikes repo rate"
    publish_table(store, events.OUTPUT, merge.merge([], [report(story, "Mint", "13:14")]), known_from="2026-12-04")
    publish_table(store, events.OUTPUT, merge.merge(read_table(store, "events"), [report(story, "Zee Business", "09:00", day="2026-12-05")]), known_from="2026-12-05")
    again = merge.merge(read_table(store, "events"), [report(story, "Zee Business", "09:00", day="2026-12-05"), report(story, "Hindu", "10:00", day="2026-12-05")])
    publish_table(store, events.OUTPUT, again, known_from="2026-12-05")  # a deploy's rerun, changed content, the same IST day
    [now] = read_table(store, "events")
    assert str(now["known_from"]) == "2026-12-05" and "Hindu" in now["sources"]
    assert [str(r["known_from"]) for r in read_table(store, "events", history=True)] == ["2026-12-04", "2026-12-05"]
    [then] = read_table(store, "events", as_of="2026-12-04")
    assert then["sources"] == "Mint"


# ---- the events section ----

def filing(day, source="nse", n=0, time="10:00:00", sources=None):
    return {"id": f"{source}-{day}-{n}", "title": "h", "url": "u", "text_ref": "u", "source": source, "sources": sources or source, "isins": ID["FIXALPHA"],
            "keys": "", "published_at": f"{day}T{time}+05:30", "type": "", "filing_kind": "dividend", "summary": "s", "thumbnail": "",
            "source_kind": "filing", "region": "india"}


def test_the_section_holds_the_last_three_days_newest_first_and_at_most_300():
    rows = [filing("2026-11-17"), filing("2026-11-18"), filing("2026-11-19", "bse"), filing("2026-11-20", "nse", 1, "09:00:00"), filing("2026-11-20", "nse", 2, "11:00:00")]
    sec = events.build_section(rows)
    assert sec["as_of"] == "2026-11-20"
    assert [e["id"] for e in sec["events"]] == ["nse-2026-11-20-2", "nse-2026-11-20-1", "bse-2026-11-19-0", "nse-2026-11-18-0"]
    many = [filing("2026-11-20", "nse", i, f"{i // 60:02d}:{i % 60:02d}:00") for i in range(350)]
    assert len(events.build_section(many)["events"]) == 300


def test_a_source_with_no_filing_in_the_window_is_named_and_no_data_says_so():
    sec = events.build_section([filing("2026-11-20", "nse")])
    assert sec["missing_sources"] == ["bse"]
    empty = events.build_section([])
    assert empty["as_of"] is None and empty["events"] == [] and empty["missing_sources"] == ["nse", "bse"]


def test_a_filing_both_exchanges_gave_is_one_row_and_neither_exchange_is_missing():
    sec = events.build_section([filing("2026-11-20", "nse", sources="bse|nse")])
    assert len(sec["events"]) == 1 and sec["events"][0]["source"] == "nse" and sec["missing_sources"] == []


def test_news_is_not_in_the_events_section():
    story = {**filing("2026-11-20"), "filing_kind": "", "source": "Mint", "sources": "Mint"}
    assert events.build_section([story])["events"] == []


@pytest.mark.parametrize("subject,kind", [
    ("Outcome of Board Meeting", "board_meeting"), ("Financial Results", "results"), ("Financial Result Updates", "results"),
    ("Bagging/Receiving of orders/contracts", "orders"), ("Change in Management", "management"),
    ("Change in Directors/ Key Managerial Personnel", "management"),
    ("Analyst/Investor Meet", "analyst_meet"), ("Dividend", "dividend"), ("Buy Back", "buy_back"), ("Buyback of securities", "buy_back"),
    ("Credit Rating", None), ("Trading Window", None), ("Allotment of Securities", None), ("Committee Meeting Updates", None)])
def test_the_allow_list_maps_a_subject_to_a_kind(subject, kind):
    assert exchange.kind_of(subject) == kind


def test_nse_x9_asks_again_for_the_day_still_filling_so_a_morning_fetch_does_not_close_the_day():
    x9 = {s.name: s for s in exchange.SOURCES}["x9"]
    assert x9.fills_today and not {s.name: s for s in exchange.SOURCES}["b2"].fills_today


def test_a_bad_row_fails_the_job():
    good = filing(DAY)
    assert "isin" in events._valid([{**good, "isins": "not-an-isin"}], {})
    assert events._valid([{**good, "isins": ID["FIXALPHA"]}], {}) is None
    assert "published_at" in events._valid([{**good, "isins": ID["FIXALPHA"], "published_at": "yesterday"}], {})
    assert "https" in events._valid([{**good, "isins": ID["FIXALPHA"], "filing_kind": "", "url": "http://x"}], {})


# ---- one event or two ----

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


def report(title, source, at, isins="", thumbnail="", url=None, day="2026-12-04"):
    url = url or f"https://{source.lower()}.example/{title[:5]}"
    return {"title": title, "url": url, "text_ref": "", "source": source, "published_at": f"{day}T{at}:00+05:30", "isins": isins,
            "thumbnail": thumbnail, "summary": "", "filing_kind": "", "key": merge.key_of(source, url),
            "source_kind": "wire", "region": "india"}


def test_two_sources_reporting_one_event_become_one_event_led_by_the_publisher_with_a_picture():
    google = report("Bank stocks rally after RBI hikes repo rate", "Zee Business", "13:14", url="https://news.google.com/rss/articles/abc")
    mint = report("RBI hikes repo rate; bank stocks rally", "Mint", "13:40", thumbnail="https://img.example/m.jpg")
    [event] = merge.merge([], [google, mint])
    assert event["source"] == "Mint" and event["thumbnail"] == "https://img.example/m.jpg" and event["url"] == mint["url"]
    assert event["sources"] == "Mint|Zee Business" and event["published_at"] == "2026-12-04T13:14:00+05:30"
    assert event["id"] == merge.event_id(google), "an event keeps the id of its first report"


def filed(source, key, at="16:00", title="Alfa Motors: Outcome of Board Meeting"):
    return {**report(title, source, at, isins="ISIN-A", url=f"https://{source}.example/{key}.pdf"), "filing_kind": "board_meeting", "key": merge.key_of(source, key), "source_kind": "filing"}


def test_a_filing_two_exchanges_gave_is_one_event_with_both_sources():
    [event] = merge.merge([], [filed("bse", "9", "16:05"), filed("nse", "1")])
    assert event["sources"] == "bse|nse" and event["filing_kind"] == "board_meeting" and len(event["keys"].split("|")) == 2


def test_three_documents_one_exchange_filed_together_are_three_events():
    merged = merge.merge([], [filed("nse", "1"), filed("nse", "2"), filed("nse", "3")])
    assert len(merged) == 3 and len({e["id"] for e in merged}) == 3


def test_a_filing_seen_again_on_the_next_run_is_not_added_twice():
    known = merge.merge([], [filed("nse", "1"), filed("nse", "2"), filed("bse", "9", "16:05")])
    assert len(known) == 2
    assert merge.merge(known, [filed("nse", "1"), filed("nse", "2"), filed("bse", "9", "16:05")]) == known


def test_an_event_seen_again_on_the_next_run_stays_one_event_and_does_not_count_its_source_twice():
    first = report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14")
    known = merge.merge([], [first])
    assert merge.merge(known, [dict(first)]) == known


def test_a_report_that_arrives_later_revises_the_event_it_joins():
    first = report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14")
    known = merge.merge([], [first])
    [event] = merge.merge(known, [report("Bank stocks rally after RBI hikes the repo rate", "Zee Business", "14:00", url="https://news.google.com/rss/articles/x")])
    assert event["id"] == known[0]["id"] and event["sources"] == "Mint|Zee Business" and event["url"] == first["url"]


def test_titles_from_one_template_that_name_different_stocks_are_different_events():
    a = report("Alfa Share Price Highlights: Alfa Stock Price History", "Economic Times", "10:02", isins="ISIN-A")
    b = report("Beta Share Price Highlights: Beta Stock Price History", "Economic Times", "10:02", isins="ISIN-B")
    assert len(merge.merge([], [a, b])) == 2


def test_reports_more_than_two_days_apart_are_different_events_with_different_ids():
    a = report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14")
    b = report("Bank stocks rally after RBI hikes repo rate", "Zee Business", "13:14", day="2026-12-07")
    merged = merge.merge([], [a, b])
    assert len(merged) == 2 and len({e["id"] for e in merged}) == 2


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


# ---- source kind and region (v4.1 #444) ----

def test_an_event_told_by_a_blog_and_a_wire_is_a_wire_and_one_told_in_india_and_abroad_is_indian():
    blog = {**report("Fed signals rate cut as inflation cools", "Some Blog", "10:00"), "source_kind": "blog", "region": "world"}
    wire = {**report("Fed signals rate cut as inflation cools", "Reuters", "11:00"), "source_kind": "wire", "region": "world"}
    desk = {**report("Fed signals a rate cut as inflation cools", "Mint", "12:00"), "region": "india"}
    [one] = merge.merge([], [blog, wire])
    assert (one["source_kind"], one["region"]) == ("wire", "world")
    [two] = merge.merge([], [blog, wire, desk])
    assert (two["source_kind"], two["region"]) == ("wire", "india")


def test_a_filing_event_stays_a_filing_when_a_story_joins_it():
    story = {**report("Alfa Motors: Outcome of Board Meeting", "Mint", "16:30", isins="ISIN-A"), "source_kind": "wire"}
    [event] = merge.merge([], [filed("nse", "1"), story])
    assert event["source_kind"] == "filing"


def test_world_stories_and_filings_carry_their_source_kind_and_region(few_days):
    store = few_days
    assert {r["source_kind"] for r in filings(store).values()} == {"filing"} and {r["region"] for r in filings(store).values()} == {"india"}
    mint = by_title(store, "AI breakthrough rattles Bitcoin")
    assert (mint["source_kind"], mint["region"]) == ("wire", "india")
    china = by_title(store, "China factory output slows")
    assert (china["source_kind"], china["region"]) == ("wire", "world") and china["sources"] == "BBC News|The Wall Street Journal"
    assert china["thumbnail"] == "https://ichef.bbci.co.uk/news/240/cpsprodpb/china.jpg"
    ftse = by_title(store, "FTSE 100 closes at record high")
    assert (ftse["source"], ftse["region"]) == ("The Times", "world") and ftse["published_at"] == "2026-12-04T22:05:00+05:30"


def test_a_story_two_world_sources_told_is_one_event_and_a_blog_joined_by_a_wire_is_a_wire(few_days):
    store = few_days
    fed = by_title(store, "Fed holds rates steady")
    assert fed["sources"] == "CNBC|Reuters" and fed["source"] == "CNBC" and fed["source_kind"] == "wire"
    oil = by_title(store, "Oil slips as OPEC+")
    assert oil["sources"] == "CNBC|Markets Daily Blog" and oil["source_kind"] == "wire"
    assert len([r for r in news(store).values() if r["title"].startswith("US payrolls beat forecasts")]) == 1


def test_a_story_only_a_blog_told_is_a_blog():
    [event] = merge.merge([], [{**report("Gold edges up on a softer dollar", "Markets Daily Blog", "10:00"), "source_kind": "blog", "region": "world"}])
    assert event["source_kind"] == "blog"


def test_only_stories_that_can_touch_a_stock_go_to_haiku(few_days):
    store = few_days
    infy = by_title(store, "Infosys wins $1.5 billion")
    assert infy["region"] == "world" and infy["isins"] and events.for_haiku(infy)
    assert not events.for_haiku(by_title(store, "Oil slips as OPEC+"))
    assert events.for_haiku(by_title(store, "AI breakthrough rattles Bitcoin"))  # an Indian story always goes
    assert not events.for_haiku(next(iter(filings(store).values())))


def test_the_report_counts_what_was_fetched_against_what_goes_to_haiku(real_run):
    _, reports = real_run
    notes = reports["events"].notes
    assert notes["feeds"] == "29 of 31 answered"
    fetched, merged, sent = (int(x) for x in re.fullmatch(r"(\d+) stories fetched, (\d+) after merging duplicates, (\d+) sent to Haiku", notes["haiku"]).groups())
    assert sent < merged < fetched


def test_an_event_older_than_ninety_days_stays_in_the_table_after_a_run(tmp_path):
    store = DirReleases(tmp_path / "rel")
    bare = {"source_kind": None, "region": None}  # rows from before the table had these columns
    old = {**merge.merge([], [report("Bank stocks rally after RBI hikes repo rate", "Mint", "13:14", day="2026-06-01")])[0], **bare}
    recent = {**merge.merge([], [report("Metal stocks slip on weak China data", "Mint", "09:14", day="2026-12-03")])[0], **bare}
    publish_table(store, events.OUTPUT, [old, recent], known_from="2026-12-02")
    assert run([Job.from_module("events", events)], releases=store, env=REAL_ENV, start="2026-12-01", end=DAY)[0].ok
    kept = {r["id"]: r for r in read_table(store, "events")}
    assert old["id"] in kept, "nothing already in the table is trimmed"
    assert (kept[recent["id"]]["source_kind"], kept[recent["id"]]["region"]) == ("wire", "india"), "a recent row takes the new columns"


# ---- the stock's own announcements (#442) ----

def test_a_stock_gets_its_own_filings_newest_first_at_most_ten_with_the_day_of_the_newest():
    rows = [filing(f"2026-11-{d:02d}", "nse", d) for d in range(1, 13)]
    bodies = events.filings_of(rows, {ID["FIXALPHA"]: "ALPHA"})
    body = bodies["ALPHA"]
    assert body["symbol"] == "ALPHA" and body["as_of"] == "2026-11-12"
    assert [f["id"] for f in body["filings"]][:2] == ["nse-2026-11-12-12", "nse-2026-11-11-11"] and len(body["filings"]) == 10
    assert set(body["filings"][0]) == {"id", "kind", "headline", "url", "disclosed_at", "source"}


def test_news_and_unplaced_filings_make_no_filings_section():
    story = {**filing("2026-11-20"), "filing_kind": "", "source": "Mint", "sources": "Mint"}
    assert events.filings_of([story], {ID["FIXALPHA"]: "ALPHA"}) == {}
    assert events.filings_of([filing("2026-11-20")], {}) == {}


def test_the_run_puts_each_stocks_own_filings_in_its_shard_and_they_fit_the_contract(real_run):
    import json

    from stockpilot.io.schemas import validate_section
    from stockpilot.platform.screens import STOCK_SHARDS, _shard_file, stock_shard
    store, _ = real_run
    placed = {}
    for n in range(STOCK_SHARDS):
        raw = store.get("model", _shard_file(n))
        for symbol, entry in (json.loads(raw) if raw else {}).items():
            if "filings" in entry:
                placed[symbol] = entry["filings"]
                assert stock_shard(symbol) == n
    assert placed, "the recorded window has filings for listed stocks"
    for symbol, body in placed.items():
        validate_section("stock", "filings", body)
        assert body["symbol"] == symbol and len(body["filings"]) <= events.FILINGS_SHOWN
        times = [f["disclosed_at"] for f in body["filings"]]
        assert times == sorted(times, reverse=True) and body["as_of"] == times[0][:10]


def test_a_stocks_filings_come_from_either_exchange_and_the_one_filing_is_not_listed_twice():
    rows = [filing("2026-11-20", "nse", 1), filing("2026-11-21", "bse", 2), filing("2026-11-22", "nse", 3, sources="nse|bse")]
    ids = [f["id"] for f in events.filings_of(rows, {ID["FIXALPHA"]: "ALPHA"})["ALPHA"]["filings"]]
    assert ids == ["nse-2026-11-22-3", "bse-2026-11-21-2", "nse-2026-11-20-1"]


# ---- one feed that is no feed ----

def test_a_feed_that_is_not_xml_is_a_changed_source_not_a_failed_job():
    from types import SimpleNamespace

    from stockpilot.jobs.events import news
    good = b'<rss><channel><item><title>Markets close higher</title><link>https://www.livemint.com/a</link><pubDate>Tue, 15 Dec 2026 10:00:00 +0530</pubDate></item></channel></rss>'
    raw = {"mint": [SimpleNamespace(body=good)], "bs": [SimpleNamespace(body=b"<rss><channel><item>")]}
    assert [r["title"] for r in news.reports(raw, {})] == ["Markets close higher"]
    [(system, what)] = news.changed(raw).items()
    assert system == "news_feeds" and what.startswith("bs: news feed: not XML")
    assert events.also([], raw, {}).changed == news.changed(raw)
