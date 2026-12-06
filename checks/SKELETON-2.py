"""SKELETON-2: a Python row that breaks the JSON Schema fails its test."""
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))

from stockpilot.io import RowInvalid, validate_row  # noqa: E402

GOOD = {"account": "main", "source": "statement", "trade_key": "t1", "source_ref": "r1", "kind": "stock", "symbol": "AAA",
        "isin": None, "side": "buy", "trade_date": "2026-11-27", "quantity": 1.0, "price": 10.0}


@pytest.fixture(scope="module", autouse=True)
def _schemas():
    subprocess.run(["pnpm", "gen"], cwd=ROOT, check=True, capture_output=True)


def test_a_good_trade_row_passes():
    validate_row("document_trades", GOOD)


@pytest.mark.parametrize("bad", [{**GOOD, "trade_date": "27 Nov"}, {**GOOD, "side": "swap"}, {"trade_key": "t1"}, {**GOOD, "quantity": "one"}])
def test_a_row_that_breaks_the_schema_fails(bad):
    with pytest.raises(RowInvalid):
        validate_row("document_trades", bad)
