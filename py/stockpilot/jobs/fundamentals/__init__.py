"""fundamentals: Yahoo's per-stock numbers and profile (source Y1, `v10/finance/quoteSummary`, one call per stock) -> model table
`fundamentals`, one row per stock and field with the source and the day it was read. The weekly group, never the morning one (#436).
Paced as the spike decided (docs/research/yahoo-from-github-runners.md): one call a second, one crumb a run, stop at the first 429.
A stock the source fails on keeps its last values, marked stale. A run that misses more than half the stocks fails loudly.
Always a full sweep: the missing-share rule and the stale marking measure against every listed stock, so a run restricted to a few symbols
would fail falsely or mark the rest stale. Run it whole (`run.yml jobs=fundamentals`), never with `symbols` or `legs`."""
import json
import re
from urllib.parse import quote, unquote

from stockpilot.jobs.stock_chart import actions_by_isin, one_per_day, stocks_by_isin
from stockpilot.platform.job import Item, Output, Policy, Section, Session, Source, Window

from . import valuation

HOST = "https://query2.finance.yahoo.com"
COOKIE_PAGE = "https://finance.yahoo.com/quote/{symbol}"
CRUMB = "https://query1.finance.yahoo.com/v1/test/getcrumb"
MODULES = "assetProfile,summaryDetail,defaultKeyStatistics,price,financialData"
BROWSER = {"user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
MAX_MISSING = 0.5  # share of the listed stocks that may be missing before the run fails
SOURCE = "yahoo"

POLICY = Policy(min_interval=1.0, retries=3, backoff=5.0, breaker=5, halt=(429,), headers=BROWSER,
                reject=lambda r: "HTML page instead of an answer" if r.body[:5].lower() in (b"<!doc", b"<html") else None)


def signin(get) -> Session:
    """The cookie from a finance page, then the crumb that goes with it."""
    page = get(COOKIE_PAGE.format(symbol="RELIANCE.NS"))
    cookie = "; ".join(c.split(";")[0].strip() for c in page.headers.get("set-cookie", "").split("\n") if "=" in c)
    if not cookie:
        raise RuntimeError("no cookie")
    crumb = get(CRUMB, {"cookie": cookie})
    if crumb.status != 200 or not crumb.body.strip():
        raise RuntimeError(f"no crumb (HTTP {crumb.status})")
    return Session(headers={"cookie": cookie}, params={"crumb": crumb.body.decode().strip()})


def summary_urls(symbol: str, window: Window):
    yield Item(f"{HOST}/v10/finance/quoteSummary/{quote(symbol, safe='')}.NS?modules={MODULES}", window.end)


SOURCES = [Source("y1", symbol_urls=summary_urls, policy=POLICY, signin=signin)]
READS = ("master", "fundamentals")

# field -> (module, key, scale). A fraction Yahoo gives (0.52) is stored as a percent (52).
NUMBERS = {
    "market_cap": ("price", "marketCap", 1), "pe": ("summaryDetail", "trailingPE", 1), "pb": ("defaultKeyStatistics", "priceToBook", 1),
    "eps": ("defaultKeyStatistics", "trailingEps", 1), "beta": ("defaultKeyStatistics", "beta", 1), "dividend": ("summaryDetail", "dividendRate", 1),
    "week52_low": ("summaryDetail", "fiftyTwoWeekLow", 1), "week52_high": ("summaryDetail", "fiftyTwoWeekHigh", 1),
    "insider_pct": ("defaultKeyStatistics", "heldPercentInsiders", 100), "profit_margin": ("financialData", "profitMargins", 100),
    "operating_margin": ("financialData", "operatingMargins", 100), "debt_to_equity": ("financialData", "debtToEquity", 1),
}
TEXTS = {"sector": ("assetProfile", "sector"), "industry": ("assetProfile", "industry"), "profile": ("assetProfile", "longBusinessSummary")}

COLUMNS = {"isin": "string", "symbol": "string", "field": "string", "number": "float64", "text": "string", "source": "string", "as_of": "date", "stale": "int64"}
OUTPUT = Output(table="fundamentals", key=("isin", "field"), columns=COLUMNS)


def _raw(value):
    return value.get("raw") if isinstance(value, dict) else value


def _fields(body: bytes) -> dict[str, tuple[float | None, str | None]]:
    """{field: (number, text)} for what one quoteSummary answer holds; {} for an error answer or a stock Yahoo does not know."""
    try:
        result = (json.loads(body).get("quoteSummary") or {}).get("result")
    except ValueError:
        return {}
    if not result:
        return {}
    mods = result[0]
    out: dict[str, tuple[float | None, str | None]] = {}
    for name, (mod, key, scale) in NUMBERS.items():
        v = _raw((mods.get(mod) or {}).get(key))
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            out[name] = (v * scale if scale != 1 else float(v), None)
    for name, (mod, key) in TEXTS.items():
        v = (mods.get(mod) or {}).get(key)
        if isinstance(v, str) and v.strip():
            out[name] = (None, v.strip())
    return out


def _symbol(url: str) -> str:
    return unquote(re.search(r"quoteSummary/(.+?)\.NS\?", url).group(1))


def transform(raw, tables):
    previous = {(r["isin"], r["field"]): r for r in tables["fundamentals"]}
    listed = {r["nse_symbol"]: r["isin"] for r in tables["master"] if r["kind"] == "stock" and r["nse_symbol"] and r["delisted_on"] is None}
    rows: list[dict] = []
    got: set[tuple[str, str]] = set()
    answered: set[str] = set()
    for f in raw.get("y1", []):
        symbol, fields = _symbol(f.url), _fields(f.body)
        if fields and symbol in listed:
            answered.add(symbol)
        for name, (number, text) in fields.items() if symbol in listed else ():
            got.add((listed[symbol], name))
            rows.append({"isin": listed[symbol], "symbol": symbol, "field": name, "number": number, "text": text, "source": SOURCE, "as_of": f.day, "stale": 0})
    missing = len(set(listed) - answered)
    if listed and missing / len(listed) > MAX_MISSING:
        raise RuntimeError(f"fundamentals: {missing} of {len(listed)} listed stocks missing from {SOURCE}, over the limit of {MAX_MISSING:.0%}; the table is unchanged")
    rows += [{**r, "stale": 1} for k, r in previous.items() if k not in got and not r["stale"]]  # the last value stays, marked stale
    return rows


CRORE = 1e7  # rupees
ABOUT_MAX = 240  # characters of the one sentence about the company


_ABBREVIATIONS = ("ltd", "inc", "co", "corp", "pvt", "plc", "no", "st", "mr", "dr")  # a full stop after these does not end a sentence


def first_sentence(text: str, limit: int = ABOUT_MAX) -> str:
    """The first sentence of a company profile, cut at a word with an ellipsis when it runs past `limit`. "Ltd." and "Inc." do not end it."""
    end = next((m.start() for m in re.finditer(r"\. ", text) if not text[:m.start()].lower().endswith(tuple(f" {a}" for a in _ABBREVIATIONS))), -1)
    sentence = text if end < 0 else text[:end + 1]
    if len(sentence) <= limit:
        return sentence.strip()
    return sentence[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "…"


def _by_stock(model) -> dict[str, dict[str, dict]]:
    out: dict[str, dict[str, dict]] = {}
    for r in model.rows("fundamentals", ["symbol", "field", "number", "text", "as_of", "stale"]):
        out.setdefault(r["symbol"], {})[r["field"]] = r
    return out


def _dated(fields: dict[str, dict], names: tuple[str, ...]) -> tuple[str, bool]:
    """The oldest day among the figures a section shows, and whether any was kept from an earlier read."""
    used = [fields[n] for n in names if n in fields]
    return str(min(r["as_of"] for r in used)), any(r["stale"] for r in used)


def numbers_of(fields: dict[str, dict], symbol: str) -> dict | None:
    cap, low, high = (fields.get(n) for n in ("market_cap", "week52_low", "week52_high"))
    week52 = {"low": low["number"], "high": high["number"]} if low and high else None
    if not cap and not week52:
        return None
    as_of, stale = _dated(fields, ("market_cap", "week52_low", "week52_high"))
    return {"as_of": as_of, "symbol": symbol, "market_cap_cr": round(cap["number"] / CRORE, 1) if cap else None, "week52": week52, "stale": stale}


def facts_of(fields: dict[str, dict], symbol: str) -> dict | None:
    names = ("sector", "industry", "profile", "insider_pct")
    if not any(n in fields for n in names):
        return None
    as_of, stale = _dated(fields, names)
    text = lambda n: (fields[n]["text"] if n in fields else None)  # noqa: E731
    return {"as_of": as_of, "symbol": symbol, "sector": text("sector"), "industry": text("industry"),
            "about": first_sentence(text("profile")) if text("profile") else None,
            "insiders_pct": fields["insider_pct"]["number"] if "insider_pct" in fields else None, "stale": stale}


def _section(build):
    def go(model) -> dict[str, dict]:
        bodies = ((symbol, build(fields, symbol)) for symbol, fields in _by_stock(model).items())
        return {symbol: body for symbol, body in bodies if body}
    return go


def _valuation(model) -> dict[str, dict]:
    """The `valuation` section: Yahoo's PE (and sector) of each stock against its own quarter-end history (`results`, `prices_raw`) and its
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
