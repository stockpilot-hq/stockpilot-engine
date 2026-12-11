"""fundamentals: each listed stock's company figures, worked out from what the engine already holds -> model table `fundamentals`, one row per stock
and figure with its source and the day it stands for (#535). No outside call: Yahoo answers HTTP 429 to GitHub runners, so the figures come from the
exchange filings (`results`: earnings, revenue, profit, share capital, book value, debt, costs), the day's close and the year's highs and lows
(`prices_raw`), the splits and dividends (`corporate_actions`), the promoter holding (`shareholding`) and the master list's industry. The arithmetic
is `figures.compute`; the sources and what each costs are in docs/research/company-figures-from-filings.md.

Derived data, rebuilt whole on every run (`cumulative=False`): a figure that stops being computable (a loss takes the price-to-earnings away) goes,
it is not kept as a stale value. Runs in the `results` group, after `results`, so the figures follow each new filing. A stock with no filing yet
has the figures its prices give (the 52-week range) and no more. The run summary prints the share of listed stocks with each figure."""
from collections import defaultdict
from datetime import date

from stockpilot.jobs.stock_chart import actions_by_isin, actions_of, adjustment, one_per_day, stocks_by_isin
from stockpilot.platform.job import Extra, Output, Section

from . import figures, valuation

SOURCE = "filings"
YAHOO = "yahoo"  # a figure the filings could not give (a stock with no filing, as an SME stock that files half-yearly) comes from Yahoo's quote, read from the `quotes` table
YAHOO_FIGURES = ("market_cap", "pe", "eps", "pb")
AFTER = ("results", "prices_nse", "master", "shareholding", "corporate_actions")
SOURCES: list = []
READS = ("master", "shareholding")
ARROW_READS = {"results": ("isin", "symbol", "period_end", "basis", "filed_on", "revenue_cr", "profit_cr", "eps", "paid_up_cr", "face_value", "equity_cr",
                           "borrowings_cr", "expenses_cr", "finance_costs_cr")}
NUMBER_FIELDS = ("market_cap", "pe", "eps", "pb", "book_value", "profit_margin", "operating_margin", "debt_to_equity", "dividend", "dividend_yield", "week52_low", "week52_high", "insider_pct")
TEXT_FIELDS = ("sector",)
KINDS = ("stock", "etf")  # an ETF gets the 52-week range and a `kind` row, so the stock page can leave out the sections that are about a company

COLUMNS = {"isin": "string", "symbol": "string", "field": "string", "number": "float64", "text": "string", "source": "string", "as_of": "date", "stale": "int64"}
OUTPUT = Output(table="fundamentals", key=("isin", "field"), columns=COLUMNS, cumulative=False)


def _listed(master: list[dict], kinds: tuple[str, ...] = ("stock",)) -> dict[str, str]:
    """{isin: NSE symbol} of every instrument of these kinds still listed."""
    return {r["isin"]: r["nse_symbol"] for r in master if r["kind"] in kinds and r["nse_symbol"] and r["delisted_on"] is None}


def _latest_promoter(rows: list[dict]) -> dict[str, tuple[float, date]]:
    out: dict[str, tuple[float, date]] = {}
    for r in sorted(rows, key=lambda r: str(r["period_end"])):
        out[r["isin"]] = (r["promoter_pct"], r["filed_on"])
    return out


def _quarters(results: list[dict], listed: dict[str, str]) -> dict[str, list[dict]]:
    """{isin: its filed quarters}. A stock whose ISIN changed (a face-value split) filed its older quarters under the old ISIN, so a stock gets the
    rows under its ISIN and under its symbol; where both hold a quarter the current ISIN's wins, then the later filing."""
    by_isin: dict[str, list[dict]] = defaultdict(list)
    by_symbol: dict[str, list[dict]] = defaultdict(list)
    for r in results:
        by_isin[r["isin"]].append(r)
        by_symbol[r["symbol"]].append(r)
    out: dict[str, list[dict]] = {}
    for isin, symbol in listed.items():
        best: dict[str, tuple[tuple, dict]] = {}
        for r in [*by_isin.get(isin, ()), *by_symbol.get(symbol, ())]:
            rank = (r["isin"] == isin, str(r["filed_on"]))
            if str(r["period_end"]) not in best or rank > best[str(r["period_end"])][0]:
                best[str(r["period_end"])] = (rank, r)
        if best:
            out[isin] = [r for _, r in best.values()]
    return out


