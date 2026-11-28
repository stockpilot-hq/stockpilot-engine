from datetime import date

from stockpilot.jobs import fundholdings as job


def got(fund_id, as_of, rows):
    return {"matched": [{"fund_id": fund_id, "name": "F", "amc": "H", "as_of": as_of, "rows": rows}],
            "unmatched": [], "failed": []}


def r(isin, pct):
    return {"isin": isin, "name": isin, "pct_nav": pct}


def test_latest_month_wins_and_holdings_are_isin_name_pct_triples():
    houses = {"A": got("f1", date(2026, 9, 30), [r("INE-A", 5.0)]),
              "B": got("f1", date(2026, 10, 31), [r("INE-B", 7.5), r("GILT-1", None)])}
    rows = job.rows_from(houses)
    assert len(rows) == 1 and rows[0]["as_of"] == "2026-10-31"
    assert rows[0]["holdings_json"] == '[["INE-B","INE-B",7.5],["GILT-1","GILT-1",null]]'


def test_a_fund_without_holdings_is_left_out():
    assert job.rows_from({"A": got("f1", None, [])}) == []


def test_a_house_that_cannot_be_fetched_is_recorded_and_the_run_goes_on(monkeypatch):
    lines = []
    monkeypatch.setattr(job.fund_universe, "parse_navall", lambda b: [])
    monkeypatch.setattr(job.fund_universe, "group_funds", lambda s: [])
    monkeypatch.setattr(job.fh, "resolve_urls", lambda f, e: (_ for _ in ()).throw(OSError("403")))
    assert job.collect(lambda u: b"x", {}, progress=lines.append) == []
    assert len(lines) == len(job.fh.HOUSES) and all("cannot be fetched" in l for l in lines)


def test_one_file_that_times_out_leaves_out_only_that_file():
    from stockpilot.sources import fund_holdings as fh

    def fetch(url):
        raise TimeoutError("slow house")

    out = fh.load_house(fetch, ["u1", "u2"], [])
    assert out == {"matched": [], "unmatched": [], "failed": ["u1", "u2"]}


def test_houses_after_the_deadline_are_left_out(monkeypatch):
    lines = []
    monkeypatch.setattr(job.fund_universe, "parse_navall", lambda b: [])
    monkeypatch.setattr(job.fund_universe, "group_funds", lambda s: [])
    monkeypatch.setattr(job.fh, "resolve_urls", lambda f, e: ([], []))
    import itertools

    ticks = itertools.count(0, 100)
    job.collect(lambda u: b"x", {}, progress=lines.append, deadline_s=150, clock=lambda: next(ticks))
    assert any("time ran out" in l for l in lines) and len(lines) == len(job.fh.HOUSES)


def test_too_few_funds_fail_the_run_before_publishing_and_name_the_houses(monkeypatch):
    import pytest

    published = []

    class Ctx:
        class progress:  # noqa: N801
            line = staticmethod(lambda *_: None)

        class range:  # noqa: N801
            end = date(2026, 11, 28)

        publish = staticmethod(lambda *a, **k: published.append(a))

    monkeypatch.setattr(job.fund_universe, "parse_navall", lambda b: [])
    monkeypatch.setattr(job.fund_universe, "group_funds", lambda s: [])
    monkeypatch.setattr(job.fh, "resolve_urls", lambda f, e: (_ for _ in ()).throw(OSError("403 blocked")))
    with pytest.raises(RuntimeError, match=r"only 0 funds.*SBI Mutual Fund.*403 blocked"):
        job.run(Ctx, fetch=lambda u: b"x")
    assert published == []
