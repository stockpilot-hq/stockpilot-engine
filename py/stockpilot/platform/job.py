"""The Job declaration (ADR 0018): a Job states only what it reads, how rows are made, and what it outputs.
Everything else (fetching, caching, resuming, fan-out, publishing, reporting) is the platform's."""
from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from datetime import date

from stockpilot.io import JobClient
from stockpilot.io.schemas import has_section_schema
from stockpilot.platform.registry import coverage_of, kind_of


@dataclass(frozen=True)
class Policy:
    """How politely and how stubbornly one source is called."""

    min_interval: float = 0.0  # seconds between requests to the source (NSE JSON: 1.1)
    retries: int = 3  # tries per request on one runner
    backoff: float = 0.5  # first wait; doubles each retry
    breaker: int = 5  # consecutive failures that open the circuit for this runner
    headers: Mapping[str, str] = field(default_factory=dict)
    reject: Callable[[object], str | None] | None = None  # a Response -> reason, for a 200 that is an error page
    absent: Callable[[object], str | None] | None = None  # a Response -> reason, for a 200 that means "no file for this day" (BSE's stub on a holiday): a gap, not a refusal
    final: tuple[int, ...] = ()  # statuses that are the source's answer, not a failure (GitHub's 422 for a duplicate): asked once, never retried, never counted by the breaker
    halt: tuple[int, ...] = ()  # statuses that mean "slow down" (a 429): the first one opens the circuit at once, so a sweep stops and keeps what arrived
    system: str = ""  # the outside source this policy calls (`nse_archives`, `yahoo`): its health row; empty: the Job's own name for the source


@dataclass(frozen=True)
class Session:
    """What a signed-in source wants on every request: headers (a cookie) and query parameters (a crumb)."""

    headers: Mapping[str, str] = field(default_factory=dict)
    params: Mapping[str, str] = field(default_factory=dict)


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
    """`urls` is a list of urls, or a function of the Window yielding urls or Items. Two other ways to name files:
    `symbol_urls(symbol, window)` is asked for every stock on the master list (or the run's own symbol list), `batch_urls(symbols, window)` once
    with all of them (a source that answers many stocks in one call, such as Yahoo's quotes), and
    `follow(fetched, window)` names files found inside the answers of the sources listed before it (`fetched` is {source: [Raw]})."""

    name: str
    urls: Iterable[str] | Callable[[Window], Iterable[str | Item]] = ()
    policy: Policy = Policy()
    private: bool = False  # owner data: fetched, used and dropped; never kept in the raw layer (a public release)
    first_day: str | None = None  # the earliest day the source has files for: a run with no `from` and no watermark starts at the earliest of its Job's sources
    fills_today: bool = False  # the file for the run's last day holds only what came so far (NSE's announcements): the watermark stops the day before, so the next run asks for that day again
    history_days: int | None = None  # a table kept by year with no year file as old as this many days before the run's end is filled back to that day, whatever the watermark says (the files are in the raw store)
    last_day: str | None = None  # the latest day it has files for (an index NSE stopped): a run whose window starts after it asks nothing of it
    symbol_urls: Callable[[str, Window], Iterable[str | Item]] | None = None
    batch_urls: Callable[[list[str], Window], Iterable[str | Item]] | None = None
    follow: Callable[[Mapping[str, list], Window], Iterable[Item]] | None = None
    # A source that needs a session (a cookie and a crumb) before it answers: `signin(get)` makes one with `get(url, headers=None)` (paced, one
    # request) and returns a Session. The client signs in once, rides the Session on every request and signs in again after a 401. The raw layer
    # keeps the Item's url without the Session, so a stored file's name never holds a crumb.
    signin: Callable[[Callable[..., object]], Session] | None = None
    # A whole-market source (its answers hold every stock, asked by date range) in a Job that takes its stocks in batches (`symbol_batch`): asked on
    # the run's first batch only, its answers then ride along to every later batch instead of being fetched again. #536
    held: bool = False
    # `follow(fetched, window, symbols)` also gets the stocks of this batch (or the run), so a source that follows links out of whole-market answers
    # fetches only the files of the stocks asked for. #536
    scoped: bool = False

    @property
    def per_stock(self) -> bool:
        """Whether the run hands this source the list of stocks (the master list's, or the run's own)."""
        return bool(self.symbol_urls or self.batch_urls)

    def items(self, window: Window, symbols: Iterable[str] = (), fetched: Mapping[str, list] | None = None) -> list[Item]:
        if self.last_day and window.start > self.last_day:
            return []
        if self.follow:
            got = self.follow(fetched or {}, window, list(symbols)) if self.scoped else self.follow(fetched or {}, window)
        elif self.symbol_urls:
            got = [i for s in symbols for i in self.symbol_urls(s, window)]
        elif self.batch_urls:
            got = self.batch_urls(list(symbols), window)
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
    revisable: bool = False  # append-only with `known_from` (ADR 0012, 0024): `key` is the row's identity, a revision appends a row, a reader may ask "as of" a day
    by_year: bool = False  # a long table: one parquet file per year of its `date` column (ADR 0024); a run rewrites only the years it adds rows to
    by_date: bool = False  # a record kept per day: one parquet file per date of its `date` column (ADR 0024), append-only: a row whose key is already in the day's file is never replaced
    unmade: Callable[[dict], bool] | None = None  # by_date only: a row this says is not yet a record (a call that says "No view yet" made none); a later row for its key that is not one replaces it