def _yahoo(model) -> dict[str, dict]:
    """{isin: the newest Yahoo quote's company figures}; empty before the quotes Job has run."""
    rows = model.rows("quotes", ["isin", "day", *YAHOO_FIGURES])
    return {r["isin"]: r for r in rows if r.get("isin") and any(r.get(n) is not None for n in YAHOO_FIGURES)}


def fill_from_yahoo(got: dict, quote: dict | None) -> set[str]:
    """Add to `got` (name -> (number, text, as_of)) each company figure the filings gave no value for and Yahoo's quote holds; returns the names added.
    A figure the filings gave stays, whatever the quote says."""
    filled = {name for name in YAHOO_FIGURES if quote and name not in got and quote.get(name) is not None}
    for name in filled:
        got[name] = (quote[name], None, quote["day"])
    return filled


def transform(raw, tables):
    listed = _listed(tables["master"], KINDS)
    kind_of = {r["isin"]: r["kind"] for r in tables["master"]}
    quarters = _quarters(tables["results"].to_pylist(), listed)
    promoters = _latest_promoter(tables["shareholding"])
    industry = {r["isin"]: r["industry"] for r in tables["master"] if r.get("industry")}
    actions = actions_by_isin(tables.model)
    priced = {isin: (symbol, rows) for isin, symbol, rows in stocks_by_isin(tables.model) if isin in listed}
    yahoo = _yahoo(tables.model)
    rows: list[dict] = []
    for isin, symbol in sorted(listed.items(), key=lambda kv: kv[1]):
        days = one_per_day(priced[isin][1]) if isin in priced else []
        acts = actions_of(priced[isin][1], actions) if isin in priced else []
        got = figures.compute(
            quarters.get(isin, []), days, adjustment(days, acts) if days else [],
            [a["ex_date"] for a in acts if a["kind"] in ("split", "bonus")],
            [(a["ex_date"], a["amount"]) for a in acts if a["kind"] == "dividend" and a.get("amount")],
            promoters.get(isin), industry.get(isin))
        got = dict(got or {})
        filled = fill_from_yahoo(got, yahoo.get(isin) if kind_of[isin] == "stock" else None)
        if got and kind_of[isin] == "etf":
            got = {name: fig for name, fig in got.items() if name.startswith("week52")}  # a fund has no earnings, balance sheet or promoters
        if got:
            got["kind"] = (None, kind_of[isin], max(as_of for _, _, as_of in got.values()))
        rows += [{"isin": isin, "symbol": symbol, "field": name, "number": number, "text": text, "source": YAHOO if name in filled else SOURCE, "as_of": as_of, "stale": 0}
                 for name, (number, text, as_of) in got.items()]
    return rows


def also(rows, raw, tables):
    """The share of listed stocks that have each figure, in the run summary: where a figure is thin, the summary says so the day it is."""
    stocks = _listed(tables["master"])
    listed = len(stocks)
    have: dict[str, set[str]] = defaultdict(set)
    for r in rows:
        if r["isin"] in stocks:
            have[r["field"]].add(r["isin"])
    share = {name: f"{100 * len(have[name]) / listed:.0f}%" for name in (*NUMBER_FIELDS, *TEXT_FIELDS)} if listed else {}
    return Extra(notes={"stocks": f"{listed} listed", "share_with_figure": ", ".join(f"{n} {v}" for n, v in share.items()) or "no listed stocks"})


CRORE = 1e7  # rupees


def _by_stock(model) -> dict[str, dict[str, dict]]:
    out: dict[str, dict[str, dict]] = {}
    for r in model.rows("fundamentals", ["symbol", "field", "number", "text", "as_of", "stale"]):
        out.setdefault(r["symbol"], {})[r["field"]] = r
    return out


def _dated(fields: dict[str, dict], names: tuple[str, ...]) -> tuple[str, bool]:
    """The oldest day among the figures a section shows, and whether any was kept from an earlier read."""
    used = [fields[n] for n in names if n in fields]
    return str(min(r["as_of"] for r in used)), any(r["stale"] for r in used)


PRICE_FIGURES = ("market_cap", "week52_low", "week52_high", "pb", "dividend_yield")  # worked out on the last priced day
FILING_FIGURES = ("profit_margin", "operating_margin", "debt_to_equity", "book_value")  # stand for the day of the filing they come from


