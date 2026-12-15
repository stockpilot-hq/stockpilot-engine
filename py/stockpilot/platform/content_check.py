"""The content check (spec #426): reads the run's own outputs in the model store, never Cloudflare, and says in plain words what
is empty. The morning run fails on any problem it returns, so a screen with nothing in it is caught before the live-site check.
Later tickets add their checks to `problems`."""
from __future__ import annotations

import re
from collections import Counter
from datetime import date, timedelta

from stockpilot.contract_generated import NO_VIEW
from .price_reader import STOCK_SERIES, one_per_day
from .publish import ModelReader, table_years
from .screens import _canonical, current_screens
from . import stock_panel
from .stock_panel import actions_by_isin, actions_of, adjust, stocks_by_isin

FIRST_FILE = "1994-11-03"  # the exchange's first daily file: a stock listed before it can have no older price
SHARD_MAX_BYTES = 3_000_000  # a stock shard past this is a slow first open: raise `stock_shards` in config/screens.json (each shard is a KV write per published run, counted by the write door)
BACKFILL_YEAR = 2006  # a store with no price file before this year (recordings, or before the backfill) has no history to check
HISTORY_SLACK_DAYS = 30  # a stock may trade a month after its listing day, or be held at its first file's edge, without failing
JUMP_LIMIT = 0.40  # an adjusted close that moves more than this in a day, with nothing to explain it, fails
JUMP_EXPLAINED_BY = ("demerger", "rights")  # an action that really moves a price; a split or bonus is adjusted away, so one that leaves a jump is a defect. A cash dividend is added back in the with-dividend series the rule reads
JUMP_SERIES = STOCK_SERIES  # the jump rule judges NSE's main-board feed only (both days): SME series and BSE groups have no corporate-actions source, and nobody trades them from here
JUMP_MAX_GAP_DAYS = 7  # a move across a longer break in a stock's prices (a trading halt, a relisting, a hole in the files) is not a daily move
RIGHTS_TICKER = re.compile(r"-RE\d*$")  # NSE's rights-entitlement tickers ("ABC-RE", "ABC-RE3"): a short-lived entitlement, not a stock
YAHOO_TABLE = "prices_yahoo"  # (isin, date, adj_close): Yahoo's adjusted closes, when a run got them; absent or empty, there is nothing to cross-check
CROSS_TOLERANCE = 0.03  # how far Yahoo's adjusted close may sit from ours, both anchored on the newest day both hold
CROSS_NAMED = 5  # stocks named in the cross-check's sentence
MIN_VERDICT_SHARE = 0.1  # the share of stocks whose call is a real verdict (not "No view yet") below which a run fails: a stock under the liquidity floor says "Too thinly traded to forecast", most stocks in a full market, so only a Forecast that scored almost nothing fails
MIN_IDEAS = 25  # the Ideas screen's candidates before the client filter (the browser shows the first 25 that are not held)


def _has_rows(node) -> bool:
    """Whether a screen body holds at least one row. A section with no day (`as_of` null) holds none, whatever else it lists."""
    if isinstance(node, dict):
        if "as_of" in node and node["as_of"] is None:
            return False
        return any(_has_rows(v) for v in node.values())
    if isinstance(node, list):
        return len(node) > 0
    return False


def empty_screens(screens: dict) -> list[str]:
    """The screens with no rows; the every-stock bundle holds a stock's line as numbers, so it is empty when it names no stock."""
    return [f"The {name} screen was published empty." for name, screen in sorted(screens.items())
            if not (bool(screen["body"].get("stocks")) if name == "bundle" else _has_rows(screen["body"]))]


def big_shards(screens: dict) -> list[str]:
    """A built stock shard is a screen a browser downloads whole: over `SHARD_MAX_BYTES` the shard count is too low (config/screens.json)."""
    sizes = {name: len(_canonical(screen["body"])) for name, screen in screens.items() if name.startswith("stock-")}
    return [f"The {name} shard is {size / 1e6:.1f} MB, over the {SHARD_MAX_BYTES // 1_000_000} MB limit." for name, size in sorted(sizes.items()) if size > SHARD_MAX_BYTES]


def few_ideas(screens: dict) -> list[str]:
    """The Ideas screen's candidates before the client takes the owner's held stocks out (#455): under `MIN_IDEAS` leaves the list short of the 25
    it shows. A screen with no ranking, no day or no candidate at all is `empty_screens`'s to report."""
    ranking = screens.get("ideas", {}).get("body", {}).get("sections", {}).get("ranking")
    top = ranking.get("top") if ranking else None
    if not top or ranking.get("as_of") is None or len(top) >= MIN_IDEAS:
        return []
    return [f"The Ideas list has {len(top)} candidates before the owner's held stocks come out, under the {MIN_IDEAS} it needs."]


