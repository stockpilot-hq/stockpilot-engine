"""The document reader: a file's bytes in, its kind and what it gives out. Fixtures are the invented ones under fixtures/trades."""
from datetime import date
from pathlib import Path

import pytest
from fidelity_pdf import ROWS, make
from helpers import ID
from pdfs import make_pdf

from stockpilot.jobs.documents.read import Unreadable, read

FIX = Path(__file__).parents[1] / "fixtures" / "trades"
PAN = "ABCDE1234F"


def lines(name: str) -> list[str]:
    return FIX.joinpath(name).read_text().splitlines()


def test_a_tradebook_csv_gives_its_trades():
    doc = read(FIX.joinpath("tradebook.csv").read_bytes(), PAN)
    assert doc.kind == "tradebook"
    assert [(t.side, t.quantity, t.trade_key) for t in doc.trades][:2] == [("buy", 10.0, "T1"), ("buy", 5.0, "T2")]


def test_a_contract_note_pdf_gives_its_trades_under_the_pan_password():
    doc = read(make_pdf(lines("contract_note_2026.txt"), password=PAN), PAN)
    assert doc.kind == "contract_note"
    assert [(t.isin, t.side, t.quantity, t.trade_date) for t in doc.trades] == [(ID["TRADE_DOC"], "buy", 300.0, date(2026, 8, 12))]


def test_a_wrong_password_says_so():
    with pytest.raises(Unreadable, match="password"):
        read(make_pdf(lines("contract_note_2026.txt"), password=PAN), "WRONGPAN00X")


def test_a_fidelity_lots_statement_gives_lots_with_the_day_asked():
    doc = read(make(ROWS), PAN, as_of=date(2026, 11, 30))
    assert doc.kind == "fidelity_lots"
    assert [(r["as_of"], r["acquired_on"], r["quantity"], r["term"]) for r in doc.lots] == [
        ("2026-11-30", "2024-08-17", 10.0, "long"), ("2026-11-30", "2025-11-17", 5.5, "short")]
    assert doc.trades == []


def test_a_cas_statement_is_recognised_and_stores_no_trades():
    doc = read(make_pdf(lines("cas_holdings.txt"), password=PAN), PAN)
    assert doc.kind == "cas" and doc.trades == [] and doc.stored is False


def test_something_unknown_says_unknown():
    with pytest.raises(Unreadable, match="unknown"):
        read(make_pdf(["a letter from the bank"]), PAN)
    with pytest.raises(Unreadable, match="unknown"):
        read(b"hello,world\n1,2\n", PAN)


def test_a_tradebook_with_no_rows_says_empty():
    head = FIX.joinpath("tradebook.csv").read_text().splitlines()[0]
    with pytest.raises(Unreadable, match="empty"):
        read((head + "\n").encode(), PAN)
