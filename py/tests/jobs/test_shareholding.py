"""shareholding (#456): the exchange's quarterly shareholding filings (X2, `corporate-share-holdings-master`) fetched through the source port into
the `shareholding` model table, one row per stock and quarter, and the `promoters` section of every stock that has one. Seam: the platform's `run`
over answers in the shape the source map records for X2. The recordings hold no real answer of this feed, so the shape (field names
`symbol`, `date`, `pr_and_prgrp`, `public_val`, `submissionDate`, `revisedData`) is the source map's description plus the exchange's usual
naming, not a capture: the first real run is the proof. No network."""
import io
import json

import pyarrow.parquet as pq

from stockpilot.jobs import master, shareholding
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response
from stockpilot.platform.job import Window
from stockpilot.platform.publish import ModelReader, publish_table
from stockpilot.platform.releases import DirReleases

DAY = "2026-12-07"
ISIN = {s: f"INE00{n}A01010" for n, s in enumerate(("AAA", "BBB", "CCC"), 1)}
QUARTER_ENDS = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30", "2025-03-31"]


def row(symbol, period, promoter, public=None, filed="2026-10-15", revised=None):
    d = [int(x) for x in period.split("-")]
    month = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][d[1] - 1]
    f = filed.split("-")
    return {"symbol": symbol, "name": f"{symbol} Ltd", "date": f"{d[2]:02d}-{month}-{d[0]}", "pr_and_prgrp": str(promoter),
            "public_val": str(round(100 - promoter, 2) if public is None else public), "employeeTrusts": "0",
            "submissionDate": f"{f[2]}-{['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][int(f[1]) - 1]}-{f[0]}",
            "revisedData": revised, "xbrl": f"https://nsearchives.test/{symbol}_{period}.xml"}


def stocked(tmp_path):
    store = DirReleases(tmp_path / "rel")
    rows = [{**{c: None for c in master.OUTPUT.columns}, "isin": isin, "kind": "stock", "name": s, "nse_symbol": s, "name_variants": [], "symbol_spans": []}
            for s, isin in ISIN.items()]
    publish_table(store, master.OUTPUT, rows, known_from="2026-12-01")
    return store


class X2:
    """The test adapter of the source port: answers every window of the feed with `rows` whose filing day falls inside it."""

    def __init__(self, rows, status=200):
        self.rows, self.status, self.calls = rows, status, []

    def __call__(self, req: Request) -> Response:
        self.calls.append(req.url)
        return Response(self.status, json.dumps({"data": self.rows}).encode())


def go(store, transport):
    return run([Job.from_module("shareholding", shareholding)], releases=store, transport=transport, env={}, start=DAY, end=DAY, sleep=lambda s: None)[0]


def table(store):
    return pq.read_table(io.BytesIO(store.get("model", "shareholding.parquet"))).to_pylist()


def test_each_quarter_a_stock_filed_is_a_row_by_isin_with_the_promoter_share(tmp_path):
    store = stocked(tmp_path)
    rep = go(store, X2([row("AAA", "2026-09-30", 52.5), row("AAA", "2026-06-30", 52.1), row("BBB", "2026-09-30", 0, public=100)]))
    assert rep.ok, rep.error
    got = {(r["isin"], r["period_end"].isoformat()): (r["promoter_pct"], r["public_pct"], r["filed_on"].isoformat()) for r in table(store)}
    assert got == {(ISIN["AAA"], "2026-09-30"): (52.5, 47.5, "2026-10-15"), (ISIN["AAA"], "2026-06-30"): (52.1, 47.9, "2026-10-15"),
                   (ISIN["BBB"], "2026-09-30"): (0.0, 100.0, "2026-10-15")}


def test_a_revised_filing_replaces_the_original_for_its_quarter(tmp_path):
    store = stocked(tmp_path)
    rep = go(store, X2([row("AAA", "2026-09-30", 52.5, filed="2026-10-15"), row("AAA", "2026-09-30", 51.0, filed="2026-11-20", revised="Y")]))
    assert rep.ok, rep.error
    [only] = table(store)
    assert only["promoter_pct"] == 51.0 and only["filed_on"].isoformat() == "2026-11-20"


