"""corporate_actions (#438): every dividend, bonus, split, buy-back, rights issue and demerger NSE lists, whole market, one call a window.
The test adapter answers like NSE's corporates-corporateActions from a recorded-shape fixture (tests/fixtures/nse_actions): the sandbox
cannot reach NSE, so no live recording was made. No network."""
import io
import json
import re
from datetime import datetime
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import corporate_actions
from stockpilot.platform import Job, run
from stockpilot.platform.client import Request, Response
from stockpilot.platform.job import Window
from stockpilot.platform.releases import DirReleases

ROWS = json.loads((Path(__file__).parent.parent / "fixtures" / "nse_actions" / "window.json").read_text())
DAY, NEXT_DAY = "2026-12-07", "2026-12-08"


def _day(text):
    return datetime.strptime(text, "%d-%m-%Y").date()


class NseFixture:
    """Answers a whole-market window: the rows whose ex-date falls inside from_date..to_date. `halt_after` makes later calls a 429."""

    def __init__(self, rows=ROWS, halt_after=None, revise=None):
        self.rows, self.halt_after, self.revise = rows, halt_after, revise or {}
        self.calls: list[str] = []

    def __call__(self, req: Request) -> Response:
        self.calls.append(req.url)
        if self.halt_after is not None and len(self.calls) > self.halt_after:
            return Response(429, b"Too Many Requests")
        m = re.search(r"from_date=(\d\d-\d\d-\d{4})&to_date=(\d\d-\d\d-\d{4})", req.url)
        assert m and "symbol=" not in req.url, req.url
        lo, hi = _day(m[1]), _day(m[2])
        out = []
        for r in self.rows:
            try:
                ex = datetime.strptime(r["exDate"], "%d-%b-%Y").date()
            except ValueError:
                ex = None
            if ex and lo <= ex <= hi or r["exDate"] == "-":
                out.append({**r, **self.revise.get((r["symbol"], r["exDate"]), {})})
        return Response(200, json.dumps(out).encode())


def put_master(store):
    rows = [("INE000A01001", "ALPHA", None), ("INE000B01001", "BETA", None), ("INE000C01001", "GAMMA", None), ("INE000D01001", "DELTA", None),
            ("INE000E01001", "EPSILON", None)]
    t = pa.table({"isin": [r[0] for r in rows], "kind": ["stock"] * len(rows), "nse_symbol": [r[1] for r in rows],
                  "bse_symbol": pa.array([None] * len(rows), pa.string()), "delisted_on": pa.array([None] * len(rows), pa.string()),
                  "name_variants": pa.array([[]] * len(rows), pa.list_(pa.string())), "symbol_spans": pa.array([[]] * len(rows), pa.list_(pa.string()))})
    buf = io.BytesIO()
    pq.write_table(t, buf)
    store.put("model", "master.parquet", buf.getvalue())


@pytest.fixture
def store(tmp_path):
    s = DirReleases(tmp_path / "rel")
    put_master(s)
    return s


def go(store, nse, start=DAY, end=DAY):
    return run([Job.from_module("corporate_actions", corporate_actions)], releases=store, transport=nse, env={}, start=start, end=end,
               sleep=lambda s: None, workers=1)[0]


def history(store):
    return pq.read_table(io.BytesIO(store.get("model", "corporate_actions.parquet"))).to_pylist()


def newest(store):
    return {(r["isin"], r["ex_date"].isoformat(), r["kind"]): r for r in history(store)}


def test_every_action_becomes_a_row_with_its_kind_and_numbers(store):
    rep = go(store, NseFixture(), "1996-01-01", DAY)
    assert rep.ok, rep.error
    by = newest(store)
    assert by[("INE000A01001", "2025-08-12", "dividend")]["amount"] == 11.0
    assert by[("INE000A01001", "2026-03-14", "dividend")]["amount"] == 10.0  # interim and special in one subject add up
    assert by[("INE000A01001", "2007-01-20", "dividend")]["amount"] == 2.5
    bonus = by[("INE000B01001", "2025-08-26", "bonus")]
    assert (bonus["share_factor"], bonus["amount"], bonus["record_date"].isoformat()) == (2.0, None, "2025-08-27")  # 1:1: one new share for each held
    assert by[("INE000C01001", "2026-12-01", "split")]["share_factor"] == 5.0  # Rs 10 to Rs 2: five shares for one
    assert by[("INE000D01001", "2024-01-20", "buyback")]["share_factor"] is None
    assert ("INE000E01001", "2026-04-30", "demerger") in by
    assert all(r["source"] == "nse" and r["known_from"].isoformat() == DAY for r in history(store))


def test_a_row_without_isin_is_placed_through_the_master_and_a_stranger_is_counted_not_guessed(store):
    rep = go(store, NseFixture(), "1996-01-01", DAY)
    by = newest(store)
    assert ("INE000D01001", "2026-03-12", "rights") in by  # the exchange left the ISIN blank; the master knows DELTA
    assert not any(r["symbol"] == "GHOST" for r in history(store))
    assert rep.notes["unplaced"] == 1
    assert not any(r["symbol"] == "GAMMA" and r["ex_date"] is None for r in history(store))  # an action with no ex-date is not a row


def test_the_table_is_append_only_with_known_from(store):
    go(store, NseFixture(), "1996-01-01", DAY)
    first = history(store)
    again = go(store, NseFixture(), NEXT_DAY, NEXT_DAY)
    assert again.ok and history(store) == first  # the same facts seen again append nothing

    moved = {("BETA", "15-Jan-2027"): {"recDate": "18-Jan-2027"}}
    go(store, NseFixture(revise=moved), "2026-12-09", "2026-12-09")
    rows = [r for r in history(store) if r["isin"] == "INE000B01001" and r["ex_date"].isoformat() == "2027-01-15"]
    assert [(r["record_date"].isoformat(), r["known_from"].isoformat()) for r in sorted(rows, key=lambda r: r["known_from"])] == \
        [("2027-01-15", DAY), ("2027-01-18", "2026-12-09")]  # the first version stays; the revision is a new row with a later known_from


