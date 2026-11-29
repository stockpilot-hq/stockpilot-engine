"""The history Job publishes each stock's last 50 closes as parts (brief D4)."""
import io
import json
import sys
from datetime import date
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from fake_runtime_worker import KEY, FakeRuntimeWorker
from stockpilot.io import Door
from stockpilot.jobs import history
from stockpilot.parts import PART_BYTES
from stockpilot.runtime import run_job

TODAY = date(2026, 11, 27)


def prices(n_stocks=3, n_days=70):
    con = duckdb.connect()
    first = TODAY.toordinal() - n_days + 1
    con.execute(f"""create table prices as
        select (date '{TODAY.isoformat()}' + ((d - {TODAY.toordinal()})::integer))::date as date, 'NSE' as exchange, 'S' || s as symbol, null::varchar as code,
               100.0 + (d - {first}) as close, 99.0 + (d - {first}) as prev_close
        from range({first}, {TODAY.toordinal() + 1}) t(d), range({n_stocks}) u(s)
        where not (s = 1 and (d - {first}) % 10 = 0)""")
    return con


def test_window_is_the_last_50_trading_days_with_nulls_where_a_stock_did_not_trade():
    dates, rows = history.window_rows(prices(), TODAY)
    assert len(dates) == 50 and dates == sorted(dates) and dates[-1] == "2026-11-27"
    by = {r["symbol"]: r for r in rows}
    assert len(by["S0"]["c"]) == 50 and None not in by["S0"]["c"]
    assert None in by["S1"]["c"]
    assert by["S0"]["p"] == 99.0 + 69


def test_fresh_exchange_rows_are_laid_over_the_files():
    con = prices()
    fresh = {("NSE", "S0"): [{"date": date(2026, 11, 28), "close": 555.0, "prev_close": 5.0}]}
    dates, rows = history.window_rows(con, date(2026, 11, 28), fresh)
    assert dates[-1] == "2026-11-28"
    assert next(r for r in rows if r["symbol"] == "S0")["c"][-1] == 555.0


def test_the_job_publishes_history_parts_with_dates_and_each_part_fits():
    w = FakeRuntimeWorker()
    con = prices(n_stocks=3000, n_days=60)

    def handler(ctx):
        history.publish_window(ctx, TODAY, {}, [{"id": "d", "day": "d", "stocks": 3000, "held_back": 0}], con=con)
        return "ok"
    run_job("history", handler, door=Door("https://x.invalid", KEY, w.transport), out=io.StringIO())
    parts = next(v for k, v in w.parts.items() if k[0] == "history")
    names = [n for n in parts if n != "meta"]
    assert parts["meta"]["rows"] == 3000 and len(names) == parts["meta"]["n"]
    assert all(len(json.dumps(parts[n], separators=(",", ":"))) <= PART_BYTES for n in names)
    assert len(parts["s0000"]["dates"]) == 50


def test_unreadable_price_files_do_not_fail_the_job():
    w = FakeRuntimeWorker()

    class Broken:
        def execute(self, *a, **k):
            raise RuntimeError("no files")

    def handler(ctx):
        history.publish_window(ctx, TODAY, {}, [{"id": "d", "day": "d", "stocks": 1, "held_back": 0}], con=Broken())
        return "ok"
    run_job("history", handler, door=Door("https://x.invalid", KEY, w.transport), out=io.StringIO())
    assert not any(k[0] == "history" for k in w.parts) and w.rows["history"]


def test_a_rerun_of_an_earlier_day_ends_at_that_day():
    con = prices()
    dates, rows = history.window_rows(con, date(2026, 11, 20))
    assert dates[-1] == "2026-11-20"
    fresh = {("NSE", "S0"): [{"date": date(2026, 11, 27), "close": 1.0, "prev_close": 1.0}]}
    assert history.window_rows(con, date(2026, 11, 20), fresh)[0][-1] == "2026-11-20"


def test_a_fresh_row_without_prev_close_keeps_the_files_prev_close():
    fresh = {("NSE", "S0"): [{"date": date(2026, 11, 27), "close": 150.0, "prev_close": None}]}
    _, rows = history.window_rows(prices(), TODAY, fresh)
    r = next(r for r in rows if r["symbol"] == "S0")
    assert r["c"][-1] == 150.0 and r["p"] == 99.0 + 69


def test_a_failure_publishing_parts_falls_back_to_the_rows_alone():
    w = FakeRuntimeWorker()
    orig = w.transport

    def flaky(method, url, headers, body):
        if url.endswith("/api/publish/parts"):
            return 500, {}
        return orig(method, url, headers, body)

    def handler(ctx):
        history.publish_window(ctx, TODAY, {}, [{"id": "d", "day": "d", "stocks": 3, "held_back": 0}], con=prices())
        return "ok"
    run_job("history", handler, door=Door("https://x.invalid", KEY, flaky), out=io.StringIO())
    assert w.rows["history"] and not any(k[0] == "history" for k in w.parts)
