import json
from datetime import datetime

from stockpilot.jobs.news import impact, weights

NOW = datetime.fromisoformat("2026-11-28T10:00:00+05:30")


class Model:
    def __init__(self, answer):
        self.answer, self.prompts = answer, []

    def ask(self, prompt):
        self.prompts.append(prompt)
        return json.dumps(self.answer)


class FakeClient:
    """The Worker's door as the news Job sees it: the items already published, read back for retention."""

    def __init__(self, published):
        self.published = published

    def _ok(self, path, body=None, method="POST"):
        assert (path, method) == ("/api/news/items", "GET")
        return {"rows": self.published}


def it(i, source, n=1, link="https://x/a"):
    return {"id": i, "title": f"t{i}", "source": source, "published_at": "2026-11-28T09:00:00+05:30", "source_count": n, "link": link}


def test_source_weights_order_the_fixtures():  # C-082-1
    items = [it("blog", "Some Blog"), it("wire", "Reuters"), it("filing", "NSE"), it("wire2", "Mint", n=3)]
    assert [i["id"] for i in weights.rank_items(items, NOW)] == ["filing", "wire2", "wire", "blog"]
    assert [weights.source_weight(s) for s in ("BSE", "PTI", "randomblog.in")] == [3, 2, 1]


def test_sector_link_has_no_direction_and_one_row_per_item_and_stock():
    m = Model([{"id": "a", "touches": [
        {"symbol": "abc", "relation": "self", "direction": "good", "size": "large", "why_en": "w", "why_bn": "ব"},
        {"symbol": "XYZ", "relation": "sector", "direction": "bad", "size": "small"}]}])
    rows, answered = impact.judge([it("a", "NSE")], m, "2026-11-28T10:00:00+05:30")
    assert answered == ["a"]
    by = {r["symbol"]: r for r in rows}
    assert by["ABC"]["direction"] == "good" and not by["ABC"]["sector_only"] and by["ABC"]["id"] == "a:ABC"
    assert by["XYZ"]["direction"] is None and by["XYZ"]["sector_only"]


def test_high_impact_items_are_read_in_full_and_bad_answers_are_skipped():
    seen = []
    m = Model([{"id": "a", "touches": []}])
    impact.judge([it("a", "NSE"), it("b", "Some Blog")], m, "t", article=lambda link: seen.append(link) or "full text")
    assert seen == ["https://x/a"] and "ARTICLE: full text" in m.prompts[0]
    assert impact.judge([it("a", "NSE")], Model("garbage"), "t") == ([], [])


def test_a_run_publishes_a_capped_number_of_items_and_a_missing_feed_is_not_a_failure(monkeypatch):
    from types import SimpleNamespace

    from stockpilot.jobs import news

    lines, sent = [], []
    ctx = SimpleNamespace(progress=SimpleNamespace(line=lambda m, *a: lines.append(m)), range=SimpleNamespace(end="2026-11-28"),
                          publish=lambda ds, rows, **kw: sent.append(rows), client=FakeClient([]))

    def fetch(url):
        return None if "livemint" in url or "nse" in url or "bse" in url else b"<rss><channel></channel></rss>"
    monkeypatch.setattr(news.nc, "parse_rss", lambda text, name: [{"title": f"story {i} {name}", "link": f"https://x/{i}", "source": name,
                                             "published_at": "2026-11-28T09:00:00+05:30"} for i in range(200)] if name == "Mint" else [])
    news.run(ctx, fetch=fetch, universe=[], now=NOW)
    assert not any("Mint failed" in m for m in lines)
    assert any("Mint has nothing" in m for m in lines)
    assert len(sent[0]) <= news.MAX_PUBLISHED


def test_only_items_naming_a_listed_stock_are_judged_and_a_missing_token_stops_the_run():
    from stockpilot.jobs.news import reaching
    from stockpilot.model.client import NoModelToken
    uni = [{"symbol": "ACME", "exchange": "NSE", "name": "Acme Industries Limited", "aliases": []}]
    items = [{**it("a", "Mint"), "title": "ACME wins a big order"}, {**it("b", "Mint"), "title": "Markets drift"}]
    got = reaching(items, uni)
    assert [g["id"] for g in got] == ["a"] and got[0]["named"] == ["ACME"]

    class NoToken:
        calls = 0

        def ask(self, prompt):
            self.calls += 1
            raise NoModelToken("no token")
    m = NoToken()
    assert impact.judge([it(str(n), "NSE") for n in range(25)], m, "t") == ([], []) and m.calls == 1


def run_publishing(published, fetched):
    """One run of the Job against a Worker that already holds `published`; what it hands to publish: (rows, parts)."""
    from types import SimpleNamespace

    from stockpilot.jobs import news

    sent = []
    ctx = SimpleNamespace(progress=SimpleNamespace(line=lambda *a: None), range=SimpleNamespace(end="2026-11-28"),
                          publish=lambda ds, rows, **kw: sent.append((ds, rows, kw.get("parts"))), client=FakeClient(published))
    news.nc.parse_rss = lambda text, name: fetched if name == "Mint" else []
    news.run(ctx, fetch=lambda url: b"<rss/>", universe=[], now=NOW)
    return sent[0]


def row(i, at, weight=2):
    return {"id": i, "link": f"https://x/{i}", "title": f"t{i}", "source": "Mint", "published_at": at, "source_count": 1, "weight": weight}


def story(i, at):
    return {"title": f"story {i}", "link": f"https://x/{i}", "source": "Mint", "published_at": at}


def test_the_part_keeps_earlier_items_for_90_days_and_drops_older_ones(monkeypatch):
    old = row("old", "2026-08-20T09:00:00+05:30")      # 100 days before NOW
    kept = row("kept", "2026-09-10T09:00:00+05:30")    # 79 days before NOW
    ds, rows, parts = run_publishing([old, kept], [story(1, "2026-11-28T09:00:00+05:30")])
    assert ds == "news_items"
    assert "kept" in {r["id"] for r in parts} and "old" not in {r["id"] for r in parts}
    assert {r["title"] for r in parts} >= {"story 1"} and len(parts) == 2
    assert {r["title"] for r in rows} == {"story 1"}  # the run's own items; the Part is the whole


def test_an_item_published_again_is_not_doubled():
    ds, rows, parts = run_publishing([row("x", "2026-11-27T09:00:00+05:30")], [])
    assert [r["id"] for r in parts] == ["x"]
