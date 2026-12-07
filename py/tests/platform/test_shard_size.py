"""Every stock shard stays well under the content check's limit as the history grows (spec #426, #415). Seams: `chart_of` (what one
stock's chart weighs at any age) and `stock_shard` (which shard a stock lands in). The panel is synthetic but shaped like the model store
after the full price backfill: about 5,900 stocks, a third of them listed in the last three years, the oldest 30 years deep.
The chart is 98% of a shard, so a shard's size is the sum of its stocks' charts plus an allowance for their other sections."""
import json
import math
import random
import zlib
from datetime import date, timedelta

from stockpilot.jobs import stock_chart
from stockpilot.platform import screens
from stockpilot.platform.content_check import SHARD_MAX_BYTES

NEWEST = date(2026, 12, 7)
HEADROOM = 0.70  # the largest shard may use this share of the limit: the rest is for later sections and for stocks listing. Every shard is a KV write per publish, so the count is kept low (192) instead of the share lower
OTHER_SECTIONS_BYTES = 8_000  # a stock's other sections, an estimate: filings (10), promoters (8 quarters), valuation, view, call, rank, news and results
# Stocks by the year of their first price on the exchange's files, as the model release held them: 2013 is the archive's start, so those
# stocks (2,749) are older than it shows; the backfill to 1994 spreads them 14 to 32 years back.
LISTED_IN = {2014: 141, 2015: 163, 2016: 204, 2017: 229, 2018: 215, 2019: 107, 2020: 88, 2021: 161, 2022: 209, 2023: 303, 2024: 417, 2025: 489, 2026: 443}
OLDEST = 2749


def panel_ages() -> list[float]:
    rnd = random.Random(7)
    ages = [NEWEST.year + 0.9 - year - rnd.random() for year, n in LISTED_IN.items() for _ in range(n)]
    return ages + [rnd.uniform(14, 32) for _ in range(OLDEST)]


def rows_of(years: int) -> list[dict]:
    rnd = random.Random(years)
    days = [d for i in range(int(years * 365.25)) if (d := NEWEST - timedelta(days=int(years * 365.25) - 1 - i)).weekday() < 5]
    price, rows = 300.0, []
    for d in days:
        prev, price = price, max(1.0, price * math.exp(rnd.gauss(0.0004, 0.02)))
        o = prev * (1 + rnd.gauss(0, 0.005))
        rows.append({"date": d, "symbol": "X", "series": "EQ", "isin": "I", "open": round(o, 2), "high": round(max(o, price) * (1 + abs(rnd.gauss(0, 0.006))), 2),
                     "low": round(min(o, price) * (1 - abs(rnd.gauss(0, 0.006))), 2), "close": round(price, 2), "prev_close": round(prev, 2),
                     "volume": int(math.exp(rnd.gauss(11, 1.2))), "turnover": 1.0})
    return rows


def index_of(rows: list[dict], base: float) -> dict[str, float]:
    rnd, level, out = random.Random(1), base, {}
    for r in rows:
        level *= math.exp(rnd.gauss(0.0004, 0.01))
        out[str(r["date"])] = round(level, 2)
    return out


def chart_bytes(years: int) -> int:
    """What one stock listed `years` ago weighs in a shard: its chart with both index columns filled for the whole history (the worst case)."""
    rows = rows_of(years)
    chart = stock_chart.chart_of(rows, nifty=index_of(rows, 1000.0), sector=index_of(rows, 800.0))
    return len(json.dumps({"symbol": "X", "as_of": chart["d"][-1], **chart}, separators=(",", ":"), ensure_ascii=False))


def shard_sizes(salt: str) -> dict[int, int]:
    by_age = {y: chart_bytes(y) for y in range(1, 33)}
    sizes: dict[int, int] = {}
    for i, age in enumerate(panel_ages()):
        shard = zlib.crc32(f"{salt}{i}".encode()) % screens.STOCK_SHARDS
        sizes[shard] = sizes.get(shard, 0) + by_age[max(1, round(age))] + OTHER_SECTIONS_BYTES
    return sizes


def test_the_largest_shard_of_a_full_history_panel_uses_at_most_seventy_percent_of_the_limit():
    worst = max(max(shard_sizes(salt).values()) for salt in ("a", "b", "c", "d"))  # four draws of which symbols meet in a shard
    assert worst <= HEADROOM * SHARD_MAX_BYTES, f"the largest shard is {worst / 1e6:.2f} MB of the {SHARD_MAX_BYTES / 1e6:.0f} MB limit"


def test_a_chart_is_bounded_whatever_the_age_of_the_stock():
    assert len(stock_chart.chart_of(rows_of(32))["d"]) < 800
    assert chart_bytes(32) < 2 * chart_bytes(10)


def test_the_whole_life_stays_on_the_chart_as_monthly_candles_before_the_weekly_stretch():
    rows = rows_of(20)
    chart = stock_chart.chart_of(rows, daily_days=100, weekly_days=100)
    daily = chart["d"][-100:]
    weekly = [d for d in chart["d"][:-100] if d >= str(rows[-200]["date"])]
    monthly = chart["d"][: -100 - len(weekly)]
    assert len({d[:7] for d in monthly}) == len(monthly) > 150, "one candle per month before the weekly stretch"
    assert len({stock_chart.iso_week(d) for d in weekly}) == len(weekly) and 19 <= len(weekly) <= 22, "one candle per week in the weekly stretch"
    assert daily == [str(r["date"]) for r in rows[-100:]]
    assert chart["d"][0][:7] == str(rows[0]["date"])[:7], "the first month of the history is the first candle"
    first_month = [r for r in rows if str(r["date"])[:7] == chart["d"][0][:7]]
    assert chart["v"][0] == sum(r["volume"] for r in first_month)
    assert chart["h"][0] == max(r["high"] for r in first_month) and chart["l"][0] == min(r["low"] for r in first_month)
    assert chart["o"][0] == first_month[0]["open"] and chart["c"][0] == first_month[-1]["close"]
