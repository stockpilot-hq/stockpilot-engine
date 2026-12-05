"""The one stock key (ADR 0014, 0024): a model table that has stocks in it keys them by ISIN, never by symbol."""
from __future__ import annotations

from .job import Output

SYMBOL_COLUMNS = ("symbol", "nse_symbol", "bse_symbol", "bse_code", "yahoo_ticker")


def stock_key_problem(output: Output) -> str | None:
    """Why this table does not key its stocks by ISIN, or None. A key that names a symbol column must also name `isin`;
    a table that carries a symbol column must carry `isin` too, so a screen can show both."""
    if any(c in SYMBOL_COLUMNS for c in output.key) and "isin" not in output.key:
        return f"{output.table} keys stocks by symbol ({', '.join(output.key)}); key them by isin"
    if "symbol" in output.columns and "isin" not in output.columns:
        return f"{output.table} has a symbol column and no isin column"
    return None
