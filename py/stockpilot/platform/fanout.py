"""Fan-out: a thread pool inside a runner, and a matrix across runners (each leg takes every n-th item)."""
from __future__ import annotations

from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor


def parse_leg(text: str) -> tuple[int, int]:
    """'2/4' -> (2, 4): the third of four legs."""
    i, n = text.split("/")
    return int(i), int(n)


def leg_items[T](items: Sequence[T], leg: int, legs: int) -> list[T]:
    return list(items[leg::legs])


def fan_out[T, R](fn: Callable[[T], R], items: Sequence[T], workers: int) -> list[R]:
    """Results in the order of `items`."""
    if workers <= 1 or len(items) <= 1:
        return [fn(i) for i in items]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(fn, items))
