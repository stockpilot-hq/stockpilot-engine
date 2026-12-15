"""The stock panel: what the model tables say about the stocks, worked out in one place and asked by every Job and the content check
(GLOSSARY: Stock panel). Built on the price reader (`price_reader`), which owns the series rules; no Job owns any of this.

- stock lookups: `stocks_by_isin` and `stocks_by_symbol` (a renamed stock, or one whose ISIN changed under its symbol, is one history; ADR 0024),
  `identity_by_symbol`; matching a ref to a stock stays with `StockIndex`;
- corporate actions: `actions_by_isin`, `actions_of`; split and bonus adjustment from them: `adjust`, `adjustment` (`adjust.py`);
- `panel_of`, every stock's adjusted close as one days x stocks matrix beside the Nifty 50, and `head_of`, a stock's newest close with its previous close;
- the Ideas list's length (`IDEAS_TOP`), the liquidity floor (`LIQUIDITY_FLOOR`) and the sector index of each industry (`SECTOR_INDEX`).
"""
from collections.abc import Iterable

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc

from stockpilot.analysis import method
from stockpilot.platform.price_reader import PRICED_SERIES, one_per_day, quote_of
from stockpilot.platform.publish import is_in

from .adjust import adjust, adjustment  # noqa: F401 - adjust: the chart and content check read it here

IDEAS_TOP = 60  # the candidates the Ideas screen ships, each with figures and one sentence; the browser removes held ones and shows the first 25 that are left
LIQUIDITY_FLOOR = 10_000_000.0  # rupees traded on the day: 1 crore; a stock under it is not listed among movers and not ranked
BENCHMARK = "Nifty 50"
STALE_DAYS = 30  # a stock with no price for this long before the newest day is no longer on the exchange: no payload
INSTRUMENT_KINDS = ("stock", "etf")  # what a chart, call or rank covers: a fund (a scheme with a NAV) is its own screen
COLUMNS = ["date", "isin", "symbol", "series", "exchange", "open", "high", "low", "close", "prev_close", "volume", "turnover", "delivery_pct"]
DAILY_DAYS = 260  # trading days the chart keeps as daily candles; the content check judges a price jump only inside them

# The NSE sector index each Industry of the master list (the Nifty Total Market list's) belongs to; the others have no index of their own.
# One table for the chart's sector line and the rank's sector families.
SECTOR_INDEX = {
    "Automobile and Auto Components": "Nifty Auto", "Capital Goods": "Nifty Capital Goods", "Chemicals": "Nifty Chemicals",
    "Construction": "Nifty Construction", "Construction Materials": "Nifty Cement", "Consumer Durables": "Nifty Consumer Durables",
    "Consumer Services": "Nifty Consumer Services", "Fast Moving Consumer Goods": "Nifty FMCG", "Financial Services": "Nifty Financial Services",
    "Healthcare": "Nifty Healthcare Index", "Information Technology": "Nifty IT", "Media Entertainment & Publication": "Nifty Media",
    "Metals & Mining": "Nifty Metal", "Oil Gas & Consumable Fuels": "Nifty Oil & Gas", "Power": "Nifty Power", "Realty": "Nifty Realty",
    "Services": "Nifty Services Sector", "Telecommunication": "Nifty Telecommunications",
}


HANDOVER_DAYS = 10  # an ISIN that ends and another that starts within this many days under one symbol are one stock (a face-value split)


def _takes_over(run: list, head: list) -> bool:
    """Whether the ISIN `run` carries on the stock that `head` (an ISIN, or ISINs already joined) ends: under the same symbol, it has a row within
    `HANDOVER_DAYS` after the head's last day. Not its first row: a stock's new ISIN also holds the BSE days placed on it before the split (BSE's
    older files carry no ISIN), which begin years earlier."""
    end = head[2]
    if run is head or run[2]["date"] < end["date"]:
        return False
    for part in run[0]:
        days = part["date"].to_numpy(zero_copy_only=False)
        i = int(np.searchsorted(days, np.datetime64(end["date"]), side="left"))
        while i < len(days) and (days[i].astype("datetime64[D]").astype(object) - end["date"]).days <= HANDOVER_DAYS:
            if part["symbol"][i].as_py() == end["symbol"]:
                return True
            i += 1
    return False


