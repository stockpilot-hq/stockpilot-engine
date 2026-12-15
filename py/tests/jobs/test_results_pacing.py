"""results pacing (#655, spec #640, folds in #536): how many requests and how much paced time the results Job's first full pass and a steady-state
day take over a whole market (2,600 stocks), counted with a fake clock that the client's pacing moves, never waited for. The market is made here in
the shape of the recorded answers (the old index by date range, the integrated filing with 20 rows a page, XBRL files), so the counts are those of
the Job's real requests. Request latency is not simulated: the numbers are the pacing floor, what the source's `min_interval`s add up to."""
import re
from datetime import date, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
from stockpilot.jobs import results
from stockpilot.platform import Job, run
from stockpilot.platform.client import Response
from stockpilot.platform.releases import DirReleases

STOCKS = 2600
SYMBOLS = [f"S{i:04d}" for i in range(STOCKS)]
TIME_BOX = 190 * 60  # seconds: the results workflow's `--job-minutes 190`
FIRST_PASS_DAY, STEADY_DAY = "2026-12-02", "2026-12-03"
PAGE = 20  # rows an integrated-filing page shows

OLD_QUARTERS = ["2024-09-30"]  # the old index's filings: each stock files this one, 40 days after the quarter ends
INTEGRATED_QUARTERS = ["2026-06-30", "2026-09-30"]
GOVERNANCE_FILINGS = 20  # filings of the integrated index that are not results (the real index mixes them in: 22 rows for two years of one stock)


def _filed(quarter: str, i: int) -> date:
    return date.fromisoformat(quarter) + timedelta(days=40 + i % 30)  # the stocks spread over a month, as in a results season


def _stamp(d: date) -> str:
    return datetime(d.year, d.month, d.day, 10, 0, 0).strftime("%d-%b-%Y %H:%M:%S")


def market():
    """(old rows, integrated rows), each (day filed, row)."""
    old, integrated = [], []
    for i, symbol in enumerate(SYMBOLS):
        for q in OLD_QUARTERS:
            d = _filed(q, i)
            old.append((d, {"symbol": symbol, "toDate": date.fromisoformat(q).strftime("%d-%b-%Y").upper(), "broadCastDate": _stamp(d), "consolidated": "Consolidated",
                            "xbrl": f"https://files.test/old/{symbol}_{q}.xml"}))
        for q in INTEGRATED_QUARTERS:
            d = _filed(q, i)
            integrated.append((d, {"symbol": symbol, "type": "Integrated Filing- Financial", "qe_Date": date.fromisoformat(q).strftime("%d-%b-%Y").upper(),
                                   "creation_Date": _stamp(d), "consolidated": "Consolidated", "type_Sub": "New", "xbrl": f"https://files.test/if/{symbol}_{q}.xml"}))
        for n in range(GOVERNANCE_FILINGS):
            d = date(2025, 2, 1) + timedelta(days=(i + n * 37) % 650)
            integrated.append((d, {"symbol": symbol, "type": "Integrated Filing- Governance", "qe_Date": "31-MAR-2025", "creation_Date": _stamp(d), "xbrl": f"https://files.test/gov/{symbol}_{n}.xml"}))
    return old, integrated


class Clock:
    """Time that only `sleep` moves."""

    def __init__(self):
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds


def source_of(url: str) -> str:
    if "/api/corporates-financial-results" in url:
        return "old index"
    if "/api/integrated-filing-results" in url:
        return "integrated index"
    return "xbrl"