def test_a_normal_day_is_one_call_and_it_looks_ahead_for_announced_ex_dates(store):
    nse = NseFixture()
    go(store, nse, DAY, DAY)
    assert len(nse.calls) == 1
    assert "from_date=07-12-2026" in nse.calls[0] and "to_date=07-03-2027" in nse.calls[0]  # ex-dates up to 90 days ahead, seen the day they are announced


def test_the_backfill_is_one_call_a_year_whole_market_never_one_a_stock():
    items = corporate_actions.SOURCES[0].items(Window("1996-01-01", DAY))
    assert len(items) == 31 and all("symbol=" not in i.url for i in items)
    assert items[0].url.endswith("from_date=01-01-1996&to_date=31-12-1996") and items[1].url.endswith("from_date=01-01-1997&to_date=31-12-1997")
    assert items[-1].url.endswith("from_date=01-01-2026&to_date=07-03-2027")
    assert all(i.day <= DAY for i in items)  # a file belongs to a day the run covers


def test_pace_and_halt_follow_the_other_exchange_calls():
    p = corporate_actions.SOURCES[0].policy
    assert p.min_interval >= 1.1 and p.halt == (429,)


def test_a_429_stops_the_backfill_and_keeps_the_years_that_arrived(store):
    nse = NseFixture(halt_after=30)
    rep = go(store, nse, "1996-01-01", DAY)
    assert len(nse.calls) == 31 and any("429" in g.reason for g in rep.gaps)
    assert ("INE000A01001", "2007-01-20", "dividend") in newest(store)  # 2007 arrived before the halt
    assert ("INE000A01001", "2026-03-14", "dividend") not in newest(store)  # the last year was never asked


@pytest.mark.parametrize("subject, cash", [
    ("Annual General Meeting/Dividend - Re 0..30 Per Share", 0.30),  # the exchange's typo: a doubled point
    ("Annual General Meeting/Dividend - Rs 62..50/- Per Share", 62.50),
    ("Annual General Meeting/Dividend Rs. - 2.80/- Per Share", 2.80),  # a dash between the rupee sign and the number
    ("Interim Dividend - Rs 4.50 Per Share", 4.50),
])
def test_a_misspelt_dividend_amount_is_read_not_a_crash(subject, cash):
    assert corporate_actions.read_subject(subject) == ("dividend", cash, None)


@pytest.mark.parametrize("subject, factor", [
    ("Face Value Split (Sub-Division) - From Rs 2/- Per Share To Re 1/- Per Share", 2.0),
    ("Face Value Split From Rs 10 To Re 1", 10.0),  # the new face value is "Re 1", not "Rs"
    ("Fv Split Rs.10 To Rs.2", 5.0),  # no "From"
    ("Agm/Fv Split Rs10 To Rs2", 5.0),
    ("Fv Split Rs.10/- To Rs.2/Rd Revised", 5.0),
    ("Fv Split Rs.10/- To Re.1/", 10.0),
    (" Fv Splt Frm Rs 10 To Rs 2", 5.0),  # the exchange's abbreviations
    (" Interim Div - Rs 6/- Per Share + Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share ", 10.0),  # the split, not the 6, is the ratio
])
def test_a_face_value_split_in_any_of_the_exchanges_wordings_gives_its_share_factor(subject, factor):
    assert corporate_actions.read_subject(subject)[::2] == ("split", factor)


def test_a_bonus_and_split_in_one_subject_multiply():
    assert corporate_actions.read_subject(" Bonus 1:1/Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share") == ("split", None, 20.0)
    assert corporate_actions.read_subject("Annual General Meeting/Bonus 2:1/Face Value Split From Rs.10/- To Re.1/-") == ("split", None, 30.0)


@pytest.mark.parametrize("subject", [" Bonus 1:1/Dividend- Rs 7 Per Share", "Annual General Meeting / Final Dividend - Rs 7/- Per Share / Bonus 1 : 1"])
def test_a_bonus_that_comes_with_a_dividend_is_a_bonus_the_price_moves_by_the_bonus(subject):
    assert corporate_actions.read_subject(subject) == ("bonus", None, 2.0)


def test_a_split_with_no_face_values_stays_a_split_without_a_factor():
    assert corporate_actions.read_subject("Div/Entitlement In Alpha Ltd/Sub-Division Of Equity Shares") == ("split", None, None)


def test_a_bad_subject_never_fails_the_whole_job(store):
    bad = [{"symbol": "ALPHA", "isin": "INE000A01001", "exDate": "20-Jan-2007", "recDate": "21-Jan-2007", "faceVal": "10", "subject": "Dividend Rs. - 2.80/-", "series": "EQ"},
           {"symbol": "ALPHA", "isin": "INE000A01001", "exDate": "21-Jan-2007", "recDate": "21-Jan-2007", "faceVal": "10", "subject": "Dividend Rs. - To Be Announced", "series": "EQ"}]
    rep = go(store, NseFixture(rows=bad), "1996-01-01", DAY)
    assert rep.ok, rep.error
    assert {(r["kind"], r["amount"]) for r in history(store)} == {("dividend", 2.8), ("dividend", None)}
    assert rep.notes["unread"] == 1  # the subject nobody could read is counted, not silently dropped