LIST_SCREENS = ("today", "watchlist")  # the screens that carry the public stock list (`stock_list`), whose rows hold the call word


def _tally(verdicts) -> dict[str, int]:
    """Verdict words counted: the one counter both the shards and the list screens use."""
    return dict(Counter(verdicts))


def verdict_counts(screens: dict) -> dict[str, int]:
    """The every-stock bundle's calls counted by verdict word (`Buy`, `Watch`, ..., `No view yet`)."""
    stocks = screens.get("bundle", {}).get("body", {}).get("stocks", {})
    return _tally(row["verdict"] or NO_VIEW for row in stocks.values())  # a stock with no call counts as "No view yet", as the pane shows it


def list_verdict_counts(screens: dict) -> dict[str, int]:
    """The list screens' rows counted by verdict word; a row with no call counts as `No view yet`. Each list screen holds the same stocks, so the
    one with the most rows is counted, and a screen not built yet adds nothing."""
    counted = (
        _tally(r.get("verdict") or NO_VIEW for r in screens.get(name, {}).get("body", {}).get("sections", {}).get("stocks", {}).get("stocks", []))
        for name in LIST_SCREENS
    )
    return max(counted, key=lambda c: sum(c.values()), default={})


MIN_PANEL = 1000  # fewer stocks with a call than this and the share is not judged (recordings hold 30)


def _share(counts: dict[str, int], where: str) -> list[str]:
    total = sum(counts.values())
    real = total - counts.get(NO_VIEW, 0)
    if total and not real and total < MIN_PANEL:  # every stock says "No view yet": the forecast made no call at all (7 Dec), in a panel too small for the share rule (a big one is failed by it)
        return [f"Every one of {total} stocks says \"No view yet\"{where}: no call was made for any of them."]
    if total < MIN_PANEL or real / total >= MIN_VERDICT_SHARE:  # a recorded or young panel is too small for the share to mean anything
        return []
    kinds = ", ".join(f"{k} {n}" for k, n in sorted(counts.items()))
    return [f"Only {real} of {total} stocks ({real / total:.0%}){where} have a real verdict, under the {MIN_VERDICT_SHARE:.0%} a run needs: {kinds}."]


def few_verdicts(screens: dict) -> list[str]:
    """Under `MIN_VERDICT_SHARE` of the stocks with a call hold a real verdict, in the every-stock bundle or on the list screens (the lists read the `calls`
    history, the bundle reads the Job's own bodies, so a run can be right in one and wrong in the other): the Forecast ran on too little (a missing fit,
    a thin price file). No call at all is `empty_screens`'s to report."""
    return [*_share(verdict_counts(screens), ""), *_share(list_verdict_counts(screens), " on the lists")]


def no_tagged_events(store, today: str) -> list[str]:
    rows = ModelReader(store).rows("events", ["isins", "known_from"], since=today)
    if any(r["isins"] and r["known_from"].isoformat() == today for r in rows):
        return []
    return [f"No event today ({today}) is tagged to a stock."]


def short_history(store) -> list[str]:
    """Listed stocks whose first price is later than their listing age allows (a backfill that stopped short, a year file lost).
    Applies only to a store holding a price file from before `BACKFILL_YEAR`: a run on recordings or a store before its backfill holds none, so has no history to check."""
    if not any(y < BACKFILL_YEAR for y in table_years(store, "prices_raw")):
        return []
    reader = ModelReader(store)
    firsts = reader.table("prices_raw", ["isin", "date"]).group_by("isin").aggregate([("date", "min")])  # Arrow end to end: the table holds ~25M rows
    first = dict(zip(firsts["isin"].to_pylist(), firsts["date_min"].to_pylist()))
    floor = date.fromisoformat(FIRST_FILE)
    short = []
    for r in sorted(reader.rows("master", ["isin", "kind", "nse_symbol", "listed_on", "delisted_on"]), key=lambda r: r["nse_symbol"] or ""):
        if r["kind"] != "stock" or r["delisted_on"] or not r["listed_on"] or not r["nse_symbol"]:
            continue
        since = first.get(r["isin"])
        if since is None or since > max(r["listed_on"], floor) + timedelta(days=HISTORY_SLACK_DAYS):
            short.append((r["nse_symbol"], r["listed_on"], since))
    if not short:
        return []
    symbol, listed, since = short[0]
    return [f"{len(short)} listed stock{'s have' if len(short) > 1 else ' has'} less price history than its listing age allows, first {symbol} (listed {listed}, prices from {since or 'none'})."]


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def first_jump(symbol: str, days: list[dict], close: list[float], actions: list[dict]) -> tuple[str, float] | None:
    """(day, step) of the first adjusted daily move over `JUMP_LIMIT` that no demerger or rights issue explains, among the days the chart shows as daily
    candles (`stock_panel.DAILY_DAYS`: an older jump is history nobody decides on). A day counts only when it and the day before are NSE main-board rows
    (`JUMP_SERIES`) at most `JUMP_MAX_GAP_DAYS` apart; a rights-entitlement ticker has none. `close` is the with-dividend close, so a dividend that moves
    the price is no jump. The day an ISIN hands over to its successor under the same symbol is not judged: the new identifier carries a unit split or
    consolidation the actions feed does not list."""
    if RIGHTS_TICKER.search(symbol):
        return None
    moving = {str(a["ex_date"]) for a in actions if a["kind"] in JUMP_EXPLAINED_BY}
    for i in range(max(1, len(days) - stock_panel.DAILY_DAYS), len(days)):
        before, day = days[i - 1], days[i]
        if before["series"] not in JUMP_SERIES or day["series"] not in JUMP_SERIES or (day["date"] - before["date"]).days > JUMP_MAX_GAP_DAYS or day["isin"] != before["isin"]:
            continue
        step = close[i] / close[i - 1] - 1
        if abs(step) > JUMP_LIMIT and not any(str(before["date"]) < ex <= str(day["date"]) for ex in moving):
            return str(day["date"]), step
    return None


