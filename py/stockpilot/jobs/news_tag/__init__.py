"""news_tag: Haiku tags each new news story of the `events` table to the listed stocks it affects, with a one-line impact in English
and Bengali -> model table `news_tags` (one row per tagged story), the `news` section of the `market` payload (Market & News
tiles) and the `news` section of each stock's payload (that stock's own stories). A Job on the platform (ADR 0018).

The model runs through the model kinds and the Worker's answer gate, with the owners' token (the protected `models` environment,
main only). It reads only public headlines. A story is asked once: the table keeps its tags (an empty list too) and the Job
reads it back. A story the model skips, an answer that is not JSON, or a missing token leaves the story for the next run; the
tiles and the stock news sections are still kept, with what is tagged. Read for rules only: v2's news Job and tagging prompt.
A tag the checks refuse (a symbol not on the master list, a direction or size outside the lists, no English or no Bengali line)
is dropped; the rest of the story's tags stand."""
import json
import re
from datetime import datetime, timedelta

from stockpilot.io.clock import ist_now, ist_text
from stockpilot.jobs.events import for_haiku
from stockpilot.model import client as model_client
from stockpilot.model.client import NoModelToken
from stockpilot.modeljson import json_in
from stockpilot.platform.job import Extra, Output, Section
from stockpilot.prompts import load

AFTER = ("events", "prices_nse", "master")  # the stories, the price day the stock sections join, the master list
READS = ("master", "events", "news_tags")
SOURCES: list = []
KIND = "news_tag"  # the model kind (py/stockpilot/model/kinds.py)

BATCH = 10  # stories a model call judges
TAG_DAYS = 14  # only stories a screen can show are tagged (the stock pane's 14 days)
MAX_TAGGED_PER_RUN = 300  # newest first: 30 calls a run
MARKET_DAYS = 3  # the Market & News tiles: the newest story's day and the two before it
MARKET_TILES = 100  # the owner's cap (29 Nov 2026)
STOCK_STORIES = 20  # the owner's cap per stock (29 Nov 2026)
MAX_TOUCHES = 5
SEP = "|"
DIRECTIONS = ("good", "bad", "mixed")
SIZES = ("small", "medium", "large")
BENGALI = re.compile(r"[ঀ-৿]")

COLUMNS = {"id": "string", "tagged_at": "string", "tags": "string"}  # tags: JSON list of {isin, direction, size, why_en, why_bn}


