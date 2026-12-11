"""news_tag: Haiku tags each new news story of the `events` table to the listed stocks it affects, with a one-line impact in English
and Bengali -> model table `news_tags` (one row per tagged story), the `news` section of the `market` payload (Market & News
tiles) and the `news` section of each stock's payload (that stock's own stories). A Job on the platform (ADR 0018).

The model runs through the model kinds and the Worker's answer gate, with the owners' token (the protected `models` environment,
main only). It reads only public headlines. A story is asked once: the table keeps its tags (an empty list too) and the Job
reads it back. A story the model skips, an answer that is not JSON, or a missing token leaves the story for the next run; the
tiles and the stock news sections are still kept, with what is tagged. Read for rules only: v2's news Job and tagging prompt.
Ranking (#445, `rank.py`): each published story also carries its source weight, agreement, fade and size; the browser adds closeness and
sorts. A story that moves no listed stock may still name a sector (an industry on the master list); it shows as sector news, with no
direction. Market's news section holds India's and the world's stories; Today's holds the ones that name a stock.
A tag the checks refuse (a symbol not on the master list, a direction or size outside the lists, no English or no Bengali line)
is dropped; the rest of the story's tags stand."""
import json
import os
import re
from datetime import date, datetime, time, timedelta

from stockpilot.io.clock import IST, ist_now, ist_text
from stockpilot.jobs.events import for_haiku, with_kinds
from stockpilot.jobs.prices_nse import PRICED_SERIES
from stockpilot.model import client as model_client
from stockpilot.model.client import NoModelToken
from stockpilot.modeljson import json_in
from stockpilot.platform.job import Extra, Output, Section
from stockpilot.platform.screens import NEWS_DAYS_OVERLAY, NEWS_LATEST_OVERLAY, news_day_overlay_name
from stockpilot.prompts import load

from . import rank

AFTER = ("events", "prices_nse", "master")  # the stories, the price day the stock sections join, the master list
READS = ("master", "events", "news_tags", "prices_raw")
SOURCES: list = []
KIND = "news_tag"  # the model kind (py/stockpilot/model/kinds.py)

BATCH = 10  # stories a model call judges
TAG_DAYS = 14  # a story is tagged while it is fresh: only the last 14 days (a 15-minute refresh tags each one as it arrives)
MAX_TAGGED_PER_RUN = 300  # newest first: 30 calls a run
LIMIT_ENV = "NEWS_TAG_LIMIT"  # the 15-minute refresh (#446) lowers it: 24 runs a day x 4 calls
MARKET_DAYS = 3  # the Market & News tiles: the newest story's day and the two before it
MARKET_TILES = 100  # the owner's cap (29 Nov 2026): the newest stories that name no stock
MARKET_STOCK_TILES = 300  # every story that names a stock is kept (the Market & News cards list all of a stock's stories), up to this many
STOCK_DAYS = 180  # a stock keeps its stories this long; older ones are in the news archive, by day (#458)
STOCK_STORIES = 40  # per stock: the stock pane shows the newest few and the older ones under "older stories" (#458)
DAY_STORIES = 500  # a day of the archive holds at most this many stories (a busy day is a few hundred)
MAX_TOUCHES = 5
SEP = "|"
DIRECTIONS = ("good", "bad", "mixed")
SIZES = ("small", "medium", "large")
BENGALI = re.compile(r"[ঀ-৿]")

COLUMNS = {"id": "string", "tagged_at": "string", "tags": "string", "sector": "string"}  # tags: JSON list of {isin, direction, size, why_en, why_bn}; sector: "" or an industry of the master list


def asker():
    """`ask(brief) -> text`: Haiku through the Worker's gate (answer cache by brief and day). Where there is no Worker to ask
    (a local run with no address) the Job tags nothing."""
    return model_client.gated_asker(KIND)


def _news(rows: list[dict]) -> list[dict]:
    """The events that are news: an exchange filing is not a story (Today's Events section shows those). Rows stored before the table had `source_kind` and `region` take the values `events` gives them."""
    return [with_kinds(r) for r in rows if not r["filing_kind"]]


def _at(row: dict) -> datetime:
    return datetime.fromisoformat(row["published_at"])


def _newest_first(rows: list[dict]) -> list[dict]:
    return sorted(rows, key=lambda r: (_at(r), r["id"]), reverse=True)


def _recent(rows: list[dict], days: int) -> list[dict]:
    """The newest story's day and the days-1 before it."""
    if not rows:
        return []
    newest = max(_at(r) for r in rows).date()
    since = (newest - timedelta(days=days - 1)).isoformat()
    return [r for r in rows if r["published_at"][:10] >= since]


