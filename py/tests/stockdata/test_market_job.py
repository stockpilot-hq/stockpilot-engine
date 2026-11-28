from datetime import date

import pytest

from stockpilot.jobs import market


class Ctx:
    range = type("R", (), {"end": date(2026, 11, 27)})()

    def publish(self, *a, **k):
        raise AssertionError("must not publish")


def test_the_nifty_close_is_kept_with_fewer_than_200_days():
    out = market.row(date(2026, 11, 27), [100.0, 101.0, 102.0], {}, [])
    assert out["nifty_close"] == 102.0 and out["nifty_trend"] is None


def test_a_run_that_reads_no_nifty_fails_instead_of_publishing_a_row_without_an_index():
    with pytest.raises(RuntimeError, match="no Nifty"):
        market.run(Ctx(), nifty=[], series={}, pes=[])
