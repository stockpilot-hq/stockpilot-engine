"""The one stock matcher. A stock is named by its ISIN and, where a row was saved without one, by its symbol. Two names are the same
stock when both have an ISIN and the ISINs are equal, or when either has none and the symbols are equal (any case). An ISIN match
beats a symbol match. The client's twin is `stockIndex` (contract/src/stocks/stockref.ts); holdings and the Jobs match through here."""
from __future__ import annotations

from typing import Generic, TypeVar

T = TypeVar("T")


class StockIndex(Generic[T]):
    def __init__(self) -> None:
        self._by_isin: dict[str, T] = {}
        self._by_symbol: dict[str, list[tuple[str | None, T]]] = {}

    def add(self, isin: str | None, symbol: str, value: T) -> None:
        """Register `value` under a name; call again to give a stock an ISIN it learned later."""
        if isin and isin not in self._by_isin:
            self._by_isin[isin] = value
        self._by_symbol.setdefault(symbol.upper(), []).append((isin, value))

    def find(self, isin: str | None, symbol: str) -> T | None:
        if isin and isin in self._by_isin:
            return self._by_isin[isin]
        for have, value in self._by_symbol.get(symbol.upper(), ()):
            if not have or not isin:
                return value
        return None