def numbers_of(fields: dict[str, dict], symbol: str) -> dict | None:
    """The `numbers` section: the market value, the 52-week range and the ratios the numbers grid shows. `as_of` is the oldest price-day figure's
    day, `filings_as_of` the oldest filing figure's; each ratio is null when the stock has none (a loss takes the price-to-earnings away, a stock with
    no filing has no margins). Debt to equity is a ratio here (the table keeps it in percent)."""
    num = lambda n: fields[n]["number"] if n in fields else None  # noqa: E731
    priced = tuple(n for n in PRICE_FIGURES if n in fields)
    filed = tuple(n for n in FILING_FIGURES if n in fields)
    if not priced and not filed:
        return None
    low, high = num("week52_low"), num("week52_high")
    cap = num("market_cap")
    de = num("debt_to_equity")
    filings_as_of = _dated(fields, filed)[0] if filed else None
    return {"as_of": _dated(fields, priced)[0] if priced else filings_as_of, "symbol": symbol,
            "market_cap_cr": round(cap / CRORE, 1) if cap is not None else None,
            "week52": {"low": low, "high": high} if low is not None and high is not None else None,
            "pb": num("pb"), "book_value": num("book_value"), "profit_margin_pct": num("profit_margin"),
            "operating_margin_pct": num("operating_margin"), "debt_to_equity": round(de / 100, 2) if de is not None else None,
            "dividend_yield_pct": num("dividend_yield"), "pe": num("pe"), "eps": num("eps"), "filings_as_of": filings_as_of,
            "stale": _dated(fields, (*priced, *filed))[1]}


def facts_of(fields: dict[str, dict], symbol: str) -> dict | None:
    names = ("sector", "insider_pct")
    text = lambda n: (fields[n]["text"] if n in fields else None)  # noqa: E731
    if not any(n in fields for n in names) and text("kind") != "etf":
        return None  # a company with nothing to say about itself has no facts; an ETF's facts say what it is
    as_of, stale = _dated(fields, (*names, "kind"))
    return {"as_of": as_of, "symbol": symbol, "kind": text("kind") or "stock", "sector": text("sector"), "industry": text("industry"),
            "about": None,  # no free, keyless source of a company profile that works from a runner (docs/research/company-figures-from-filings.md)
            "insiders_pct": fields["insider_pct"]["number"] if "insider_pct" in fields else None, "stale": stale}


def _section(build):
    def go(model) -> dict[str, dict]:
        bodies = ((symbol, build(fields, symbol)) for symbol, fields in _by_stock(model).items())
        return {symbol: body for symbol, body in bodies if body}
    return go


def _valuation(model) -> dict[str, dict]:
    """The `valuation` section: the PE (and sector) of each stock against its own quarter-end history (`results`, `prices_raw`) and its
    sector's peers. A stock with neither comparison gets none."""
    rows = model.rows("fundamentals", ["isin", "symbol", "field", "number", "text", "as_of", "stale"])
    fields: dict[str, dict[str, dict]] = {}
    isin_of: dict[str, str] = {}
    for r in rows:
        fields.setdefault(r["symbol"], {})[r["field"]] = r
        isin_of[r["symbol"]] = r["isin"]
    peers: dict[str, list[tuple[str, float]]] = {}
    for symbol, f in fields.items():
        if "sector" in f and "pe" in f and f["pe"]["number"] > 0 and f["sector"]["text"]:
            peers.setdefault(f["sector"]["text"], []).append((symbol, f["pe"]["number"]))
    filed: dict[str, list[dict]] = {}
    for r in model.rows("results", ["isin", "period_end", "basis", "eps", "filed_on"]):
        filed.setdefault(r["isin"], []).append(r)
    wanted = {isin_of[s] for s in fields if isin_of[s] in filed and "pe" in fields[s]}
    closes = {isin: [(d["date"], d["close"]) for d in one_per_day(prices)] for isin, _, prices in stocks_by_isin(model) if isin in wanted} if wanted else {}
    actions = actions_by_isin(model)
    out = {}
    for symbol, f in fields.items():
        if "pe" not in f:  # no price-to-earnings figure (a loss, an ETF): nothing to compare
            continue
        isin = isin_of[symbol]
        others = [pe for s, pe in peers.get(f["sector"]["text"] if "sector" in f else "", []) if s != symbol]
        as_of, stale = _dated(f, ("pe", "sector"))
        splits = [a["ex_date"] for a in actions.get(isin, []) if a["kind"] in ("split", "bonus")]
        body = valuation.build(symbol, f, filed.get(isin, []), closes.get(isin, []), splits, others, as_of=as_of, stale=stale)
        if body:
            out[symbol] = body
    return out


SECTIONS = (Section("stock", "numbers", _section(numbers_of), stock=True), Section("stock", "facts", _section(facts_of), stock=True),
            Section("stock", "valuation", _valuation, stock=True))
