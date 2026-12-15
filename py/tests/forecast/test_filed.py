"""The filings families share one module (`filed`): how long a reading stands, the year-on-year EPS change, and the numbers the EPS families scale it by.
No network, no real data."""
import re
from datetime import date
from pathlib import Path

import numpy as np

from stockpilot.forecast import drift, filed, holdings, quality, surprise, value

FORECAST = Path(filed.__file__).parent


def q(eps, basis="consolidated", on="2024-08-01"):
    return {"eps": eps, "basis": basis, "filed_on": on, "period_end": date(2024, 6, 30)}


def test_a_quarters_eps_change_is_on_the_quarter_a_year_before_and_on_the_same_basis():
    quarters = {100: q(5.0), 88: q(3.0), 97: q(4.0, "standalone"), 85: q(1.0)}
    assert filed.eps_change(quarters, 100) == 2.0
    assert filed.eps_change(quarters, 97) is None  # a year before (85) is on another basis
    assert filed.eps_change(quarters, 88) is None  # no quarter a year before it
    assert filed.eps_change(quarters, 61) is None  # no such quarter


def test_every_family_reads_a_filing_for_the_same_days_and_scales_eps_by_the_same_history():
    assert filed.MAX_AGE == 126
    for family in (drift, holdings, quality, surprise, value):
        assert family.MAX_AGE is filed.MAX_AGE
    for family in (quality, surprise):
        assert (family.HISTORY, family.MIN_CHANGES) == (filed.HISTORY, filed.MIN_CHANGES) == (8, 4)


def test_these_numbers_are_written_once_in_the_module():
    written = {name: [p.name for p in sorted(FORECAST.glob("*.py")) if re.search(rf"^{name}\s*=", p.read_text(), re.M)] for name in ("MAX_AGE", "HISTORY", "MIN_CHANGES")}
    assert written == {"MAX_AGE": ["filed.py"], "HISTORY": ["filed.py"], "MIN_CHANGES": ["filed.py"]}


def test_a_reaction_is_a_reading_named_drift():
    readings = drift.reactions_of({}, ["INE000"], ["2024-01-01", "2024-01-02"], np.ones((2, 1)), np.ones(2))
    assert isinstance(readings, filed.Readings) and list(readings.values) == ["drift"]