def asker():
    """`ask(brief) -> text`: Haiku through the Worker's gate (answer cache by brief and day). Where there is no Worker to ask
    (a local run with no address) the Job tags nothing."""
    import os

    from stockpilot.io import Door
    from stockpilot.runtime.client import JobClient

    if not (os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY")):
        raise NoModelToken("no Worker to ask through")
    client = JobClient(Door.from_env())
    return lambda brief: model_client.ask(KIND, brief, client=client).text


def _news(rows: list[dict]) -> list[dict]:
    """The events that are news: an exchange filing is not a story (Today's Events section shows those)."""
    return [r for r in rows if not r["filing_kind"]]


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
    return {r["nse_symbol"]: {"isin": r["isin"], "symbol": r["nse_symbol"], "name": r["name"]}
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


def tag_rows(tables, ask) -> list[dict]:
    """The `news_tags` rows after tagging the stories not yet tagged: those still in the feed, kept ones first."""
    feed = {r["id"]: r for r in _news(tables["events"])}
    board = _main_board(tables["master"])
    by_isin = {s["isin"]: s for s in board.values()}
    rows = [r for r in tables["news_tags"] if r["id"] in feed]
    done = {r["id"] for r in rows}
    todo = [r for r in _newest_first(_recent(list(feed.values()), TAG_DAYS)) if r["id"] not in done and for_haiku(r)][:MAX_TAGGED_PER_RUN]
    prompt = load("news_tag")
    at = ist_text(ist_now())
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        try:
            got = json_in(ask(prompt + "\n\n" + "\n".join(_line(s, by_isin) for s in batch)))
        except NoModelToken:
            break
        except Exception:  # noqa: BLE001, S112 - a bad answer leaves the batch for the next run
            continue
        ids = {s["id"] for s in batch}
        for g in got if isinstance(got, list) else []:
            if isinstance(g, dict) and g.get("id") in ids and g["id"] not in done:
                done.add(g["id"])
                rows.append({"id": g["id"], "tagged_at": at, "tags": json.dumps(_tags_of(g.get("touches"), board), ensure_ascii=False)})
    return rows


def transform(raw, tables):
    try:
        ask = asker()
    except NoModelToken:
        ask = _no_model
    return tag_rows(tables, ask)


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


def _story(r: dict, tags: list[dict], by_isin: dict[str, dict]) -> dict:
    named = [{"symbol": by_isin[t["isin"]]["symbol"], "name": by_isin[t["isin"]]["name"], "direction": t["direction"],
              "why_en": t["why_en"], "why_bn": t["why_bn"]} for t in tags if t["isin"] in by_isin]
    return {"id": r["id"], "title": r["title"], "link": r["url"], "source": r["source"], "source_count": len(r["sources"].split(SEP)),
            "published_at": r["published_at"], "thumbnail": r["thumbnail"], "stocks": sorted(named, key=lambda s: s["symbol"])}


def _tag_map(model) -> dict[str, list[dict]]:
    return {r["id"]: json.loads(r["tags"]) for r in model.rows("news_tags")}


def _by_isin(model) -> dict[str, dict]:
    master = model.rows("master", ["isin", "kind", "series", "nse_symbol", "name", "delisted_on"])
    return {s["isin"]: s for s in _main_board(master).values()}


def build_section(rows: list[dict], tags: dict[str, list[dict]], by_isin: dict[str, dict]) -> dict:
    """The `market.news` section: the newest story's day and the two before it, newest first, at most 100 tiles."""
    shown = _newest_first(_recent(rows, MARKET_DAYS))[:MARKET_TILES]
    return {"as_of": shown[0]["published_at"][:10] if shown else None,
            "stories": [_story(r, tags.get(r["id"], []), by_isin) for r in shown]}


def _market(_rows, model) -> dict:
    """The tiles show India's stories until the World section ships (v4.1 #445); a world story that names a stock still reaches that stock's pane."""
    indian = [r for r in _news(model.rows("events")) if r.get("region") != "world"]
    return build_section(indian, _tag_map(model), _by_isin(model))


def stock_sections(rows: list[dict], tags: dict[str, list[dict]], by_isin: dict[str, dict], day: str) -> dict[str, dict]:
    """`{symbol: body}`: for each stock a story is tagged to, its newest 20 stories of the last 14 days. `day` is the price day the stock sections join."""
    mine: dict[str, list[dict]] = {}
    for r in _newest_first(_recent(rows, TAG_DAYS)):
        for t in tags.get(r["id"], []):
            if t["isin"] in by_isin:
                mine.setdefault(t["isin"], []).append(r)
    return {by_isin[i]["symbol"]: {"as_of": day, "symbol": by_isin[i]["symbol"],
                                   "stories": [_story(r, tags[r["id"]], by_isin) for r in rs[:STOCK_STORIES]]}
            for i, rs in mine.items()}


def _stock_news(model) -> dict[str, dict]:
    rows = _news(model.rows("events"))
    if not rows:
        return {}
    newest = max(_at(r) for r in rows).date()
    days = model.days("prices_raw", since=(newest - timedelta(days=TAG_DAYS)).isoformat())
    return stock_sections(rows, _tag_map(model), _by_isin(model), days[-1]) if days else {}


SECTIONS = (Section("market", "news", _market), Section("stock", "news", _stock_news, stock=True))
