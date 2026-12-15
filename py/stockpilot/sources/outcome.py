"""What a source adapter answers besides rows (ADR 0030): the source has nothing for the ask (`Absent`), would not answer (`Refused`),
or answered in a shape the adapter does not know (`Changed`). A Job meets these three instead of HTTP."""
from __future__ import annotations

import zipfile
from collections.abc import Callable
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
    """A Job's read met `Refused` or `Changed`: the run fails and names the source's own words. `label` is the Job's name for the read
    (`NSE archives bhavcopy`); `changed` is what differs when the source answered in a shape the adapter does not know, else None."""

    def __init__(self, message: str, label: str = "", changed: str | None = None):
        super().__init__(message)
        self.label, self.changed = label, changed


def rows_or_fail(source: str, got):
    """The rows of an adapter's answer; `Refused` and `Changed` fail the run, naming the source, and `Absent` fails it too (a caller that
    treats a gap as normal checks for `Absent` first)."""
    if isinstance(got, Changed):
        raise SourceFailed(f"{source} changed: {got.what}", source, got.what)
    if isinstance(got, (Refused, Absent)):
        raise SourceFailed(f"{source}: {type(got).__name__.lower()}: {got.reason}", source)
    return got


def html_page(res) -> str | None:
    """The reason a 200 answer is an HTML page where a file belongs (a holiday stub, an error page), else None. Every adapter's policy uses it."""
    return "HTML page instead of a file" if res.body[:5].lower() in (b"<!doc", b"<html") else None


def number(text, cast=float):
    """A cell as a number, None when it is empty or a dash."""
    text = (text or "").strip()
    return None if text in ("", "-") else cast(text)


def guarded(what: str, read: Callable[[], object]):
    """Run a parse; a column that is gone, a value that is not a number or a file that is not a zip is `Changed`, naming the file kind."""
    try:
        return read()
    except KeyError as e:
        return Changed(f"{what}: no column {e.args[0]!r}")
    except (ValueError, TypeError, IndexError) as e:
        return Changed(f"{what}: unreadable value ({e})")
    except zipfile.BadZipFile:
        return Changed(f"{what}: not a zip file")
    except UnicodeDecodeError as e:
        return Changed(f"{what}: not text ({e})")