class Rows(list):
    """A transform's rows with what it says about them: `info` goes to the Job's `also` and to the report, so a Job keeps no state of its own between the two."""

    def __init__(self, rows=(), info: object = None):
        super().__init__(rows)
        self.info = info


@dataclass(frozen=True)
class Extra:
    """What a Job adds beside its main table: more model tables, report notes, and the outside systems that answered in a shape the adapter
    does not know (system -> what differs) without failing the Job: source health shows them as changed."""

    tables: tuple[tuple[Output, list[dict]], ...] = ()
    notes: Mapping[str, object] = field(default_factory=dict)
    changed: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Section:
    """One section of a screen payload (ADR 0019) that a Job feeds, whose shape is the contract's `PAYLOAD_SECTIONS["<key>.<section>"]`
    (ADR 0026 C1): a Job that declares a section with no schema fails to load, and publish checks every body against it.
    A screen section (`key` the payload, "market"; `section` the part this Job owns, "indices") builds with `build(table_rows, model)`,
    the JSON body from the Job's whole model table (`model` reads the other model tables; a Job that feeds a section runs `after` them).
    A stock section (`stock=True`, key "stock") is one section of every stock's payload, a Part per stock: `build(model)` returns
    {symbol: body}, each body carrying its own `as_of`."""

    key: str
    section: str
    build: Callable[..., dict]
    stock: bool = False
    # A stock section whose bodies are calls (ADR 0024): `record(bodies, model)` makes the day's rows of the calls table, which
    # publish appends to the history whether or not a sink is set.
    record: Callable[[dict[str, dict], object], list[dict]] | None = None

    def __post_init__(self):
        if self.stock != (self.key == "stock"):
            raise ValueError(f"section {self.key}.{self.section}: a stock section has key 'stock' and the stock flag, and only it")
        if self.record and not self.stock:
            raise ValueError(f"section {self.key}.{self.section}: only a stock section records calls")
        if not has_section_schema(self.key, self.section):
            raise ValueError(f"section {self.key}.{self.section} has no schema in the contract (PAYLOAD_SECTIONS): add one and run `pnpm gen`")


def _no_rows(raw) -> list[dict]:
    return []