def price_series(store) -> list[str]:
    """The adjusted close of every stock, read as the chart reads it (`stock_panel.adjust`), held to two checks: no daily move over `JUMP_LIMIT`
    that a demerger or rights issue does not explain, and, for a stock Yahoo answered for, no day more than `CROSS_TOLERANCE` from Yahoo's
    adjusted close (against our with-dividend series when the stock paid dividends, else our split-adjusted one)."""
    reader = ModelReader(store)
    by_isin = actions_by_isin(reader)
    yahoo: dict[str, dict[str, float]] = {}
    for r in reader.rows(YAHOO_TABLE, ["isin", "date", "adj_close"]):
        yahoo.setdefault(r["isin"], {})[str(r["date"])] = r["adj_close"]
    jumps, apart = [], []
    for isin, symbol, rows in sorted(stocks_by_isin(reader), key=lambda s: s[1]):
        days = one_per_day(rows)
        actions = actions_of(rows, by_isin)
        adjusted = adjust(days, actions)
        close = [d["close"] * f for d, f in zip(days, adjusted.total or adjusted.factor)]
        found = first_jump(symbol, days, close, actions)
        if found:
            jumps.append((symbol, *found))
        theirs = yahoo.get(isin)
        if theirs:
            ours = {str(d["date"]): d["close"] * f for d, f in zip(days, adjusted.total or adjusted.factor)}
            common = sorted(set(ours) & set(theirs))
            if common:
                scale = ours[common[-1]] / theirs[common[-1]]
                off = next(((day, ours[day], theirs[day] * scale) for day in common if abs(theirs[day] * scale / ours[day] - 1) > CROSS_TOLERANCE), None)
                if off:
                    apart.append((symbol, *off))
    out = []
    if jumps:
        symbol, day, step = jumps[0]
        out.append(f"{_plural(len(jumps), 'stock has', 'stocks have')} an unexplained daily price jump over {JUMP_LIMIT:.0%}, first {symbol} on {day} ({step:+.0%}).")
    if apart:
        named = ", ".join(f"{s} (on {day} ours {a:.1f}, Yahoo's {y:.1f})" for s, day, a, y in apart[:CROSS_NAMED])
        more = f" and {len(apart) - CROSS_NAMED} more" if len(apart) > CROSS_NAMED else ""
        out.append(f"{_plural(len(apart), 'stock disagrees', 'stocks disagree')} with Yahoo's adjusted close by more than {CROSS_TOLERANCE:.0%}: {named}{more}.")
    return out


def problems(store, today: str, ran: set[str]) -> list[str]:
    """Every problem in what the run left in the model store, as plain sentences; [] when the run is good. `ran` names the Jobs this
    run ran: a check of one Job's output applies only when that Job ran, so a rerun of other Jobs is not failed for it."""
    screens = current_screens(store)
    return [*empty_screens(screens), *big_shards(screens), *(few_ideas(screens) if "forecast" in ran else []), *(few_verdicts(screens) if "forecast" in ran else []), *(no_tagged_events(store, today) if "events" in ran else []),
            *(short_history(store) if "prices_nse" in ran else []),
            *(price_series(store) if "stock_chart" in ran else [])]
