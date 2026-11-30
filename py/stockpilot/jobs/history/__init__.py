"""The history Job. Subject `history` (or `all`): append the newest trading days' prices for every stock. Subject a symbol: load that
one stock's whole history (the load Job the stock page starts for a symbol it holds nothing for).

Prices go to the Worker's `POST /api/stocks/history`, one stock a call; the Worker upserts, so a rerun is harmless.
A stock whose series has a move over 40% that nothing explains is held back with its reason; the run fails only when
more than 2% of stocks are held back. Public market data only."""
import itertools
import json
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

from stockpilot.runtime import JobContext
from stockpilot.runtime.itemclass import PrivateItemsError
from stockpilot.sources import history as h

KIND = DATASET = "history"
DAILY_SUBJECTS = ("all", "history")  # "series" and "backfill" are their own runs
MOVE_LIMIT = 0.4
HELD_BACK_LIMIT = 0.02
LOOKBACK_DAYS = 5
FIRST_LISTING = date(1994, 11, 3)


def unexplained_move(rows: list[dict], explained: set[str] | frozenset[str] = frozenset(), limit: float = MOVE_LIMIT) -> dict | None:
    """The first day whose close is more than `limit` from the day before, unless a corporate action explains that date."""
    rows = sorted(rows, key=lambda r: str(r["date"]))
    for a, b in itertools.pairwise(rows):
        if not a["close"] or str(b["date"]) in explained:
            continue
        if abs(b["close"] / a["close"] - 1) > limit:
            return {"date": str(b["date"]), "from": a["close"], "to": b["close"]}
    return None


def _post(ctx: JobContext, exchange: str, symbol: str, rows: list[dict]) -> int:
    """Post one stock's rows; returns the rows the Worker reports it wrote (a day already stored costs nothing)."""
    body = [{"date": str(r["date"]), "open": r.get("open"), "high": r.get("high"), "low": r.get("low"), "close": r["close"],
             "prev_close": r.get("prev_close"), "volume": r.get("volume")} for r in rows]
    written = 0
    for i in range(0, len(body), 2000):
        written += int(ctx.client._ok("/api/stocks/history", {"symbol": symbol, "exchange": exchange,
                                                               "rows": body[i:i + 2000]}).get("written") or 0)
    return written


def daily_rows(fetch: Callable[[str], bytes | None], today: date, lookback: int = LOOKBACK_DAYS) -> dict[tuple[str, str], list[dict]]:
    """Newest days' rows for every stock, grouped by (exchange, symbol). A day with no file (holiday) adds nothing."""
    out: dict[tuple[str, str], list[dict]] = {}
    for exchange in h.EXCHANGES:
        for day in h.weekdays(today - timedelta(days=lookback - 1), today):
            for r in h.PARSERS[exchange](fetch(h.URLS[exchange](day)), day):
                sym = r.get("symbol") or r.get("code")
                if sym and r.get("close"):
                    out.setdefault((exchange, sym), []).append(r)
    return out


def hold_back(by_stock: dict[tuple[str, str], list[dict]]) -> tuple[dict, dict[str, dict]]:
    """Split the stocks into ones to post and ones held back (symbol -> reason). The exchange's own prev_close is corrected on
    an ex-date, so close / prev_close is the true step and a split alone never trips this."""
    good, held = {}, {}
    for key, rows in by_stock.items():
        bad = next(({"date": str(r["date"]), "from": r["prev_close"], "to": r["close"]} for r in rows
                    if r.get("prev_close") and abs(r["close"] / r["prev_close"] - 1) > MOVE_LIMIT), None)
        if bad:
            held[f"{key[0]}:{key[1]}"] = bad
        else:
            good[key] = rows
    return good, held


def yahoo_rows(symbol: str, exchange: str, fetch_json: Callable[[str], object], today: date) -> list[dict]:
    chart = fetch_json(h.yahoo_url(symbol, exchange, FIRST_LISTING, today))
    result = ((chart or {}).get("chart") or {}).get("result") or []  # type: ignore[union-attr]
    if not result or not result[0].get("timestamp"):
        return []
    q = result[0]["indicators"]["quote"][0]
    rows, prev = [], None
    for i, ts in enumerate(result[0]["timestamp"]):
        if q["close"][i] is None:
            continue
        rows.append({"date": datetime.fromtimestamp(ts, UTC).date(), "open": q["open"][i], "high": q["high"][i],
                     "low": q["low"][i], "close": q["close"][i], "prev_close": prev, "volume": q["volume"][i]})
        prev = q["close"][i]
    return rows


def load_one(ctx: JobContext, symbol: str, fetch_json: Callable[[str], object], today: date) -> str:
    for exchange in h.EXCHANGES:
        rows = yahoo_rows(symbol, exchange, fetch_json, today)
        if rows:
            bad = unexplained_move(rows)
            if bad:
                why = f"price moved from {bad['from']} to {bad['to']} on {bad['date']} and no corporate action explains it"
                raise PrivateItemsError(f"held back: {why}", f"{symbol} held back: {why}")
            _post(ctx, exchange, symbol, rows)
            ctx.progress.line(f"{symbol}: {len(rows)} days on {exchange}", "ok")
            return f"loaded {len(rows)} days of {symbol}"
    raise PrivateItemsError("no price history found", f"no price history found for {symbol}")


