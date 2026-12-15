"""The price reader: a stock's price on a day, worked out in one place over the `prices_raw` model table (GLOSSARY: Price reader).

Two answers, `PriceReader.bars` (daily bars of stocks over a window) and `PriceReader.latest` (the newest close with its previous close),
and the pure rules under them, which a caller that already holds rows or an Arrow table uses directly (`one_per_day`, `quotes_of`, `latest_in`):

- series rule: the best series wins, one row per stock per day (`PRICED_SERIES`, best first); a row with no close is no bar;
- previous-close rule: the exchange's previous close; when it is empty, the previous trading day's close;
- window: the reader sizes its own read from the question asked (`LOOKBACK_DAYS`); no Job tunes how many days it reads.
"""
from datetime import date, timedelta
from itertools import groupby

import pyarrow as pa
import pyarrow.compute as pc

from stockpilot.platform.publish import is_in

STOCK_SERIES = ("EQ", "BE")  # rolling and trade-for-trade segments, best first; SME, bonds and gold bonds are other things
SME_SERIES = ("SM", "ST", "SZ")  # NSE Emerge, in NSE's own bhavcopy
BSE_GROUPS = ("A", "B", "T", "X", "XT", "Z", "ZP", "P", "R", "TS", "M", "MT", "MS")  # BSE's stock groups (not bonds, funds or government securities); M, MT and MS are its SME platform
BSE_SME_GROUPS = ("M", "MT", "MS")
PRICED_SERIES = STOCK_SERIES + SME_SERIES + BSE_GROUPS  # every series a chart, call or rank may use, best first: one row a day per stock is the first of these it has
SERIES_RANK = {s: i for i, s in enumerate(PRICED_SERIES)}

LOOKBACK_DAYS = 10  # the latest close is looked for this far back (a long holiday weekend and a halted stock still find a close and the one before it)


def series_rank(series: str) -> int:
    """How good a series is, best first (0 is the main series); a series no stock's is worse than every priced one."""
    return SERIES_RANK.get(series, len(SERIES_RANK))


def one_per_day(rows: list[dict]) -> list[dict]:
    """One stock's rows, oldest first, one a day: the main series wins over trade-for-trade, and those over an SME or BSE group, when a stock
    has both on a day. A row with no close, or in a series that is no stock's, is no bar."""
    ordered = sorted((r for r in rows if r["close"] and r["close"] > 0 and r["series"] in SERIES_RANK), key=lambda r: (str(r["date"]), SERIES_RANK[r["series"]]))
    return [next(g) for _, g in groupby(ordered, key=lambda r: str(r["date"]))]


def quote_of(days: list[dict]) -> dict | None:
    """The newest of one stock's `one_per_day` bars, with its previous close: the exchange's own, else the previous trading day's close (None
    when the stock has no earlier bar either)."""
    if not days:
        return None
    last = days[-1]
    return {**last, "prev_close": last.get("prev_close") or (days[-2]["close"] if len(days) > 1 else None)}


def quotes_of(rows: list[dict], by: str = "isin") -> dict[str, dict]:
    """{stock: its quote} from `prices_raw` rows of several stocks and days (`by` names the column that tells stocks apart)."""
    out = {}
    for _, group in groupby(sorted(rows, key=lambda r: r[by] or ""), key=lambda r: r[by]):
        quote = quote_of(one_per_day(list(group)))
        if quote:
            out[quote[by]] = quote
    return out


def _window(table: pa.Table, keys, by: str, since: str | None, until: str | None) -> pa.Table:
    mask = is_in(table["series"], PRICED_SERIES)
    if keys is not None:
        mask = pc.and_(mask, is_in(table[by], keys))
    if since:
        mask = pc.and_(mask, pc.greater_equal(table["date"], date.fromisoformat(since)))
    if until:
        mask = pc.and_(mask, pc.less_equal(table["date"], date.fromisoformat(until)))
    return table.filter(mask)


def latest_in(table: pa.Table, keys=None, as_of: str | None = None, by: str = "isin") -> dict[str, dict]:
    """`quotes_of` over an Arrow table of `prices_raw` rows (which must hold `date`, `series`, `close`, `prev_close` and the `by` column), reading
    only the `LOOKBACK_DAYS` before `as_of` (the table's newest day when None)."""
    if table.num_rows == 0:
        return {}
    end = date.fromisoformat(as_of) if as_of else pc.max(table["date"]).as_py()
    window = _window(table, keys, by, (end - timedelta(days=LOOKBACK_DAYS)).isoformat(), end.isoformat())
    return quotes_of(window.to_pylist(), by)


def _wanted(by: str, columns: list[str] | None, default: list[str]) -> list[str]:
    """The columns a read asks for: the ones the series rules need, the key, then `columns` or the caller's default, once each."""
    return list(dict.fromkeys(["date", "series", "close", "prev_close", by, *(columns or default)]))


class PriceReader:
    """Prices from the `prices_raw` model table, by `ModelReader` (the release store in production, a folder in tests)."""

    TABLE = "prices_raw"

    def __init__(self, model):
        self.model = model

    def bars(self, keys, since: str, until: str | None = None, columns: list[str] | None = None, by: str = "isin") -> dict[str, list[dict]]:
        """{stock: its daily bars from `since` to `until`, oldest first, one a day}, for the stocks in `keys`. `columns` adds to the ones the rules need."""
        want = _wanted(by, columns, ["isin", "symbol", "exchange"])
        table = _window(self.model.table(self.TABLE, want, since), list(keys), by, since, until)
        rows = table.to_pylist()
        return {k: one_per_day(list(g)) for k, g in groupby(sorted(rows, key=lambda r: r[by]), key=lambda r: r[by])}

    def latest(self, keys=None, as_of: str | None = None, by: str = "isin", columns: list[str] | None = None) -> dict[str, dict]:
        """{stock: its newest quote on or before `as_of`}: the best series' row of its newest day, its `prev_close` filled by the previous-close
        rule. `keys` None means every stock priced. The newest day of the table when `as_of` is None."""
        end = as_of or self.model.newest(self.TABLE)
        if end is None:
            return {}
        since = (date.fromisoformat(end) - timedelta(days=LOOKBACK_DAYS)).isoformat()
        want = _wanted(by, columns, ["isin", "symbol", "exchange", "turnover"])
        return latest_in(self.model.table(self.TABLE, want, since), None if keys is None else list(keys), end, by)