def _main_board(master: list[dict]) -> dict[str, dict]:
    """symbol -> {isin, symbol, name} of the main-board stocks still listed (the only ones a tag can name)."""
    return {r["nse_symbol"]: {"isin": r["isin"], "symbol": r["nse_symbol"], "name": r["name"], "sector": r.get("industry") or None}
            for r in master if r["kind"] == "stock" and r["series"] == "EQ" and r["nse_symbol"] and not r["delisted_on"]}


def _line(story: dict, by_isin: dict[str, dict]) -> str:
    named = sorted(by_isin[i]["symbol"] for i in filter(None, story["isins"].split(SEP)) if i in by_isin)
    return f"id:{story['id']}|{story['title'].replace(SEP, '/')}|{story['source']}" + (f"|stocks:{','.join(named)}" if named else "")


def _touch(t, board: dict[str, dict]) -> dict | None:
    if not isinstance(t, dict):
        return None
    stock = board.get(str(t.get("symbol", "")).upper())
    en, bn = t.get("why_en"), t.get("why_bn")
    if not stock or t.get("direction") not in DIRECTIONS or t.get("size") not in SIZES:
        return None
    if not isinstance(en, str) or not en.strip() or not isinstance(bn, str) or not BENGALI.search(bn):
        return None
    return {"isin": stock["isin"], "direction": t["direction"], "size": t["size"], "why_en": en.strip(), "why_bn": bn.strip()}


def _tags_of(touches, board: dict[str, dict]) -> list[dict]:
    out: dict[str, dict] = {}
    for t in touches if isinstance(touches, list) else []:
        got = _touch(t, board)
        if got:
            out.setdefault(got["isin"], got)
    return list(out.values())[:MAX_TOUCHES]


def limit_of(env) -> int:
    """Stories a run may ask the model about: the whole-run default, or `NEWS_TAG_LIMIT` (the 15-minute refresh sets 40, so 4 calls a run)."""
    return int(env.get(LIMIT_ENV) or MAX_TAGGED_PER_RUN)


def tag_rows(tables, ask, limit: int = MAX_TAGGED_PER_RUN) -> list[dict]:
    """The `news_tags` rows after tagging the stories not yet tagged, at most `limit` of them newest first (the rest wait for the next run): those still in the feed, kept ones first."""
    feed = {r["id"]: r for r in _news(tables["events"])}
    board = _main_board(tables["master"])
    by_isin = {s["isin"]: s for s in board.values()}
    rows = [r for r in tables["news_tags"] if r["id"] in feed]
    done = {r["id"] for r in rows}
    todo = [r for r in _newest_first(_recent(list(feed.values()), TAG_DAYS)) if r["id"] not in done and for_haiku(r)][:limit]
    industries = {r["industry"] for r in tables["master"] if r.get("industry")}
    prompt = load("news_tag")
    at = ist_text(ist_now())
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        try:
            got = json_in(ask(prompt + "\n\nsectors: " + ", ".join(sorted(industries)) + "\n\n" + "\n".join(_line(s, by_isin) for s in batch)))
        except NoModelToken:
            break
        except Exception:  # noqa: BLE001, S112 - a bad answer leaves the batch for the next run
            continue
        ids = {s["id"] for s in batch}
        for g in got if isinstance(got, list) else []:
            if isinstance(g, dict) and g.get("id") in ids and g["id"] not in done:
                done.add(g["id"])
                sector = g.get("sector")
                rows.append({"id": g["id"], "tagged_at": at, "tags": json.dumps(_tags_of(g.get("touches"), board), ensure_ascii=False),
                             "sector": sector if sector in industries else ""})
    return rows


def transform(raw, tables):
    try:
        ask = asker()
    except NoModelToken:
        ask = _no_model
    return tag_rows({**tables, "news_tags": [{**r, "sector": r.get("sector") or ""} for r in tables["news_tags"]]}, ask, limit_of(os.environ))  # a row from before `sector` has none


def _no_model(_brief):
    raise NoModelToken("no model")


def _valid(rows, raw):
    for r in rows:
        try:
            tags = json.loads(r["tags"])
        except ValueError:
            return f"story {r['id']} has unreadable tags"
        if not isinstance(tags, list) or any(set(t) != {"isin", "direction", "size", "why_en", "why_bn"} for t in tags):
            return f"story {r['id']} has tags of the wrong shape"
    return None