def backfill_all(ctx: JobContext, stocks: list[dict], fetch_json: Callable[[str], object], today: date) -> tuple[int, dict[str, dict]]:
    """Full lifetime history for every listed stock in `stocks` (universe rows). A series with an unexplained jump is held back
    with its reason; the run fails only when more than HELD_BACK_LIMIT of the stocks are held back. Returns (loaded, held)."""
    loaded, held, empty = 0, {}, 0
    listed = [s for s in stocks if s.get("status", "listed") == "listed"]
    for s in listed:
        rows = yahoo_rows(s["symbol"], s["exchange"], fetch_json, today)
        if not rows:
            empty += 1
            continue
        bad = unexplained_move(rows)
        if bad:
            held[s["id"]] = bad
            ctx.progress.line(f"{s['id']} held back: moved {bad['from']} to {bad['to']} on {bad['date']}, no corporate action", "fail")
            continue
        _post(ctx, s["exchange"], s["symbol"], rows)
        loaded += 1
    if listed and (len(held) + empty) / len(listed) > HELD_BACK_LIMIT:
        raise PrivateItemsError(f"{len(held)} held back and {empty} without prices out of {len(listed)} stocks (limit {HELD_BACK_LIMIT:.0%})")
    return loaded, held


SERIES_YEARS = 40         # every year file on the release (the oldest is 1994): a stock's whole lifetime, one stored row a stock
SERIES_MIN_DAYS = 200     # a held stock with fewer days than this has no real chart; too many of those fail the run
PRICE_REPO = "stockpilot-hq/stockpilot-engine"


def series_rows(con, symbol: str, exchange: str) -> list[list]:
    """One stock's days from the price files as [date, open, high, low, close, prev_close, volume], one row a day, oldest first."""
    res = con.execute(
        "select date, open, high, low, close, prev_close, volume from prices where exchange = ? and coalesce(symbol, code) = ? "
        "and close is not null and close > 0 order by date", [exchange, symbol]).fetchall()
    out: dict[str, list] = {}
    for d, o, hi, lo, c, pc, v in res:
        out[str(d)] = [str(d), o, hi, lo, c, pc, None if v is None else int(v)]
    return [out[k] for k in sorted(out)]


def refresh_series(ctx: JobContext, today: date, con=None, only_missing: bool = False) -> str:
    """Store the long price series of every held or watched stock (the Worker keeps it as one row a stock, not a row a day).
    Fails when nothing is stored, or when most stocks come back with too few days."""
    tracked = ctx.client._ok("/api/stocks/tracked", None, "GET").get("stocks", [])
    todo = [t for t in tracked if not (only_missing and t.get("as_of"))]
    if not todo:
        return "series are up to date"
    if con is None:
        from stockpilot.sources.public_files import release_listing
        names = release_listing(PRICE_REPO, "history-prices")
        base = f"https://github.com/{PRICE_REPO}/releases/download/history-prices/"
        urls = [base + n for n in sorted(names) if n.startswith("prices-") and any(
            n.endswith(f"-{y}.parquet") for y in range(today.year - SERIES_YEARS + 1, today.year + 1))]
        if not urls:
            raise PrivateItemsError("the price files release holds no recent prices-*.parquet")
        con = h.open_history(urls)
    stored, thin = 0, []
    for t in todo:
        for exchange in h.EXCHANGES:
            rows = series_rows(con, t["symbol"], exchange)
            if len(rows) >= SERIES_MIN_DAYS:
                ctx.client._ok("/api/stocks/series", {"symbol": t["symbol"], "exchange": exchange, "rows": rows})
                stored += 1
                break
        else:
            thin.append(t["symbol"])
    ctx.progress.line(f"series: {stored} stored, {len(thin)} without enough days", "ok" if stored else "fail")
    names = f"without enough days: {', '.join(thin)}"  # the stocks are held or watched: Admin's Job health gets them, the log does not
    if not stored or len(thin) / len(todo) > 0.5:
        why = f"price series stored for {stored} of {len(todo)} stocks"
        raise PrivateItemsError(why, f"{why}; {names}")
    if thin:
        ctx.admin_detail = names
    return f"stored {stored} series, {len(thin)} thin"


WINDOW_DAYS = 50      # closes kept per stock in the night's parts: sparks, the latest close, the Holdings and Watchlist rows
WINDOW_LOOKBACK = 100  # calendar days read to find the last WINDOW_DAYS trading days