def test_a_stock_no_master_entry_answers_to_is_dropped_and_counted(tmp_path):
    store = stocked(tmp_path)
    rep = go(store, X2([row("AAA", "2026-09-30", 52.5), row("ZZZ", "2026-09-30", 40)]))
    assert [r["isin"] for r in table(store)] == [ISIN["AAA"]] and rep.notes["unplaced"] == 1


def test_a_row_with_no_usable_figure_is_skipped_not_guessed(tmp_path):
    store = stocked(tmp_path)
    bad = [row("AAA", "2026-09-30", 150), {**row("BBB", "2026-09-30", 40), "pr_and_prgrp": "-"}, {**row("CCC", "2026-09-30", 40), "date": "soon"}, row("AAA", "2026-06-30", 52.1)]
    rep = go(store, X2(bad))
    assert rep.ok, rep.error
    assert [(r["isin"], r["period_end"].isoformat()) for r in table(store)] == [(ISIN["AAA"], "2026-06-30")]


def test_an_answer_with_no_shareholding_row_fails_so_a_changed_shape_is_loud(tmp_path):
    store = stocked(tmp_path)
    assert not go(store, X2([])).ok


def test_the_feed_is_asked_for_the_last_three_years_in_three_windows_and_not_kept_in_the_raw_layer():
    [src] = shareholding.SOURCES
    items = src.items(Window("2026-12-07", "2026-12-07"))
    assert [i.url.split("?")[1] for i in items] == [
        "index=equities&from_date=09-12-2023&to_date=07-12-2024", "index=equities&from_date=08-12-2024&to_date=07-12-2025",
        "index=equities&from_date=08-12-2025&to_date=07-12-2026"]
    assert len(items) == 3 and src.private and src.policy.min_interval >= 1.0


# ---- the stock pane's promoters section ----

def sections(store):
    [promoters] = shareholding.SECTIONS
    return promoters.build(ModelReader(store))


def test_the_promoters_section_has_the_last_eight_quarters_oldest_first_and_the_change_since_the_one_before(tmp_path):
    store = stocked(tmp_path)
    quarters = QUARTER_ENDS[:8]
    rows = [row("AAA", q, 50 + i * 0.5) for i, q in enumerate(quarters)] + [row("AAA", "2024-09-30", 49)]
    assert go(store, X2(rows)).ok
    body = sections(store)["AAA"]
    assert [q["period_end"] for q in body["quarters"]] == quarters
    assert body["quarters"][-1]["promoter_pct"] == 53.5 and body["change_pp"] == 0.5 and body["as_of"] == "2026-09-30"
    assert len(json.dumps(body)) < 700, "one stock's section stays small: every shard holds many stocks"


def test_a_stock_with_one_quarter_has_no_change_and_a_stock_with_none_has_no_section(tmp_path):
    store = stocked(tmp_path)
    assert go(store, X2([row("AAA", "2026-09-30", 52.5)])).ok
    out = sections(store)
    assert out["AAA"]["change_pp"] is None and len(out["AAA"]["quarters"]) == 1 and set(out) == {"AAA"}


def test_the_job_follows_the_master_list_and_nothing_else():
    assert shareholding.READS == ("master",) and shareholding.OUTPUT.table == "shareholding" and shareholding.OUTPUT.revisable


def test_a_quarter_missing_between_the_last_two_leaves_the_change_out(tmp_path):
    store = stocked(tmp_path)
    assert go(store, X2([row("AAA", "2026-03-31", 50), row("AAA", "2026-09-30", 52)])).ok
    assert sections(store)["AAA"]["change_pp"] is None


def test_filings_none_of_which_a_stock_answers_to_fail_the_run(tmp_path):
    store = stocked(tmp_path)
    assert not go(store, X2([row("ZZZ", "2026-09-30", 40)])).ok
