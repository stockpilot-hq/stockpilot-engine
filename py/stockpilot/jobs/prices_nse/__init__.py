"""prices_nse: NSE daily bhavcopy (source N2) plus delivery (N1) -> model table `prices_raw`, for every day back to the earliest file.
N2 is NSE's bhavcopy and N1 its delivery file, both read through the NSE archives adapter (`sources/nse_archives.py`), which owns their addresses,
cutovers and shapes: earlier rows have no delivery (None, never a zero).
BSE's daily file (B1P, read through the BSE adapter `sources/bse.py`, which owns its addresses, cutover and stub page) feeds the same table (#437, ADR 0024): each
source adapter tags its rows with their exchange and one merge step keeps NSE's row for a stock and day both exchanges priced, so BSE fills only
the days NSE has no row for. NSE's SME series (SM, ST, SZ) are rows of NSE's own file. The Job keeps its name; it is the one prices Job.
A Job on the platform (ADR 0018): it declares SOURCES, transform and OUTPUT and nothing else."""
from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Output, Source
from stockpilot.platform.price_reader import STOCK_SERIES
from stockpilot.sources import bse, nse_archives
from stockpilot.sources.outcome import Absent, rows_or_fail

BAD_ROW_SHARE = 0.001  # old files carry a few bad prints; the run fails only when more than this share of rows breaks an order check
UNMAPPED_MAX_SHARE = 0.02  # a run fails when more than this share of its rows has no ISIN (#435)
SOURCES = [Source("n2", nse_archives.bhavcopy_items, nse_archives.POLICY, first_day=nse_archives.FIRST_DAY),
           Source("n1", nse_archives.delivery_items, nse_archives.POLICY, first_day=nse_archives.DELIVERY_FROM.isoformat()),
           Source("b1p", bse.price_items, bse.POLICY, first_day=bse.FIRST_DAY)]

COLUMNS = {"isin": "string", "symbol": "string", "series": "string", "date": "date", "open": "float64", "high": "float64",
           "low": "float64", "close": "float64", "prev_close": "float64", "volume": "int64", "turnover": "float64",
           "trades": "int64", "delivery_qty": "int64", "delivery_pct": "float64", "exchange": "string"}


READS = ("master",)  # a row with no ISIN (before about 2010) gets it from the master list's symbols, old ones included; a BSE legacy row from its scrip code


class PlacedRows(list):
    """The rows that have an ISIN, with the rows no ISIN could be found for (`unmapped`, exactly those `with_isin` dropped) riding along to `also`."""

    def __init__(self, kept: list[dict], unmapped: list[dict], notes: dict):
        super().__init__(kept)
        self.unmapped, self.notes = unmapped, notes


def merge_exchanges(rows: list[dict], symbol_of: dict[str, str]) -> list[dict]:
    """One merge step for every source (ADR 0024): NSE's rows stay; a BSE row stays only when NSE has no row for that stock and day. NSE has
    the stock when a row of that day carries the same ISIN or the stock's NSE symbol (`symbol_of`, ISIN to NSE symbol from the master list):
    a face-value split gives the stock a new ISIN, and BSE's legacy rows are placed through the current one. A stock BSE names twice in a day
    keeps its first row (the better group)."""
    nse_isin_days = {(r["isin"], r["date"]) for r in rows if r["exchange"] == "NSE"}
    nse_symbol_days = {(r["symbol"], r["date"]) for r in rows if r["exchange"] == "NSE"}
    seen: set = set()
    out = []
    for r in rows:
        if r["exchange"] == "BSE":
            key = (r["isin"], r["date"], r["series"])
            if (r["isin"], r["date"]) in nse_isin_days or (symbol_of.get(r["isin"]), r["date"]) in nse_symbol_days or key in seen:
                continue
            seen.add(key)
        out.append(r)
    return out


