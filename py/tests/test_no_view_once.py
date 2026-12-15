"""The verdict of a stock with no view is written once, in the contract (`NO_VIEW`), and the Jobs read it from the generated constant."""
import ast
from pathlib import Path

from stockpilot.contract_generated import NO_VIEW

SRC = Path(__file__).parents[1] / "stockpilot"


def test_the_generated_constant_is_the_contracts_word():
    assert NO_VIEW == "No view yet"


def test_no_other_module_writes_the_word():
    writers = [str(p.relative_to(SRC)) for p in sorted(SRC.rglob("*.py")) if p.name != "contract_generated.py"
               and any(isinstance(n, ast.Constant) and n.value == NO_VIEW for n in ast.walk(ast.parse(p.read_text())))]
    assert writers == []
