"""Every model table keys stocks by ISIN (ADR 0014, 0024). The check reads each Job module's declared Outputs."""
import importlib
import pkgutil

from stockpilot import jobs
from stockpilot.platform.job import Output
from stockpilot.platform.stock_key import stock_key_problem


def declared_outputs():
    for info in pkgutil.iter_modules(jobs.__path__):
        mod = importlib.import_module(f"stockpilot.jobs.{info.name}")
        yield from (v for v in vars(mod).values() if isinstance(v, Output))


def test_a_table_keyed_by_symbol_fails():
    out = Output(table="px", key=("date", "symbol"), columns={"date": "date", "symbol": "string", "isin": "string"})
    assert "keys stocks by symbol" in stock_key_problem(out)


def test_a_table_with_a_symbol_and_no_isin_fails():
    out = Output(table="px", key=("date",), columns={"date": "date", "symbol": "string"})
    assert stock_key_problem(out)


def test_a_table_keyed_by_isin_that_carries_the_symbol_passes():
    out = Output(table="px", key=("date", "isin"), columns={"date": "date", "isin": "string", "symbol": "string"})
    assert stock_key_problem(out) is None


def test_every_model_table_of_every_job_keys_stocks_by_isin():
    outputs = list(declared_outputs())
    assert len(outputs) >= 10
    assert [p for o in outputs if (p := stock_key_problem(o))] == []
