"""Pick the reader for one uploaded file by what is in it, and say what it gives.

The readers themselves live in `stockpilot.trades`; this is the one place that decides which of them a file goes to.
Trades come out as `Trade`s, outside-India lots as door rows. Kinds that are read but have no table yet (the depository
statement, the Console tax P&L, Fidelity reports) come back with `stored = False`. A file nobody reads raises `Unreadable`
with a short code the page turns into words: password, unknown, empty, broken."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from stockpilot.trades import cas, consolepnl, contract_note, fidelity_docs, fidelity_lots, pdftext, tradebook
from stockpilot.trades.lots import Trade

SYMBOL, ISIN = "NOW", "US81762P1021"  # the one outside-India holding the lots statement is for


class Unreadable(RuntimeError):
    """The file cannot be read; the message is one of the page's reason codes."""


@dataclass
class Document:
    kind: str
    trades: list[Trade] = field(default_factory=list)
    lots: list[dict] = field(default_factory=list)  # rows for the fidelity_lots dataset
    stored: bool = True  # False: read and recognised, but nothing of it goes to a table yet


def read(data: bytes, pan: str, as_of: date | None = None) -> Document:
    """`as_of` is the statement day given to a lots statement (it prints none): the day of the upload."""
    if data[:4] == b"%PDF":
        return _pdf(data, pan, as_of or date.today())
    if data[:2] == b"PK":
        return _xlsx(data)
    return _csv(data)


def _csv(data: bytes) -> Document:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise Unreadable("unknown") from e
    if "trade_type" not in (text.splitlines() or [""])[0]:
        raise Unreadable("unknown")
    try:
        trades = tradebook.parse(text)
    except (KeyError, ValueError) as e:
        raise Unreadable("broken") from e
    if not trades:
        raise Unreadable("empty")
    return Document("tradebook", trades=trades)


def _xlsx(data: bytes) -> Document:
    try:
        consolepnl.parse(data)
    except ValueError as e:
        raise Unreadable("unknown") from e
    except Exception as e:  # noqa: BLE001 - a damaged workbook is one reason, not a crash
        raise Unreadable("broken") from e
    return Document("console_pnl", stored=False)


def _pdf(data: bytes, pan: str, as_of: date) -> Document:
    try:
        text = pdftext.text(data, pan)
    except ValueError as e:
        raise Unreadable("password") from e
    except Exception as e:  # noqa: BLE001
        raise Unreadable("broken") from e
    if text.lstrip().startswith("CSV Export"):
        return _lots(data, as_of)
    if "HOLDING STATEMENT AS ON" in text:
        if not cas.parse_text(text).closing:
            raise Unreadable("empty")
        return Document("cas", stored=False)
    trades = contract_note.parse_text(text)
    if trades:
        return Document("contract_note", trades=trades)
    try:
        fidelity_docs.parse_text(text)
        return Document("fidelity_report", stored=False)
    except ValueError:
        raise Unreadable("unknown") from None


def _lots(data: bytes, as_of: date) -> Document:
    lots = fidelity_lots.parse_pdf(data)
    if not lots:
        raise Unreadable("empty")
    if any(abs(l.quantity * l.cost_per_share_inr - l.cost_basis_inr) > 5 for l in lots):
        raise Unreadable("broken")
    day = as_of.isoformat()
    return Document("fidelity_lots", lots=[{
        "as_of": day, "symbol": SYMBOL, "isin": ISIN, "acquired_on": l.acquired_on.isoformat(), "quantity": l.quantity,
        "cost_basis_inr": l.cost_basis_inr, "cost_per_share_inr": l.cost_per_share_inr, "value_inr": l.value_inr,
        "gain_inr": l.gain_inr, "sale_available": l.sale_available.isoformat() if l.sale_available else None,
        "grant_date": l.grant_date.isoformat() if l.grant_date else None, "term": l.term} for l in lots])