class World:
    """The source: answers by address, and counts what it was asked."""

    def __init__(self):
        self.old, self.integrated = market()
        self.asked: list[str] = []

    def __call__(self, req):
        self.asked.append(req.url)
        kind = source_of(req.url)
        if kind == "xbrl":
            return Response(200, b"<xbrl/>")
        q = {k: v[0] for k, v in parse_qs(urlparse(req.url).query).items()}
        lo, hi = (datetime.strptime(q[k], "%d-%m-%Y").date() for k in ("from_date", "to_date"))
        rows = self.old if kind == "old index" else self.integrated
        mine = [r for d, r in rows if lo <= d <= hi and ("symbol" not in q or r["symbol"] == q["symbol"])]
        if kind == "old index":
            import json

            return Response(200, json.dumps(mine).encode())
        import json

        page = int(q.get("page", 1))
        return Response(200, json.dumps({"data": mine[(page - 1) * PAGE:page * PAGE], "totalCount": len(mine)}).encode())

    def counts(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for url in self.asked:
            out[source_of(url)] = out.get(source_of(url), 0) + 1
        return out


def go(store, world, clock, end, symbols=SYMBOLS, **kw):
    [rep] = run([Job.from_module("results", results)], releases=store, env={}, end=end, symbols=symbols, sleep=clock.sleep, clock=clock, transport=world, workers=1, **kw)
    return rep


def measured(store, world, clock, end, **kw):
    before_asked, before_time = len(world.asked), clock.now
    rep = go(store, world, clock, end, **kw)
    return rep, len(world.asked) - before_asked, clock.now - before_time


@pytest.fixture(scope="module")
def passes(tmp_path_factory):
    store, world, clock = DirReleases(tmp_path_factory.mktemp("results")), World(), Clock()
    first, first_requests, first_seconds = measured(store, world, clock, FIRST_PASS_DAY)
    mark = len(world.asked)
    steady, steady_requests, steady_seconds = measured(store, world, clock, STEADY_DAY)
    print(f"\nRESULTS PACING first pass: {first_requests} requests, {first_seconds:.0f} s simulated ({first_seconds / 60:.0f} min); by source {World.counts(type('W', (), {'asked': world.asked[:mark]})())}")
    print(f"RESULTS PACING steady-state day: {steady_requests} requests, {steady_seconds:.0f} s simulated ({steady_seconds / 60:.1f} min) of a {TIME_BOX / 60:.0f} min time box; by source {World.counts(type('W', (), {'asked': world.asked[mark:]})())}")
    return dict(first=first, steady=steady, first_seconds=first_seconds, steady_seconds=steady_seconds, world=world, mark=mark)


def test_a_steady_state_day_takes_under_half_the_time_box(passes):
    assert passes["first"].ok, passes["first"].error
    assert passes["steady"].ok, passes["steady"].error
    assert passes["steady_seconds"] < TIME_BOX / 2


def test_a_steady_state_day_asks_the_integrated_index_once_for_the_whole_market_not_once_a_stock(passes):
    day = passes["world"].asked[passes["mark"]:]
    index = [u for u in day if source_of(u) == "integrated index"]
    assert len(index) < 20 and not any("symbol=" in u for u in index)
    assert not [u for u in day if source_of(u) == "old index"]  # the old index is final: no later run asks it


def test_the_first_pass_stays_resumable_per_batch_of_stocks(tmp_path):
    store, world, clock = DirReleases(tmp_path), World(), Clock()
    some = SYMBOLS[:120]  # three batches of the Job's fifty
    [stopped] = run([Job.from_module("results", results)], releases=store, env={}, end=FIRST_PASS_DAY, symbols=some, sleep=clock.sleep, clock=clock, transport=world, workers=1, job_seconds=5000)
    assert stopped.ok, stopped.error
    assert stopped.notes["stocks"] == "50 of 120 done in the time; the rest continue next run"
    mark = len(world.asked)
    rest = go(store, world, clock, FIRST_PASS_DAY, symbols=some)
    assert rest.ok and "stocks" not in rest.notes
    files = [u for u in world.asked[mark:] if source_of(u) == "xbrl"]
    assert files and not [u for u in files if any(f"/{s}_" in u for s in some[:50])]  # the first batch's files are not asked again
    results_filed = [r for d, r in world.old + world.integrated if d <= date.fromisoformat(FIRST_PASS_DAY) and "Governance" not in r.get("type", "")]
    assert sorted(files) == sorted(r["xbrl"] for r in results_filed if r["symbol"] in some[50:])  # exactly the later batches' files
