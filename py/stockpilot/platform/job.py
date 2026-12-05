"""The Job declaration (ADR 0018): a Job states only what it reads, how rows are made, and what it outputs.
Everything else (fetching, caching, resuming, fan-out, publishing, reporting) is the platform's."""
from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date


@dataclass(frozen=True)
class Policy:
    """How politely and how stubbornly one source is called."""

    min_interval: float = 0.0  # seconds between requests to the source (NSE JSON: 1.1)
    retries: int = 3  # tries per request on one runner
    backoff: float = 0.5  # first wait; doubles each retry
    breaker: int = 5  # consecutive failures that open the circuit for this runner
    headers: Mapping[str, str] = field(default_factory=dict)
    reject: Callable[[object], str | None] | None = None  # a Response -> reason, for a 200 that is an error page


@dataclass(frozen=True)
class Item:
    """One file to fetch, and the day it belongs to (its raw release year and its watermark)."""

    url: str
    day: str  # YYYY-MM-DD


@dataclass(frozen=True)
class Window:
    start: str
    end: str

    def days(self) -> list[str]:
        a, b = date.fromisoformat(self.start), date.fromisoformat(self.end)
        return [(a.fromordinal(n)).isoformat() for n in range(a.toordinal(), b.toordinal() + 1)]


@dataclass(frozen=True)
class Source:
    """`urls` is a list of urls, or a function of the Window yielding urls or Items. `follows` names an earlier source of the Job:
    its raw files are handed to `urls` as a second argument, for files only an index can name (the index, then the files it lists)."""

    name: str
    urls: Iterable[str] | Callable[..., Iterable[str | Item]]
    policy: Policy = Policy()
    private: bool = False  # owner data: fetched, used and dropped; never kept in the raw layer (a public release)
    follows: str | None = None

    def items(self, window: Window, upstream: list | None = None) -> list[Item]:
        got = self.urls(window, upstream or []) if self.follows else self.urls(window) if callable(self.urls) else self.urls
        return [i if isinstance(i, Item) else Item(i, window.end) for i in got]


@dataclass(frozen=True)
class Output:
    """The model table: its name, key columns, column types, and invariants (rows, raw -> problem text or None)."""

    table: str
    key: tuple[str, ...]
    columns: Mapping[str, str]  # name -> "string" | "int64" | "float64" | "date"
    invariants: tuple[Callable[[list[dict], Mapping[str, list]], str | None], ...] = ()
    # Owner data goes back through the signed door instead of a release: `door(rows)` sends them and returns how many
    # changed the database (a row already there with the same values counts none). An empty `key` skips the duplicate check.
    door: Callable[[list[dict]], int] | None = None
    cumulative: bool = True  # False: each run's rows replace the whole table (a report, not a history)


@dataclass(frozen=True)
class Extra:
    """What a Job adds beside its main table: more model tables, payload files (published by content hash) and report notes."""

    tables: tuple[tuple[Output, list[dict]], ...] = ()
    payloads: Mapping[str, bytes] = field(default_factory=dict)
    notes: Mapping[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class Payload:
    """One section of one screen payload (ADR 0019) that a Job feeds. `build(table_rows, model)` returns the section's JSON
    body from the Job's whole model table; `model` reads the other model tables (a Job that feeds a payload runs `after` them)."""

    key: str  # the payload: "market"
    section: str  # the part of the payload this Job owns: "indices"
    build: Callable[[list[dict], object], dict]


@dataclass(frozen=True)
class StockSection:
    """One section of every stock's payload (ADR 0019), a Part per stock. `build(model)` returns {symbol: body}; each body
    carries its own `as_of`. A Job that feeds stock sections runs `after` the model tables it reads."""

    section: str  # "chart"
    build: Callable[[object], dict[str, dict]]


@dataclass(frozen=True)
class Job:
    name: str
    sources: Mapping[str, Source]
    transform: Callable[[Mapping[str, list]], list[dict]]  # {source: [Raw]} -> rows
    output: Output
    after: tuple[str, ...] = ()  # Jobs that must run first
    payloads: tuple[Payload, ...] = ()  # the screen payload sections this Job feeds (ADR 0019)
    stock_sections: tuple[StockSection, ...] = ()  # the per-stock payload sections this Job feeds
    reads: tuple[str, ...] = ()  # model tables handed to `transform` and `also` as a second argument ({table: rows}; [] before the first run)
    also: Callable[..., Extra] | None = None  # (rows, raw, tables) -> Extra

    @classmethod
    def from_module(cls, name: str, module) -> Job:
        """A Job module declares only SOURCES, transform and OUTPUT (and optionally AFTER, PAYLOADS, READS and `also`)."""
        sources = {s.name: s for s in module.SOURCES}
        return cls(name, sources, module.transform, module.OUTPUT, tuple(getattr(module, "AFTER", ())), tuple(getattr(module, "PAYLOADS", ())),
                   tuple(getattr(module, "STOCK_SECTIONS", ())), tuple(getattr(module, "READS", ())), getattr(module, "also", None))