# Not cumulative: each run's rows are the whole table (the kept tags and the new ones), and the Job reads it back through READS.
OUTPUT = Output(table="news_tags", key=("id",), columns=COLUMNS, invariants=(_valid,), cumulative=False)


def also(rows, raw, tables):
    asked = len(rows) - sum(1 for r in tables["news_tags"] if r["id"] in {x["id"] for x in rows})
    return Extra(notes={"tagged": f"{len(rows)} stories tagged ({asked} new), {sum(1 for r in rows if r['tags'] != '[]')} touching a stock"})


def _story(r: dict, tags: list[dict], by_isin: dict[str, dict], sector: str, now: datetime) -> dict:
    named = [{"symbol": by_isin[t["isin"]]["symbol"], "isin": t["isin"], "name": by_isin[t["isin"]]["name"], "sector": by_isin[t["isin"]]["sector"],
              "direction": t["direction"], "size": t["size"], "why_en": t["why_en"], "why_bn": t["why_bn"]} for t in tags if t["isin"] in by_isin]
    age = (now - _at(r)).total_seconds() / 3600
    kind = r["source_kind"]
    return {"id": r["id"], "title": r["title"], "link": r["url"], "source": r["source"], "source_count": len(r["sources"].split(SEP)),
            "published_at": r["published_at"], "thumbnail": r["thumbnail"], "kind": kind, "region": r["region"], "weight": rank.weight(kind),
            "fade": round(rank.fade(age), 4), "slow_fade": round(rank.slow_fade(age), 4), "size": rank.size_of(tags) if named else None,
            "sector": sector or None, "stocks": sorted(named, key=lambda s: s["symbol"])}


def _tag_map(model) -> dict[str, list[dict]]:
    return {r["id"]: json.loads(r["tags"]) for r in model.rows("news_tags")}


def _sector_map(model) -> dict[str, str]:
    """story id -> the sector the model named for it ("" when none)."""
    return {r["id"]: r.get("sector") or "" for r in model.rows("news_tags")}


def _by_isin(model) -> dict[str, dict]:
    master = model.rows("master", ["isin", "kind", "series", "nse_symbol", "name", "delisted_on", "industry"])
    return {s["isin"]: s for s in _main_board(master).values()}


def _sectors_named(stories: list[dict], by_isin: dict[str, dict]) -> dict[str, list[str]]:
    """{sector: its stocks' symbols} for every sector a shown story names, so the browser can tell which stories reach a sector we hold."""
    named = {s for st in stories for s in [st["sector"], *(x["sector"] for x in st["stocks"])] if s}
    return {sec: sorted(s["symbol"] for s in by_isin.values() if s["sector"] == sec) for sec in sorted(named)}


QUOTE_DAYS = 10  # the last close of a stock is looked for this far back (a long holiday weekend and a halted stock still find one)


def _quotes(model, symbols: set[str]) -> dict[str, dict]:
    """{symbol: {close, prev_close, as_of}} for the given stocks: the last close the cards of stocks we neither hold nor watch show (the owner's own rows
    carry theirs). Reads only the last `QUOTE_DAYS` days of `prices_raw`, whose `prev_close` is the exchange's own (the stock head's rule)."""
    since = (ist_now().date() - timedelta(days=QUOTE_DAYS)).isoformat()
    rank = {s: i for i, s in enumerate(PRICED_SERIES)}
    best: dict[str, tuple] = {}
    for r in model.rows("prices_raw", ["date", "symbol", "series", "close", "prev_close"], since=since):
        if r["symbol"] in symbols and r["series"] in rank and r["close"]:
            key = (r["date"], -rank[r["series"]])
            if r["symbol"] not in best or key > best[r["symbol"]][0]:
                best[r["symbol"]] = (key, r)
    return {sym: {"close": r["close"], "prev_close": r["prev_close"] or None, "as_of": str(r["date"])} for sym, (_, r) in best.items()}


