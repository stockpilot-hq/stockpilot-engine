"""One stock's company figures, worked out from what the engine already holds (#535): the filed quarters (`results`), the closes, highs and lows
(`prices_raw`), the splits and dividends (`corporate_actions`), the promoter holding (`shareholding`) and the master list's industry. No outside
call: Yahoo answers HTTP 429 to GitHub runners (docs/research/company-figures-from-filings.md), and these figures are in the exchange filings.

`compute` returns {figure: (number, text, as-of day)}. A figure the inputs cannot give is left out, never guessed, and a figure that would mix
share counts is left out too: a split or bonus after the oldest of the four quarters puts earnings per share and the close on different share
counts (the same rule as the valuation's own history, `valuation.py`). Money is rupees (the table keeps market value in rupees, as `numbers` reads it)."""
from datetime import date, timedelta

from stockpilot.jobs.results.section import four_in_a_row

CRORE = 1e7
WEEK52_DAYS = 365
MIN_RANGE_DAYS = 20  # priced days a 52-week range needs
YEAR = timedelta(days=365)

Figure = tuple[float | None, str | None, date]


def _day(d) -> date:
    return d if isinstance(d, date) else date.fromisoformat(str(d))


def _newest(quarters: list[dict], *names: str) -> dict | None:
    """The newest quarter that has every one of `names` (a balance sheet comes in half-yearly filings; the share capital in every one)."""
    have = [q for q in quarters if all(q.get(n) is not None for n in names)]
    return max(have, key=lambda q: _day(q["period_end"]), default=None)


def _shares(q: dict) -> float | None:
    return q["paid_up_cr"] * CRORE / q["face_value"] if q["face_value"] and q["face_value"] > 0 and q["paid_up_cr"] > 0 else None


def compute(quarters: list[dict], days: list[dict], factors: list[float], split_days: list[date], dividends: list[tuple[date, float]],
            promoter: tuple[float, date] | None, sector: str | None) -> dict[str, Figure]:
    """`days` are the stock's priced days oldest first (`date`, `close`, `high`, `low`, unadjusted), `factors` the split and bonus adjustment of each
    (today's share count; 1.0 after the last action), `split_days` the ex-dates of its splits and bonuses, `dividends` (ex-date, cash per share)."""
    out: dict[str, Figure] = {}
    newest_quarters = sorted(quarters, key=lambda q: str(q["period_end"]), reverse=True)
    four = four_in_a_row(newest_quarters)
    today = _day(days[-1]["date"]) if days else None
    close = days[-1]["close"] if days else None
    splits = [_day(d) for d in split_days]

    def after(day) -> bool:
        return any(ex > _day(day) for ex in splits)

    if four:
        filed = max(_day(q["filed_on"]) for q in four)
        if not after(four[-1]["period_end"]):  # four[-1] is the oldest of the four (newest first)
            eps = round(sum(q["eps"] for q in four), 2)
            out["eps"] = (eps, None, filed)
            if close and eps > 0:
                out["pe"] = (round(close / eps, 2), None, today)
        revenue = sum(q["revenue_cr"] for q in four if q["revenue_cr"] is not None)
        if all(q["revenue_cr"] is not None and q["profit_cr"] is not None for q in four) and revenue > 0:
            out["profit_margin"] = (round(sum(q["profit_cr"] for q in four) / revenue * 100, 2), None, filed)
            if all(q["expenses_cr"] is not None and q["finance_costs_cr"] is not None for q in four):
                spent = sum(q["expenses_cr"] - q["finance_costs_cr"] for q in four)
                out["operating_margin"] = (round((revenue - spent) / revenue * 100, 2), None, filed)

    if (row := _newest(quarters, "paid_up_cr", "face_value")) and (shares := _shares(row)) and close and not after(row["period_end"]):
        out["market_cap"] = (round(close * shares, 0), None, today)
    if (row := _newest(quarters, "paid_up_cr", "face_value", "equity_cr")) and (shares := _shares(row)) and row["equity_cr"] > 0:
        if not after(row["period_end"]):  # the shares counted are today's
            book = row["equity_cr"] * CRORE / shares
            out["book_value"] = (round(book, 2), None, _day(row["filed_on"]))
            if close:
                out["pb"] = (round(close / book, 2), None, today)
    if (row := _newest(quarters, "equity_cr", "borrowings_cr")) and row["equity_cr"] > 0:
        out["debt_to_equity"] = (round(row["borrowings_cr"] / row["equity_cr"] * 100, 1), None, _day(row["filed_on"]))

    if today:
        floor = today - timedelta(days=WEEK52_DAYS)
        year = [(d, f) for d, f in zip(days, factors) if _day(d["date"]) > floor]
        if len(year) >= MIN_RANGE_DAYS:
            out["week52_high"] = (round(max(d["high"] * f for d, f in year), 2), None, today)
            out["week52_low"] = (round(min(d["low"] * f for d, f in year), 2), None, today)
        paid = [cash for ex, cash in dividends if today - YEAR < _day(ex) <= today]
        if paid:
            out["dividend"] = (round(sum(paid), 2), None, today)
            if close and not after(today - YEAR):  # a split in the year puts the dividends and the close on different share counts
                out["dividend_yield"] = (round(sum(paid) / close * 100, 2), None, today)
    if promoter:
        out["insider_pct"] = (promoter[0], None, _day(promoter[1]))
    if sector and (today or newest_quarters):
        out["sector"] = (None, sector, today or _day(newest_quarters[0]["filed_on"]))
    return out