def stocks_by_isin(model):
    """(isin, newest symbol, its rows oldest first), by symbol, for stocks still trading at the newest priced day. A renamed stock
    is one history under its newest symbol (ADR 0024); so is a stock whose ISIN changed under the same symbol (the history then
    reports the newest ISIN). Stocks and ETFs the master list holds, on any board (main, SME, BSE-only); a fund is a scheme with a NAV, not
    a price to chart, call or rank."""
    t = model.table("prices_raw", COLUMNS)
    master = model.table("master", ["isin", "kind"])
    stocks = master.filter(is_in(master["kind"], INSTRUMENT_KINDS))["isin"].to_pylist()
    t = t.filter(pc.and_(is_in(t["series"], PRICED_SERIES), is_in(t["isin"], stocks)))
    if t.num_rows == 0:
        return
    t = t.sort_by([("isin", "ascending"), ("date", "ascending")])
    newest = pc.max(t["date"]).as_py()
    isins = t["isin"].to_numpy(zero_copy_only=False)
    edges = [0, *(np.flatnonzero(isins[1:] != isins[:-1]) + 1).tolist(), len(isins)]
    runs = []  # one per ISIN: [slices, first row, last row]
    for a, b in zip(edges, edges[1:]):
        part = t.slice(a, b - a)
        runs.append([[part], part.slice(0, 1).to_pylist()[0], part.slice(part.num_rows - 1).to_pylist()[0]])
    runs.sort(key=lambda r: (r[2]["date"], r[1]["date"]))
    heads: dict[int, list] = {}  # runs not yet taken over by a successor, by arrival order
    ending_as: dict[str, list[int]] = {}  # the arrival orders of the heads whose last row is under this symbol: a successor can only take over one of these
    for order, run in enumerate(runs):
        symbols = {s for part in run[0] for s in pc.unique(part["symbol"]).to_pylist()}
        before = next((h for h in sorted({i for s in symbols for i in ending_as.get(s, ())}) if _takes_over(run, heads[h])), None)
        if before is not None:
            head = heads.pop(before)
            ending_as[head[2]["symbol"]].remove(before)
            run[0], run[1] = head[0] + run[0], min(head[1], run[1], key=lambda r: r["date"])
        heads[order] = run
        ending_as.setdefault(run[2]["symbol"], []).append(order)
    kept = list(heads.values())
    for parts, first, last in sorted(kept, key=lambda r: r[2]["symbol"]):
        if (newest - last["date"]).days <= STALE_DAYS:
            rows = sorted(pa.concat_tables(parts).to_pylist(), key=lambda r: r["date"])
            yield last["isin"], last["symbol"], rows


def identity_by_symbol(model) -> dict[str, tuple[str, str]]:
    """{newest symbol: (its newest ISIN, the exchange of its newest price)} for the stocks and ETFs `stocks_by_isin` yields: what a call or a
    rank is keyed by, with no second lookup. A stock on both exchanges is priced from NSE when it can be, so its exchange is NSE."""
    return {symbol: (isin, rows[-1].get("exchange") or "NSE") for isin, symbol, rows in stocks_by_isin(model)}


def stocks_by_symbol(model):
    """{newest symbol: rows} pairs, for the screens that are named by symbol."""
    return ((symbol, rows) for _, symbol, rows in stocks_by_isin(model))


ACTION_COLUMNS = ["isin", "symbol", "ex_date", "kind", "amount", "share_factor"]


class ActionIndex(dict):
    """{isin: that ISIN's `corporate_actions` rows}, with the same rows by symbol in `by_symbol`. The exchange lists an action under the ISIN and symbol
    of its day: a stock whose ISIN changed has its older actions under the old one, which its price rows may not reach."""

    def __init__(self, by_isin: dict[str, list[dict]] | None = None, by_symbol: dict[str, list[dict]] | None = None):
        super().__init__(by_isin or {})
        self.by_symbol = by_symbol or {}

    @classmethod
    def of(cls, rows) -> "ActionIndex":
        index = cls()
        for r in rows:
            index.setdefault(r["isin"], []).append(r)
            index.by_symbol.setdefault(r["symbol"], []).append(r)
        return index


