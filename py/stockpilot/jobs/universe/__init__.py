"""The universe Job: every NSE, NSE SME, BSE and BSE SME stock, published as the `universe` dataset.

Public lists only. A stock that dropped off the lists stays, marked delisted (a name change keeps both names), so an old
holding still opens. A list that comes back far too small fails the Job instead of replacing a good universe."""
import base64
import gzip
import hashlib
import json
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone

from stockpilot.runtime import JobContext
from stockpilot.sources import search_index as si
from stockpilot.sources.marketdata import BSE_URL
from stockpilot.sources.universe import EQUITY_L, SME_L

KIND = DATASET = "universe"
IST = timezone(timedelta(hours=5, minutes=30))


def to_rows(entries: list[dict], previous: list[dict]) -> list[dict]:
    """Today's entries as `universe` rows, plus every earlier stock not listed today, marked delisted."""
    rows = {}
    for e in entries:
        rid = f"{e['exchange']}:{e['symbol']}"
        rows[rid] = {"id": rid, "symbol": e["symbol"], "exchange": e["exchange"], "segment": e["segment"], "name": e["name"],
                     "isin": e["isin"] or "", "aliases": "|".join(e["aliases"]), "status": "listed"}
    for p in previous:
        row = rows.get(p["id"])
        if row is None:
            rows[p["id"]] = {**p, "status": "delisted"}
        elif p["name"] != row["name"]:  # renamed: the old name stays searchable
            names = [a for a in [*p.get("aliases", "").split("|"), p["name"], *row["aliases"].split("|")] if a]
            row["aliases"] = "|".join(dict.fromkeys(n for n in names if n != row["name"]))
    return [rows[k] for k in sorted(rows)]


def build(fetch: Callable[[str], bytes | None], today: date, previous: list[dict], days: int = 7, min_main: int = si.MIN_MAIN) -> list[dict]:
    bse_days = [fetch(BSE_URL.format(day=today - timedelta(days=i))) for i in range(days)]
    idx = si.build_index({"nse_main": fetch(EQUITY_L) or b"", "nse_sme": fetch(SME_L), "bse_days": bse_days,
                          "built_at": datetime.now(IST).isoformat(timespec="seconds"), "min_main": min_main})
    return to_rows(idx["entries"], previous)


STOCKLIST = "stocklist"


def stocklist_file(rows: list[dict], run_id: str, as_of: str) -> tuple[bytes, dict]:
    """The published stock list: symbol, name, exchange, segment, aliases and status of every stock, in symbol order.
    Returns the gzip bytes and {name, sha256, rows}; the name carries the hash of the uncompressed JSON. Deterministic."""
    slim = [{k: r[k] for k in ("symbol", "name", "exchange", "segment", "aliases", "status")} for r in rows]
    slim.sort(key=lambda r: (r["symbol"], r["exchange"]))
    body = json.dumps({"run_id": run_id, "as_of": as_of, "rows": slim}, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    sha = hashlib.sha256(body).hexdigest()
    return gzip.compress(body, 9, mtime=0), {"name": f"{STOCKLIST}.{sha[:12]}.json", "sha256": sha, "rows": len(slim)}


def publish_stocklist(ctx: JobContext, rows: list[dict]) -> None:
    """Publish the list as a file the browser searches itself. A failure here fails the Job, but the `universe` rows are already published."""
    from stockpilot.io.clock import ist_now, ist_text
    as_of = str(ctx.range.end)
    gz, file = stocklist_file(rows, ctx.run_id, as_of)
    ctx.client._ok("/api/stocks/list-file", {"name": file["name"], "sha256": file["sha256"], "run_id": ctx.run_id,
                                              "gz_b64": base64.b64encode(gz).decode()})
    out = ctx.client.publish_finish(STOCKLIST, ctx.run_id, source="exchange lists", fetched_at=ist_text(ist_now()), as_of=as_of, file=file)
    ctx.progress.line(f"{STOCKLIST}: {file['rows']} stocks, {len(gz) // 1024} KB, {'published' if out.get('published') else 'not published'}",
                      "ok" if out.get("published") else "fail")
    if not out.get("published"):
        raise RuntimeError(out.get("reason") or "the stock list file was not published")


def run(ctx: JobContext, fetch: Callable[[str], bytes | None] | None = None) -> str:
    if fetch is None:
        from stockpilot.sources.http import fetch
    try:
        previous = ctx.client._ok("/api/stocks/universe", None, "GET").get("rows", [])
    except RuntimeError:
        previous = []
    rows = build(fetch, ctx.range.end, previous)
    gone = sum(r["status"] == "delisted" for r in rows)
    ctx.progress.line(f"{len(rows)} stocks, {gone} no longer listed")
    ctx.publish(DATASET, rows, source="exchange lists", as_of=str(ctx.range.end))
    publish_stocklist(ctx, rows)
    return f"published {len(rows)} stocks and the stock list file"
