"""What a source adapter answers besides rows (ADR 0030): the source has nothing for the ask (`Absent`), would not answer (`Refused`),
or answered in a shape the adapter does not know (`Changed`). A Job meets these three instead of HTTP."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Absent:
    """The source has nothing for this ask, and that is normal: a holiday, a weekend, a day before the file existed, today before the evening."""

    reason: str


@dataclass(frozen=True)
class Refused:
    """The source would not answer after every retry (an HTTP error, an HTML page where a file belongs, a slow-down). Another run may get it."""

    reason: str


@dataclass(frozen=True)
class Changed:
    """The source answered, but not in the shape the adapter knows (a column renamed, a file that is no longer a zip). `what` says what differs."""

    what: str


class SourceFailed(Exception):
    """A Job's read met `Refused` or `Changed`: the run fails and names the source's own words."""


def rows_or_fail(source: str, got):
    """The rows of an adapter's answer; `Refused` and `Changed` fail the run, naming the source, and `Absent` fails it too (a caller that
    treats a gap as normal checks for `Absent` first)."""
    if isinstance(got, Changed):
        raise SourceFailed(f"{source} changed: {got.what}")
    if isinstance(got, (Refused, Absent)):
        raise SourceFailed(f"{source}: {type(got).__name__.lower()}: {got.reason}")
    return got