def build_section(rows: list[dict], tags: dict[str, list[dict]], by_isin: dict[str, dict], sectors: dict[str, str], now: datetime, quotes=None) -> dict:
    """The `market.news` section: the newest story's day and the two before it, newest first: every story that names a stock (up to 300) and the newest 100 others, each with the numbers the
    browser ranks by (`rank.py`) and, under `sectors`, the stocks of every sector the tiles name. `now` is the moment the fade is read at."""
    recent = _newest_first(_recent(rows, MARKET_DAYS))
    names_stock = [bool(by_isin.keys() & {t["isin"] for t in tags.get(r["id"], [])}) for r in recent]
    named = [r for r, n in zip(recent, names_stock) if n][:MARKET_STOCK_TILES]
    other = [r for r, n in zip(recent, names_stock) if not n][:MARKET_TILES]
    shown = _newest_first(named + other)
    stories = [_story(r, tags.get(r["id"], []), by_isin, sectors.get(r["id"], ""), now) for r in shown]
    named_symbols = {x["symbol"] for st in stories for x in st["stocks"]}
    return {"as_of": shown[0]["published_at"][:10] if shown else None, "ranked_at": ist_text(now), "stories": stories,
            "sectors": _sectors_named(stories, by_isin), "prices": quotes(named_symbols) if quotes else {}}


def stock_sections(rows: list[dict], tags: dict[str, list[dict]], by_isin: dict[str, dict], day: str, now: datetime) -> dict[str, dict]:
    """`{symbol: body}`: for each stock a story is tagged to, its newest 40 stories of the last 180 days. `day` is the price day the stock sections join."""
    mine: dict[str, list[dict]] = {}
    for r in _newest_first(_recent(rows, STOCK_DAYS)):
        for t in tags.get(r["id"], []):
            if t["isin"] in by_isin:
                mine.setdefault(t["isin"], []).append(r)
    return {by_isin[i]["symbol"]: {"as_of": day, "symbol": by_isin[i]["symbol"],
                                   "stories": [_story(r, tags[r["id"]], by_isin, "", now) for r in rs[:STOCK_STORIES]]}
            for i, rs in mine.items()}


def _market(_rows, model) -> dict:
    """India's and the world's stories: the browser sorts them into your stocks, Indian market and world."""
    return build_section(_news(model.rows("events")), _tag_map(model), _by_isin(model), _sector_map(model), ist_now(), lambda syms: _quotes(model, syms))


def _today(_rows, model) -> dict:
    """The stories that name a stock, for Today's "In the news". The owner's stocks are found by name, so no sector list goes with them."""
    by_isin, tags = _by_isin(model), _tag_map(model)
    named = [r for r in _news(model.rows("events")) if any(t["isin"] in by_isin for t in tags.get(r["id"], []))]
    return {**build_section(named, tags, by_isin, {}, ist_now()), "sectors": {}}


def _stock_news(model) -> dict[str, dict]:
    rows = _news(model.rows("events"))
    if not rows:
        return {}
    newest = max(_at(r) for r in rows).date()
    days = model.days("prices_raw", since=(newest - timedelta(days=TAG_DAYS)).isoformat())
    return stock_sections(rows, _tag_map(model), _by_isin(model), days[-1], ist_now()) if days else {}


def archive_overlays(model) -> dict[str, dict]:
    """The news archive (#458): `news.<day>` for each day that holds news (the market section's shape, every story of the day, faded as at the
    day's end so a finished day's bundle never changes again) and `news-days`, the days newest first with their story counts. The index comes
    first: when a run may write only so many, the newest days follow it. Ranking and closeness work as on Market (the browser adds closeness)."""
    rows, tags, by_isin, sectors = _news(model.rows("events")), _tag_map(model), _by_isin(model), _sector_map(model)
    by_day: dict[str, list[dict]] = {}
    for r in rows:
        by_day.setdefault(r["published_at"][:10], []).append(r)
    days, out = [], {}
    for day in sorted(by_day, reverse=True):
        end = datetime.combine(date.fromisoformat(day) + timedelta(days=1), time(), tzinfo=IST)
        stories = [_story(r, tags.get(r["id"], []), by_isin, sectors.get(r["id"], ""), end) for r in _newest_first(by_day[day])[:DAY_STORIES]]
        days.append({"day": day, "count": len(stories)})
        out[news_day_overlay_name(day)] = {"as_of": day, "ranked_at": ist_text(end), "stories": stories, "sectors": _sectors_named(stories, by_isin)}
    return {NEWS_DAYS_OVERLAY: {"days": days}, **out} if days else {}


def overlays(model) -> dict[str, dict]:
    """What the Job serves beside the screens: the latest news (#446: the market section as it stands, first so a capped catch-up never
    leaves it out, rewritten by the 15-minute refresh when a story arrives) and the archive (#458)."""
    archive = archive_overlays(model)
    return {NEWS_LATEST_OVERLAY: _market(None, model), **archive} if archive else {}


OVERLAYS = overlays

SECTIONS = (Section("market", "news", _market), Section("today", "news", _today), Section("stock", "news", _stock_news, stock=True))
