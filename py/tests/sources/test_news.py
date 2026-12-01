from pathlib import Path

from stockpilot.sources import news

FIXTURES = Path(__file__).parents[1] / "fixtures"


def test_headlines_come_back_newest_first_with_source(tmp_path):
    xml = (FIXTURES / "google_news_sbin.xml").read_bytes()
    heads = news.headlines("State Bank of India", fetch=lambda url: xml, limit=2)
    assert len(heads) == 2
    assert heads[0]["published"] >= heads[1]["published"]
    assert heads[0]["source"] == "Simply Wall St"
    assert not heads[0]["title"].endswith("- Simply Wall St")