def actions_by_isin(model) -> ActionIndex:
    """The `corporate_actions` rows of every stock, by ISIN and by symbol (the newest revision of each; empty before the Job's first run)."""
    return ActionIndex.of(model.rows("corporate_actions", ACTION_COLUMNS))


def actions_of(rows: list[dict], index: dict[str, list[dict]]) -> list[dict]:
    """The actions of a stock's whole history, found by every ISIN and every symbol its rows carry: a stock whose ISIN changed (a face-value split) holds
    actions under both, and one whose old ISIN's prices are not part of its history holds them under the old ISIN and the same symbol. An action of a
    reused symbol from before the stock's first day moves nothing (`adjust` ignores ex-dates on or before it). The exchange can list one event
    twice (two subject wordings, or both ISINs), so the same day, kind and size counts once: adjusting twice would put a cliff the other way."""
    by_symbol = getattr(index, "by_symbol", {})
    seen: dict[tuple, dict] = {}
    found = [a for isin in sorted({r["isin"] for r in rows}) for a in index.get(isin, [])]
    found += [a for symbol in sorted({r["symbol"] for r in rows if r.get("symbol")}) for a in by_symbol.get(symbol, [])]
    for a in found:
        seen.setdefault((str(a["ex_date"]), a["kind"], a.get("share_factor"), a.get("amount")), a)
    return list(seen.values())


def head_of(rows: list[dict], names: dict[str, str], symbol: str) -> dict:
    """One stock's head from its `prices_raw` rows: the newest day's close, the close before it and the share of the day's
    volume taken for delivery (None when the exchange's file gave none: never a zero)."""
    last = quote_of(one_per_day(rows))
    return {"as_of": str(last["date"]), "symbol": symbol, "name": names.get(last["isin"]) or symbol, "isin": last["isin"], "exchange": last.get("exchange") or "NSE",
            "close": last["close"], "prev_close": last["prev_close"], "delivery_pct": last["delivery_pct"]}


def panel_of(model, stocks: Iterable[tuple[str, list[dict]]] | None = None) -> method.Panel:
    """Every stock still trading at the newest priced day as one adjusted-close matrix (days x stocks), with the Nifty 50 beside it.
    `stocks` is `stocks_by_symbol`'s answer (a stream: one stock's rows alive at a time) when the caller wants to see each stock as it passes."""
    per_symbol = {}
    by_isin = actions_by_isin(model)
    for symbol, rows in (stocks if stocks is not None else stocks_by_symbol(model)):
        days = one_per_day(rows)
        factor = adjustment(days, actions_of(rows, by_isin))
        # only the numbers the model reads are kept, so twenty years of rows for 2,600 stocks never sit in memory as dicts
        per_symbol[symbol] = ([str(d["date"]) for d in days], [d["close"] * f for d, f in zip(days, factor)], [d["turnover"] for d in days], [d["close"] for d in days], [d.get("delivery_pct") for d in days])
    dates = sorted({d for days, _, _, _, _ in per_symbol.values() for d in days})
    where = {d: i for i, d in enumerate(dates)}
    close = np.full((len(dates), len(per_symbol)), np.nan)
    value, raw, delivery = (np.full_like(close, np.nan) for _ in range(3))
    for j, (days, c, v, r, p) in enumerate(per_symbol.values()):
        at = [where[d] for d in days]
        close[at, j], value[at, j], raw[at, j] = c, v, r
        delivery[at, j] = [x if x is not None else np.nan for x in p]
    return method.Panel(dates, list(per_symbol), close, value, _nifty(model, dates), raw, delivery)


def _nifty(model, dates: list[str]) -> np.ndarray:
    """The Nifty 50 close on each trading day, filled forward over a day with no index file; NaN before its first day."""
    t = model.table("index_levels", ["date", "index", "close"])
    t = t.filter(pc.equal(t["index"], BENCHMARK))
    level = {str(d): c for d, c in zip(t["date"].to_pylist(), t["close"].to_pylist())}
    out, last = np.full(len(dates), np.nan), np.nan
    for i, d in enumerate(dates):
        last = level.get(d, last)
        out[i] = last
    return out
