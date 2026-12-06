"""fundamentals: Yahoo's per-stock numbers and profile (source Y1, `v10/finance/quoteSummary`, one call per stock) -> model table
`fundamentals`, one row per stock and field with the source and the day it was read. The weekly group, never the morning one (#436).
Paced as the spike decided (docs/research/yahoo-from-github-runners.md): one call a second, one crumb a run, stop at the first 429.
A stock the source fails on keeps its last values, marked stale. A run that misses more than half the stocks fails loudly.
Always a full sweep: the missing-share rule and the stale marking measure against every listed stock, so a run restricted to a few symbols
would fail falsely or mark the rest stale. Run it whole (`run.yml jobs=fundamentals`), never with `symbols` or `legs`."""
import json
import re
from urllib.parse import quote, unquote

from stockpilot.platform.job import Item, Output, Policy, Session, Source, Window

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