@dataclass(frozen=True)
class JobContext:
    """What an on-demand Job's `run(ctx)` gets: who it is, what it was asked about, the day, the signed Worker client, and `commit()`, the one
    way to write. A write made inside `with ctx.commit():` is refused once the run's time box has failed the Job."""

    name: str
    subject: str
    day: str
    client: JobClient | None  # None when the run has no door (a dry or local run)
    commit: Callable[[], AbstractContextManager]


@dataclass(frozen=True)
class Job:
    name: str
    sources: Mapping[str, Source]
    transform: Callable[[Mapping[str, list]], list[dict]]  # {source: [Raw]} -> rows
    output: Output
    after: tuple[str, ...] = ()  # Jobs that must run first
    sections: tuple[Section, ...] = ()  # the payload sections this Job feeds (ADR 0019)
    reads: tuple[str, ...] = ()  # model tables handed to `transform` and `also` as a second argument ({table: rows}; [] before the first run)
    also: Callable[..., Extra] | None = None  # (rows, raw, tables) -> Extra
    arrow_reads: Mapping[str, tuple[str, ...]] = field(default_factory=dict)  # a long model table handed over as an Arrow table of only these columns (never as Python rows), beside `reads`
    overlays: Callable[..., Mapping[str, dict]] | None = None  # (model) -> {overlay name: body}: bundles served beside the screens, each written only when it changed (ADR 0023)
    arrow_days: Mapping[str, int] = field(default_factory=dict)  # an `arrow_reads` table of only its last N days before the run's end (a per-date or per-year table has a `date` column)
    act: Callable[[JobContext], str | None] | None = None  # an on-demand Job (Analyse, Documents, Feeds): no sources, no table; `run(ctx)` does the work and returns its one-line result
    threshold: float | None = None  # the share of its asks a run must get answered (Absent counts as answered) to be ok; below it the Job is partial (amber). From the registry (`coverage`)
    stock_coverage: Callable[[list[dict], Mapping[str, list]], float | None] | None = None  # the share of the market's stocks the rows cover (prices, quotes), judged beside the requests answered; None: nothing to judge
    symbol_batch: int | None = None  # a Job too long for its time box takes this many stocks at a time: each batch is fetched, transformed and published before the next, a cursor in the run state names the last stock done, and a run out of time stops between batches and the next one continues

    @property
    def screen_sections(self) -> tuple[Section, ...]:
        return tuple(s for s in self.sections if not s.stock)

    @property
    def stock_sections(self) -> tuple[Section, ...]:
        return tuple(s for s in self.sections if s.stock)

    @classmethod
    def from_module(cls, name: str, module, kind: str | None = None) -> Job:
        """A Job module declares only SOURCES, transform and OUTPUT (and optionally AFTER, SECTIONS, READS and `also`). A derived view
        (`kind="derived"`, which the registry says when none is given) declares none of the three: it has no source and writes no table, only its sections.
        An on-demand Job declares only `run(ctx)` (a subject, or one that only calls out); it is the same kind of Job to the runner, which hands it a `JobContext`."""
        if not hasattr(module, "SOURCES") and hasattr(module, "run") and (kind or kind_of(name)) != "derived":
            return cls(name, {}, _no_rows, Output(table=name, key=(), columns={"date": "date"}), act=module.run)
        if (kind or kind_of(name)) == "derived":
            sources, transform, output = {}, _no_rows, Output(table=name, key=(), columns={"date": "date"})
        else:
            sources, transform, output = {s.name: s for s in module.SOURCES}, module.transform, module.OUTPUT
        return cls(name, sources, transform, output, tuple(getattr(module, "AFTER", ())), tuple(getattr(module, "SECTIONS", ())), tuple(getattr(module, "READS", ())), getattr(module, "also", None), dict(getattr(module, "ARROW_READS", {})), getattr(module, "OVERLAYS", None), dict(getattr(module, "ARROW_DAYS", {})), threshold=coverage_of(name), stock_coverage=getattr(module, "STOCK_COVERAGE", None), symbol_batch=getattr(module, "SYMBOL_BATCH", None))