def window_rows(con, today: date, fresh: dict[tuple[str, str], list[dict]] | None = None,
                days: int = WINDOW_DAYS) -> tuple[list[str], list[dict]]:
    """The last `days` trading days of closes for every stock, as (dates oldest first, rows). A row is {symbol, exchange,
    c: close per date (null where the stock did not trade), p: previous close of the last date}. `fresh` (today's exchange
    files) is laid over the price files, which can be a day behind."""
    res = con.execute(
        "select date, exchange, coalesce(nullif(symbol, ''), code) as sym, close, prev_close from prices "
        "where date > ? and date <= ? and close is not null and close > 0 and isfinite(close)",
        [today - timedelta(days=WINDOW_LOOKBACK), today]).fetchall()
    closes: dict[tuple[str, str], dict[str, tuple]] = {}
    for d, ex, sym, c, pc in res:
        if sym:
            closes.setdefault((ex, sym), {})[str(d)] = (float(c), None if pc is None else float(pc))
    for key, rows in (fresh or {}).items():
        for r in rows:
            if str(r["date"]) > str(today):
                continue  # a rerun of an earlier day never shows a later one
            per = closes.setdefault(key, {})
            old = per.get(str(r["date"]))
            per[str(r["date"])] = (r["close"], r.get("prev_close") if r.get("prev_close") is not None else (old[1] if old else None))
    dates = sorted({d for per in closes.values() for d in per})[-days:]
    out = []
    for (ex, sym), per in sorted(closes.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        if not any(d in per for d in dates):
            continue
        last = next(d for d in reversed(dates) if d in per)
        out.append({"symbol": sym, "exchange": ex, "c": [per[d][0] if d in per else None for d in dates], "p": per[last][1]})
    return dates, out


def publish_window(ctx: JobContext, today: date, good: dict, summary: list[dict], con=None) -> None:
    """The night's recent closes as parts (brief D4). The window needs the price files; a failure to read them is reported
    and the Job still ends: readers fall back to the stock table until the next night."""
    try:
        if con is None:
            from stockpilot.sources.public_files import release_listing
            names = release_listing(PRICE_REPO, "history-prices")
            base = f"https://github.com/{PRICE_REPO}/releases/download/history-prices/"
            urls = [base + n for n in sorted(names) if n.startswith("prices-") and any(
                n.endswith(f"-{y}.parquet") for y in range(today.year - 1, today.year + 1))]
            if not urls:
                raise PrivateItemsError("the price files release holds no recent prices-*.parquet")
            con = h.open_history(urls)
        dates, rows = window_rows(con, today, good)
    except Exception as err:  # noqa: BLE001 - a failed window must not fail the day's prices
        ctx.progress.line(f"recent closes not published: {err}", "fail")
        ctx.publish(DATASET, summary, source="exchange files", as_of=str(today))
        return
    try:
        ctx.publish(DATASET, summary, source="exchange files", as_of=str(today), parts=rows, parts_extra={"dates": dates})
    except Exception as err:  # noqa: BLE001 - parts are an extra under D10: degrade to the rows alone
        ctx.progress.line(f"history parts not published: {err}", "fail")
        ctx.publish(DATASET, summary, source="exchange files", as_of=str(today))


def run(ctx: JobContext, fetch: Callable[[str], bytes | None] | None = None,
        fetch_json: Callable[[str], object] | None = None) -> str:
    today = ctx.range.end
    if ctx.subject == "series":
        return refresh_series(ctx, today)
    if ctx.subject == "backfill" or ctx.subject not in DAILY_SUBJECTS:
        if fetch_json is None:
            from stockpilot.sources.http import fetch as raw

            def fetch_json(url):
                blob = raw(url)
                return json.loads(blob) if blob else None
        if ctx.subject == "backfill":
            stocks = ctx.client._ok("/api/stocks/universe", None, "GET").get("rows", [])
            loaded, held = backfill_all(ctx, stocks, fetch_json, today)
            return f"backfilled {loaded} stocks, held back {len(held)}"
        return load_one(ctx, ctx.subject.upper(), fetch_json, today)
    if fetch is None:
        from stockpilot.sources.http import fetch
    good, held = hold_back(daily_rows(fetch, today))
    written = sum(_post(ctx, exchange, symbol, rows) for (exchange, symbol), rows in good.items())
    total = len(good) + len(held)
    for name, why in sorted(held.items()):
        ctx.progress.line(f"{name} held back: moved {why['from']} to {why['to']} on {why['date']}, no corporate action", "fail")
    if not total:
        # A run that writes nothing must fail: five weekdays with no exchange file at all is a broken source, not a holiday.
        raise PrivateItemsError(f"no exchange price files for the {LOOKBACK_DAYS} weekdays up to {today}; nothing was written")
    publish_window(ctx, today, good, [{"id": str(today), "day": str(today), "stocks": len(good), "held_back": len(held)}])
    if len(held) / total > HELD_BACK_LIMIT:
        raise PrivateItemsError(f"{len(held)} of {total} stocks held back for unexplained moves (limit {HELD_BACK_LIMIT:.0%})")
    posted = f"posted {len(good)} stocks, written {written} rows, held back {len(held)}"
    try:  # a stock held or watched since the last run gets its long series now, not at the next manual run
        refresh_series(ctx, today, only_missing=True)
    except Exception as err:  # the day's prices are in; a series problem is reported, and `series` can be run alone
        ctx.progress.line(f"series not refreshed: {err}", "fail")
    return posted
