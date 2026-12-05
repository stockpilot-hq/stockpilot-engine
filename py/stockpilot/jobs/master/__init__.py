"""master: every listed stock (NSE, NSE SME, BSE) and every mutual fund keyed by ISIN (ADR 0014) -> model table `master`.

Sources: N8 EQUITY_L and SME_EQUITY_L, N9 Nifty Total Market list (industry), B1 BSE bhavcopy (the union of the last 30 days),
F1 AMFI NAVAll. It also reads `prices_raw` (older symbols, last traded day) and its own earlier `master` (a stock that left
the lists stays, marked delisted). Beside the table it writes `master_mismatches` (the cross-check report) and the `search`
Parts the search box reads. Not built from the sources: F3 (scheme master) and N3 `mcap` (see the ticket's report)."""
import csv
import io
import json
import re
from datetime import date, datetime, timedelta

from stockpilot.platform.aliases import span
from stockpilot.platform.job import Extra, Item, Output, Policy, Source, Window

AFTER = ("prices_nse",)
READS = ("prices_raw", "master")

NSE = "https://nsearchives.nseindia.com"
BSE_URL = "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{day:%Y%m%d}_F_0000.CSV"
AMFI_URL = "https://portal.amfiindia.com/spages/NAVAll.txt"
BSE_DAYS = 30
PRICE_TOLERANCE = 0.01
MIN_KEPT = 0.9  # a list that comes back under 90% of the stocks already listed fails the Job instead of replacing a good master
PART_BYTES = 190_000  # a Part stays under the 200 KB limit

_HTML = lambda r: "HTML page instead of a file" if r.body[:5].lower() in (b"<!doc", b"<html") else None
ARCHIVE = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5, reject=_HTML)
OTHER = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5, reject=_HTML)


def _one(url):
    return lambda window: [Item(url, window.end)]


def _bse_days(window: Window):
    end = date.fromisoformat(window.end)
    for back in range(BSE_DAYS):
        d = end - timedelta(days=back)
        if d.weekday() < 5:
            yield Item(BSE_URL.format(day=d), d.isoformat())


SOURCES = [
    Source("n8", _one(f"{NSE}/content/equities/EQUITY_L.csv"), ARCHIVE),
    Source("n8sme", _one(f"{NSE}/emerge/corporates/content/SME_EQUITY_L.csv"), ARCHIVE),
    Source("n9", _one(f"{NSE}/content/indices/ind_niftytotalmarket_list.csv"), ARCHIVE),
    Source("b1", _bse_days, OTHER),
    Source("f1", _one(AMFI_URL), OTHER),
]

COLUMNS = {"isin": "string", "kind": "string", "name": "string", "nse_symbol": "string", "bse_code": "string", "bse_symbol": "string",
           "amfi_code": "string", "yahoo_ticker": "string", "series": "string", "industry": "string", "listed_on": "date",
           "delisted_on": "date", "name_variants": "string_list", "symbol_spans": "string_list", "known_from": "date"}
MISMATCH_COLUMNS = {"kind": "string", "isin": "string", "symbol": "string", "date": "string", "nse_value": "float64", "bse_value": "float64", "detail": "string"}


def _unique_isin(rows, raw):
    return None  # the key `isin` already makes a duplicate a failed run


OUTPUT = Output(table="master", key=("isin",), columns=COLUMNS, invariants=(_unique_isin,), revisable=True)  # append-only: a change to a stock's row appends one (ADR 0012)
MISMATCHES = Output(table="master_mismatches", key=("kind", "isin", "symbol"), columns=MISMATCH_COLUMNS, cumulative=False)


def _csv(raw):
    reader = csv.reader(io.StringIO(raw.body.decode("utf-8-sig")))
    header = [h.strip() for h in next(reader)]
    return [{h: (v or "").strip() for h, v in zip(header, row)} for row in reader if row]


