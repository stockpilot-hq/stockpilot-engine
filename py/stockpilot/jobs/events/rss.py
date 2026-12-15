"""Telling a stock's quote page from a story: a feed lists some of them among its stories. Reading a feed is the news-feeds adapter's (`sources/news_feeds.py`)."""
import re

# A stock's quote page, listed by a feed as if it were a story: "X Share Price Highlights: X Stock Price History", "X Share Price",
# "X Share Price - Live NSE: ...", "X (X.NS) stock price, news, quote and history". A headline that merely says "share price" is news.
QUOTE_PAGE = re.compile(r"share price highlights:|\bshare price$|share price - live|\bstock price,? (news, )?quote", re.IGNORECASE)


def is_quote_page(title: str) -> bool:
    return QUOTE_PAGE.search(title) is not None