def transform(raw, tables):
    delivery = {}
    for f in raw.get("n1", []):
        got = nse_archives.delivery_rows(f.body, f.day)
        if not isinstance(got, Absent):  # a day the exchange gave no delivery csv has no delivery, never a failed run
            delivery.update(rows_or_fail("NSE archives delivery", got))
    rows = []
    for f in raw.get("n2", []):
        for r in rows_or_fail("NSE archives bhavcopy", nse_archives.bhavcopy_rows(f.body, f.day)):
            r["delivery_qty"], r["delivery_pct"] = delivery.get((r["symbol"], r["series"], r["date"]), (None, None))
            rows.append(r)
    bse_rows, bad = [], 0
    for f in raw.get("b1p", []):
        got = bse.price_rows(f.body, f.day)
        if not isinstance(got, Absent):  # a stub page the runner did not catch is a day with no file
            got = rows_or_fail("BSE bhavcopy", got)
            bse_rows += got
            bad += got.bad
    aliases = alias_table(tables["master"], [r for r in rows if r["isin"]])  # a BSE ticker is no evidence of an NSE symbol's ISIN, so only NSE rows teach the table
    kept, dropped = with_isin(rows + bse_rows, aliases)
    merged = merge_exchanges(kept, {m["isin"]: m["nse_symbol"] for m in tables["master"] if m.get("nse_symbol")})
    notes = {"bse_rows": sum(1 for r in merged if r["exchange"] == "BSE"), "bse_bad_rows": bad, "bse_unmapped": sum(1 for r in dropped if r["exchange"] == "BSE")}
    return PlacedRows(merged, [{**r, "isin": ""} for r in dropped], notes)  # a row nobody can place is never keyed by symbol: it goes to the side file (ADR 0012, delisted names are kept)


def also(rows, raw, tables):
    unmapped = rows.unmapped
    lost = [r for r in unmapped if r["series"] in STOCK_SERIES]  # the share is of NSE stock rows: old bond and fund series carry no ISIN and are not stocks, and BSE's delisted codes are expected
    total = len(lost) + sum(1 for r in rows if r["series"] in STOCK_SERIES)
    share = len(lost) / total if total else 0
    if share > UNMAPPED_MAX_SHARE:
        names = sorted({r["symbol"] for r in lost})
        raise RuntimeError(f"{len(lost)} of {total} stock price rows ({share:.1%}) are unmapped, over {UNMAPPED_MAX_SHARE:.0%}; first symbols {', '.join(names[:8])}")
    return Extra(tables=((UNMAPPED, unmapped),) if unmapped else (), notes={"unmapped_share": round(share, 4), **rows.notes})


def _prices_ordered(rows, raw):
    bad = [r for r in rows if r["series"] != "T0" and not (r["low"] <= r["close"] <= r["high"])]  # T0 (the same-day settlement session) closes outside the day range
    return f"{len(bad)} rows break low <= close <= high, first {bad[0]['symbol']} {bad[0]['date']}" if bad and len(bad) > BAD_ROW_SHARE * len(rows) else None


def _volume_not_negative(rows, raw):
    bad = [r for r in rows if r["volume"] is not None and r["volume"] < 0]
    return f"{len(bad)} rows have negative volume" if bad else None


def _row_count_near_source(rows, raw):
    """The rows written per day must match the day's EQ rows in the file within 5%."""
    want = {}
    for f in raw.get("n2", []):
        want[f.day] = sum(1 for r in rows_or_fail("NSE archives bhavcopy", nse_archives.bhavcopy_rows(f.body, f.day)) if r["series"] == "EQ")
    for day, n in want.items():
        got = sum(1 for r in rows if r["date"] == day and r["series"] == "EQ")
        if n and abs(got - n) / n > 0.05:
            return f"{day}: {got} EQ rows written, the file has {n}"
    return None


OUTPUT = Output(table="prices_raw", key=("date", "isin", "series"), columns=COLUMNS, by_year=True,
                invariants=(_prices_ordered, _volume_not_negative, _row_count_near_source))


UNMAPPED = Output(table="prices_unmapped", key=("date", "isin", "symbol", "series"), columns=COLUMNS, by_year=True)  # the rows no ISIN could be found for (delisted names, kept); their isin is "" so the key stays by ISIN



def stock_coverage(rows, tables) -> float | None:
    """The share of the master list's listed NSE stocks with a price on the newest day of this run's rows (None when the run priced no day: a holiday or a weekend)."""
    listed = {m["nse_symbol"] for m in tables["master"] if m["kind"] == "stock" and m["nse_symbol"] and m["delisted_on"] is None}
    nse = [r for r in rows if r["exchange"] == "NSE"]
    if not listed or not nse:
        return None
    day = max(r["date"] for r in nse)
    return len(listed & {r["symbol"] for r in nse if r["date"] == day}) / len(listed)


STOCK_COVERAGE = stock_coverage
