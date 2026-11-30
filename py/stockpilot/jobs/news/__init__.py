"""The news Job, every 15 minutes: collect public news, rank by source weight, judge each new item once per stock, and
publish. Public data only: no holdings or watchlist ever reaches it.

Items are published as the `news_items` Part, which keeps the items of the last 90 days (as many as fit one Part,
newest first); impact rows go to the Worker's append-only door
`/api/news/impact`, where every consumer reads them. `news_rank.spread()` is gone: a sector tag never makes a row."""
import os
from datetime import datetime, timedelta

from stockpilot.model import client as model_client
from stockpilot.parts import PART_BYTES_OF, _size
from stockpilot.runtime import JobContext
from stockpilot.sources import news_collect as nc

from .impact import judge, unjudged
from .weights import rank_items

KIND = "news"
ITEMS = "news_items"
# Quota: the model gate allows 200 `news_tag` calls a day (api/src/jobs/models.ts). A run judges at most 30 items, so 3
# calls of 10; Haiku, the smallest model (py/stockpilot/model/kinds.py), judges headline-level impact well enough.
MAX_JUDGED_PER_RUN = 30
MODEL_KIND = "news_tag"
# One run publishes at most this many ranked items: 96 runs a day at this size stay inside the dataset's day write budget.
MAX_PUBLISHED = 50


KEEP_DAYS = 90


def keep_recent(published: list[dict], fresh: list[dict], now: datetime) -> list[dict]:
    """The Part's rows: this run's items over what was published before, those inside KEEP_DAYS, newest first, as many
    as fit one Part (the oldest go first)."""
    cutoff = (now - timedelta(days=KEEP_DAYS)).isoformat()
    by_id = {r["id"]: r for r in published}
    by_id.update({r["id"]: r for r in fresh})
    out, size = [], 0
    for r in sorted((r for r in by_id.values() if r["published_at"] >= cutoff), key=lambda r: r["published_at"], reverse=True):
        size += _size(r) + 1
        if size > PART_BYTES_OF[ITEMS] - 100:  # the Part's own braces and key
            break
        out.append(r)
    return out


def item_row(i: dict) -> dict:
    return {"id": i["group_id"], "link": i["link"], "title": i["title"], "source": i["source"],
            "published_at": i["published_at"], "source_count": i["source_count"], "weight": i["weight"]}


class GatedModel:
    """`ask(prompt) -> text` through the Worker's gate (daily cap, answer cache); counts the calls the CLI really made."""

    def __init__(self, ctx: JobContext):
        self.ctx, self.calls = ctx, 0

    def ask(self, prompt: str) -> str:
        def runner(brief: str, model: str) -> str:
            self.calls += 1
            return model_client.run_claude(brief, model)
        return model_client.ask(MODEL_KIND, prompt, client=self.ctx.client, runner=runner).text


def reaching(items: list[dict], universe: list[dict]) -> list[dict]:
    """Only items whose headline names a listed stock are worth model quota; each carries the symbols it names."""
    out = []
    for i in items:
        named = [m["symbol"] for m in nc.match_tickers(i["title"], universe)]
        if named:
            out.append({**i, "named": named})
    return out


def run(ctx: JobContext, *, fetch=None, model=None, article=None, universe=None, now: datetime | None = None) -> str:
    now = now or datetime.now(nc.IST)
    fetch = fetch or _live_fetch()
    if universe is None:
        rows = ctx.client._ok("/api/stocks/universe", None, "GET").get("rows", [])
        universe = [{"symbol": r["symbol"], "exchange": r["exchange"], "name": r["name"], "aliases": r.get("aliases", [])}
                    for r in rows if r["status"] == "listed"]
    reports = []
    for name, url, parse in sources(now, universe):
        try:
            blob = fetch(url)
            if blob is None:  # the server has no such file (404): nothing from this feed, not a failure
                ctx.progress.line(f"feed {name} has nothing right now")
                continue
            reports += parse(blob.decode() if isinstance(blob, bytes) else blob)
        except Exception:  # noqa: BLE001 - one dead feed must not stop the others
            ctx.progress.line(f"feed {name} failed", "fail")
    items = rank_items([{**g, "id": g["group_id"]} for g in nc.group_items(reports)], now)
    fresh = [item_row(i) for i in items[:MAX_PUBLISHED]]
    published = ctx.client._ok("/api/news/items", None, "GET").get("rows", [])
    ctx.publish(ITEMS, fresh, source="nse, bse, publisher feeds", as_of=str(ctx.range.end),
                parts=keep_recent(published, fresh, now))
    judged = 0
    if model is None and os.environ.get(model_client.TOKEN_ENV):
        model = GatedModel(ctx)
    if model is not None:
        have = set(ctx.client._ok("/api/news/judged", None, "GET").get("item_ids", []))
        fresh = reaching(unjudged(items, have), universe)[:MAX_JUDGED_PER_RUN]
        out, answered = judge(fresh, model, nc._ist(now), article)
        if answered:
            ctx.client._ok("/api/news/impact", {"rows": out, "judged_ids": answered})
        judged = len(answered)
    calls = getattr(model, "calls", 0)
    # The Worker's model_usage table counts every claim per day (`/api/model/status`); this line is the per-run share.
    ctx.progress.line(f"model calls this run: {calls}")
    return f"{len(items)} news items ranked, {judged} judged, {calls} model calls"


def sources(now, universe):
    import json
    import urllib.parse
    yield "nse", nc.NSE_PATH, lambda t: nc.parse_nse(json.loads(t))
    yield "bse", nc.BSE_URL.format(d=now.strftime("%Y%m%d")), lambda t: nc.parse_bse(json.loads(t))
    for name, feed in nc.PUBLISHER_FEEDS.items():
        yield name, feed, lambda t, n=name: nc.parse_rss(t, n)
    for q in nc.google_queries(universe, now):
        yield "google", nc.GOOGLE.format(q=urllib.parse.quote(q)), nc.parse_google_rss


def _live_fetch():
    import json

    from stockpilot.sources import http
    from stockpilot.sources.nse_api import Session
    nse = Session()

    def fetch(u):
        if "nseindia" in u:
            return json.dumps(nse.fetch_json(u.split("nseindia.in", 1)[1])).encode()
        return http.fetch(u)
    return fetch
