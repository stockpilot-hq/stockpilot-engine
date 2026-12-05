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
    part: str = ""  # splits one year's raw files over several releases (`raw-<source>-<year>-<part>`) where a year holds more than RAW_LIMIT


@dataclass(frozen=True)
class Window:
    start: str
    end: str

    def days(self) -> list[str]:
        a, b = date.fromisoformat(self.start), date.fromisoformat(self.end)
        return [(a.fromordinal(n)).isoformat() for n in range(a.toordinal(), b.toordinal() + 1)]


@dataclass(frozen=True)
class Source:
    """`urls` is a list of urls, or a function of the Window yielding urls or Items. Two other ways to name files:
    `symbol_urls(symbol, window)` is asked for every stock on the master list (or the run's own symbol list), and
    `follow(fetched, window)` names files found inside the answers of the sources listed before it (`fetched` is {source: [Raw]})."""

    name: str
    urls: Iterable[str] | Callable[[Window], Iterable[str | Item]] = ()
    policy: Policy = Policy()
    private: bool = False  # owner data: fetched, used and dropped; never kept in the raw layer (a public release)
    first_day: str | None = None  # the earliest day the source has files for: a run with no `from` and no watermark starts at the earliest of its Job's sources
    last_day: str | None = None  # the latest day it has files for (an index NSE stopped): a run whose window starts after it asks nothing of it
    symbol_urls: Callable[[str, Window], Iterable[str | Item]] | None = None
    follow: Callable[[Mapping[str, list], Window], Iterable[Item]] | None = None

    def items(self, window: Window, symbols: Iterable[str] = (), fetched: Mapping[str, list] | None = None) -> list[Item]:
        if self.last_day and window.start > self.last_day:
            return []
        if self.follow:
            got = self.follow(fetched or {}, window)
        elif self.symbol_urls:
            got = [i for s in symbols for i in self.symbol_urls(s, window)]
        else:
            got = self.urls(window) if callable(self.urls) else self.urls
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
    by_year: bool = False  # a long table: one parquet file per year of its `date` column (ADR 0024); a run rewrites only the years it adds rows to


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