def _day(text):
    for fmt in ("%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime(text.title(), fmt).date()  # noqa: DTZ007
        except ValueError:
            continue
    return None


def _nse_lists(raw):
    out = {}
    for src, name_col, isin_col, listed_col in (("n8", "NAME OF COMPANY", "ISIN NUMBER", "DATE OF LISTING"), ("n8sme", "NAME_OF_COMPANY", "ISIN_NUMBER", "DATE_OF_LISTING")):
        for f in raw.get(src, []):
            for r in _csv(f):
                out[r["SYMBOL"]] = {"symbol": r["SYMBOL"], "name": r[name_col], "isin": r[isin_col], "series": r.get("SERIES", ""), "listed_on": _day(r[listed_col])}
    return out


def _industry(raw):
    return {r["ISIN Code"]: r["Industry"] for f in raw.get("n9", []) for r in _csv(f) if r.get("ISIN Code")}


def _bse(raw):
    """ISIN -> the BSE row of the latest day it traded in the 30 days (a stock that did not trade is missing from a day's file)."""
    out = {}
    for f in sorted(raw.get("b1", []), key=lambda f: f.day):
        for r in _csv(f):
            if r["FinInstrmTp"] == "STK" and r["ISIN"]:
                out[r["ISIN"]] = {"code": r["FinInstrmId"], "symbol": r["TckrSymb"], "group": r["SctySrs"], "name": r["FinInstrmNm"], "close": float(r["ClsPric"]), "date": r["TradDt"]}
    return out


def _funds(raw):
    """ISIN -> scheme, from NAVAll. A scheme has up to two ISINs (payout or growth, reinvestment); each is a row."""
    out = {}
    for f in raw.get("f1", []):
        header = None
        for line in f.body.decode("utf-8-sig").splitlines():
            cells = [c.strip() for c in line.split(";")]
            if cells[0].startswith("Scheme Code"):
                header = cells
            elif header and len(cells) >= 6 and cells[0].isdigit():
                r = dict(zip(header, cells))
                name = r["Scheme Name"]
                for extra in (r.get("Plan"), r.get("Option")):
                    if extra and extra.lower() not in name.lower():
                        name += f" - {extra}"
                for col in header[1:3]:
                    isin = r[col]
                    if re.fullmatch(r"INF[0-9A-Z]{9}", isin) and isin not in out:
                        out[isin] = {"amfi_code": cells[0], "name": name}
    return out


def _iso(d):
    return d.isoformat() if hasattr(d, "isoformat") else str(d)


def _history(prices):
    """prices_raw by ISIN: the symbols it traded under (newest first), its last traded day and the symbol on that day."""
    by = {}
    for r in prices:
        if not r.get("isin"):
            continue
        h = by.setdefault(r["isin"], {"last": "", "symbol": "", "series": "", "symbols": {}, "firsts": {}})
        d = _iso(r["date"])
        h["symbols"][r["symbol"]] = max(h["symbols"].get(r["symbol"], ""), d)
        h["firsts"][r["symbol"]] = min(h["firsts"].get(r["symbol"], d), d)
        if d >= h["last"]:
            h["last"], h["symbol"], h["series"] = d, r["symbol"], r["series"]
    return by


def _row(**kw):
    return {**{c: None for c in COLUMNS}, "name_variants": [], "symbol_spans": [], **kw}


def transform(raw, tables):
    nse, industry, bse, funds = _nse_lists(raw), _industry(raw), _bse(raw), _funds(raw)
    prices, before = tables["prices_raw"], {r["isin"]: r for r in tables["master"]}
    hist = _history(prices)
    today = max([f.day for f in raw.get("n8", [])] + [r["date"] for r in bse.values()] or [""]) or None
    rows: dict[str, dict] = {}
    for r in nse.values():
        if r["isin"]:
            rows[r["isin"]] = _row(isin=r["isin"], kind="stock", name=r["name"], nse_symbol=r["symbol"], series=r["series"], listed_on=r["listed_on"])
    for isin, b in bse.items():
        row = rows.get(isin)
        if row is None:
            row = rows[isin] = _row(isin=isin, kind="stock", name=b["name"], series=b["group"])
        elif b["name"] != row["name"]:
            row["name_variants"].append(b["name"])
        row["bse_code"], row["bse_symbol"] = b["code"], b["symbol"]
    for isin, row in rows.items():
        row["industry"] = industry.get(isin)
        row["yahoo_ticker"] = f"{row['nse_symbol']}.NS" if row["nse_symbol"] else f"{row['bse_code']}.BO"
    for isin, f in funds.items():
        rows[isin] = _row(isin=isin, kind="fund", name=f["name"], amfi_code=f["amfi_code"])
    listed_now = {i for i, r in rows.items() if r["kind"] == "stock"}
    # A stock the lists no longer hold: it traded once (prices_raw) or was in the master before.
    latest = max((h["last"] for h in hist.values()), default="")
    for isin, h in hist.items():
        if isin not in rows and h["last"] < latest:
            rows[isin] = _row(isin=isin, kind="stock", name=h["symbol"], nse_symbol=h["symbol"], series=h["series"], delisted_on=date.fromisoformat(h["last"]),
                              yahoo_ticker=f"{h['symbol']}.NS")
    for isin, row in rows.items():
        h = hist.get(isin)
        if h:
            row["symbol_spans"] = sorted(span(s, h["firsts"][s], last) for s, last in h["symbols"].items())  # the days each symbol meant this stock
            row["name_variants"] += [s for s in h["symbols"] if s != row["nse_symbol"] and s not in row["name_variants"]]
    for isin, old in before.items():
        if isin not in rows:
            rows[isin] = {**_row(), **old, "delisted_on": old["delisted_on"] or (date.fromisoformat(today) if today else None)}
    prev_listed = sum(1 for r in before.values() if r["kind"] == "stock" and r["delisted_on"] is None)
    if prev_listed and len(listed_now) < MIN_KEPT * prev_listed:
        raise RuntimeError(f"the lists hold {len(listed_now)} stocks; the master had {prev_listed} listed: a source came back too small")
    for row in rows.values():
        row["name_variants"] = sorted(set(row["name_variants"]))
    return list(rows.values())


def _mismatches(rows, raw, tables):
    bse = _bse(raw)
    prices = tables["prices_raw"]
    out = []
    latest = max((_iso(r["date"]) for r in prices), default="")
    close = {}
    for r in prices:
        if _iso(r["date"]) == latest and r.get("isin") and (r["series"] == "EQ" or r["isin"] not in close):
            close[r["isin"]] = r["close"]
    for isin, n in close.items():
        b = bse.get(isin)
        if b and b["date"] == latest and n and abs(n - b["close"]) / n > PRICE_TOLERANCE:
            out.append({"kind": "price", "isin": isin, "symbol": b["symbol"], "date": latest, "nse_value": n, "bse_value": b["close"],
                        "detail": f"NSE {n} against BSE {b['close']} on {latest}"})
    known = {r["nse_symbol"] for r in rows if r["nse_symbol"]} | {s for r in rows for s in r["name_variants"]}
    nse = _nse_lists(raw)
    for sym in sorted({r["symbol"] for r in prices if not r.get("isin")} | {s for s, r in nse.items() if not r["isin"]}):
        if not any(r["isin"] for r in prices if r["symbol"] == sym) and sym not in known:
            out.append({"kind": "no_isin", "isin": "", "symbol": sym, "date": "", "nse_value": None, "bse_value": None, "detail": "symbol with no ISIN in any source"})
    return out


def _coverage(rows):
    stocks = [r for r in rows if r["kind"] == "stock"]
    share = lambda col: round(sum(1 for r in stocks if r[col]) / len(stocks), 4) if stocks else 0.0
    return {"nse_symbol": share("nse_symbol"), "bse_code": share("bse_code"), "industry": share("industry")}


def search_rows(rows):
    """[isin, symbol, name, kind, exchange] for every master row."""
    out = []
    for r in rows:
        symbol = r["nse_symbol"] or r["bse_symbol"] or r["amfi_code"] or ""
        exchange = "NSE" if r["nse_symbol"] else "BSE" if r["bse_code"] else "MF" if r["kind"] == "fund" else ""
        out.append([r["isin"], symbol, r["name"], r["kind"], exchange])
    return sorted(out, key=lambda x: (x[3] != "stock", x[1], x[0]))


def _dump(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def search_parts(rows: list[list], as_of: str, limit: int = PART_BYTES) -> dict[str, bytes]:
    """`search.<i>.json`: {part, parts, as_of, rows}, each file under `limit` bytes."""
    chunks: list[list[list]] = [[]]
    size = 0
    for r in rows:
        n = len(_dump(r)) + 1
        if chunks[-1] and size + n > limit - 200:
            chunks.append([])
            size = 0
        chunks[-1].append(r)
        size += n
    return {f"search.{i}.json": _dump({"part": i, "parts": len(chunks), "as_of": as_of, "rows": c}) for i, c in enumerate(chunks)}


def also(rows, raw, tables):
    as_of = max([f.day for f in raw.get("n8", [])] or [""])
    mm = _mismatches(rows, raw, tables)
    cov = _coverage(rows)
    parts = search_parts(search_rows(rows), as_of)
    notes = {"alias_coverage": cov, "mismatches": f"{len(mm)} ({sum(1 for m in mm if m['kind'] == 'price')} price, {sum(1 for m in mm if m['kind'] == 'no_isin')} no ISIN)",
             "search_parts": len(parts)}
    return Extra(tables=((MISMATCHES, mm),), payloads=parts, notes=notes)
