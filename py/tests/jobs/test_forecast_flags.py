"""rank red flags (#455): a flagged stock's rank is capped, never zeroed (docs/research/signals.md). Seams: the flag rules and the cap as
numbers, then the Job's ranking over the recordings with a surveillance list laid on it. Thresholds are judgement, not fitted: no real
20-year history is in CI, so how many stocks they flag on the whole market is unproven. No network."""
from datetime import date

import numpy as np
import pytest

from stockpilot.jobs import forecast
from stockpilot.platform.stock_panel import LIQUIDITY_FLOOR
from stockpilot.forecast import flags
from stockpilot.forecast.framework import ranks_of
from stockpilot.platform.publish import ModelReader

DAY = "2026-12-03"
nan = float("nan")
CALM = dict(liq=5e7, thin_below=2e7, volume_ratio=1.0, delivery_pct=40.0, surveillance=False)


def test_a_calm_liquid_stock_on_no_list_has_no_flag():
    assert flags.flags_of(**CALM) == []


@pytest.mark.parametrize("change, flag", [
    (dict(liq=2e7 - 1), "thin"),
    (dict(surveillance=True), "surveillance"),
    (dict(volume_ratio=10.0), "volume"),
    (dict(delivery_pct=90.0), "delivery"),
])
def test_each_red_flag_has_its_own_edge(change, flag):
    assert flags.flags_of(**{**CALM, **change}) == [flag]


def test_a_number_the_exchange_did_not_give_is_no_flag():
    assert flags.flags_of(**{**CALM, "volume_ratio": None, "delivery_pct": None, "liq": nan, "thin_below": nan}) == []


def test_flags_come_in_a_fixed_order():
    assert flags.flags_of(liq=1.0, thin_below=2.0, volume_ratio=50.0, delivery_pct=99.0, surveillance=True) == ["thin", "surveillance", "volume", "delivery"]


def test_thin_is_the_thinnest_twentieth_of_the_stocks_that_trade_enough():
    liq = np.concatenate([np.linspace(1e7, 4e7, 100), [nan, nan]])  # two stocks with no turnover figure do not count
    cut = flags.thin_below(liq)
    assert (liq < cut).sum() == 5 and np.isnan(flags.thin_below(np.array([nan])))
    assert flags.thin_below(np.linspace(1e8, 1e9, 100)) == 5 * LIQUIDITY_FLOOR  # a market of liquid stocks: the twentieth is still not thin


def days(volumes, delivery=None):
    return [{"volume": v, "delivery_pct": delivery} for v in volumes]


def test_the_volume_ratio_is_the_last_day_against_the_median_of_the_sixty_before_it():
    got = flags.trading_figures(days([100] * 59 + [200] * 1 + [1000]))
    assert got["volume_ratio"] == pytest.approx(10.0)  # the median of the sixty before is 100


def test_a_stock_with_under_twenty_days_has_no_volume_ratio_and_a_missing_delivery_stays_none():
    got = flags.trading_figures(days([100] * 19 + [900]))
    assert got == {"volume_ratio": None, "delivery_pct": None}


def test_the_delivery_is_the_last_days_share():
    assert flags.trading_figures(days([100] * 30, delivery=93.5))["delivery_pct"] == 93.5


def test_a_flagged_stock_never_ranks_above_its_cap_and_the_others_keep_their_order():
    score = np.array([0.99, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3])
    flagged = np.array([True, False, False, False, False, False, False, False])  # the best score is the flagged one
    ranks = ranks_of(flags.cap_scores(score, flagged, cap=4), [f"S{i}" for i in range(8)])
    assert ranks[0] >= 4  # never above place 4
    assert ranks[1:4].tolist() == [1, 2, 3]  # the three clean stocks above the cap keep places 1 to 3
    assert sorted(ranks.tolist()) == list(range(1, 9))  # nobody dropped: capped, not zeroed


def test_a_flagged_stock_already_under_its_cap_keeps_its_rank():
    score = np.array([0.9, 0.8, 0.7, 0.6, 0.5, 0.4])
    flagged = np.array([False, False, False, False, False, True])
    assert ranks_of(flags.cap_scores(score, flagged, cap=4), list("abcdef")).tolist() == [1, 2, 3, 4, 5, 6]


def test_with_fewer_clean_stocks_than_the_cap_every_flagged_stock_ranks_below_them_all():
    score = np.array([0.9, 0.8, 0.7])
    flagged = np.array([True, False, True])
    assert ranks_of(flags.cap_scores(score, flagged, cap=40), list("abc")).tolist() == [2, 1, 3]  # the flagged keep their own order below


def test_flagged_stocks_with_no_score_stay_unscored():
    assert np.isnan(flags.cap_scores(np.array([nan, 0.5]), np.array([True, False]), cap=1)[0])


# -- the Job over the recordings, with a surveillance list laid on them

class WithSurveillance(ModelReader):
    """The recorded store plus a surveillance table: the recordings hold no list."""

    def __init__(self, store, rows):
        super().__init__(store)
        self.listed = rows

    def rows(self, table, columns=None, since=None, as_of=None):
        return self.listed if table == "surveillance" else super().rows(table, columns, since, as_of)


def listed(isins, day=DAY, kind="asm"):
    return [{"date": date.fromisoformat(day), "isin": i, "list": kind, "stage": "LT ASM Stage I"} for i in isins]


def test_a_stock_on_the_surveillance_list_ranks_below_the_cap_though_its_score_is_the_best(real_run, a_fit, monkeypatch):
    store, _ = real_run
    base = forecast.ranking_of(ModelReader(store))
    best, best_isin = base["stocks"][0]["symbol"], base["stocks"][0]["isin"]
    monkeypatch.setattr(flags, "CAP", 5)
    got = forecast.ranking_of(WithSurveillance(store, listed([best_isin])))
    place = {s["symbol"]: s["rank"] for s in got["stocks"]}
    assert place[best] >= 5 and len(got["stocks"]) == len(base["stocks"])  # capped, not dropped
    assert next(s for s in got["stocks"] if s["symbol"] == best)["flags"] == ["surveillance"]
    shadow = lambda r: {s["symbol"]: s["shadow"] for s in r["stocks"]}  # noqa: E731
    assert shadow(got) == shadow(base)  # the shadow rank is the vote without the cap


def test_a_list_older_than_a_week_is_no_flag(real_run, a_fit, monkeypatch):
    store, _ = real_run
    top = forecast.ranking_of(ModelReader(store))["stocks"][0]
    best = top["symbol"]
    monkeypatch.setattr(flags, "CAP", 5)
    got = forecast.ranking_of(WithSurveillance(store, listed([top["isin"]], day="2026-11-20")))
    assert next(s for s in got["stocks"] if s["symbol"] == best)["rank"] == 1


def test_the_newest_list_wins_over_an_older_one(real_run, a_fit, monkeypatch):
    store, _ = real_run
    top = forecast.ranking_of(ModelReader(store))["stocks"][0]
    best = top["symbol"]
    monkeypatch.setattr(flags, "CAP", 5)
    rows = listed([top["isin"]], day="2026-12-01") + listed(["INE000Z00000"], day=DAY)  # the stock left the list since
    got = forecast.ranking_of(WithSurveillance(store, rows))
    assert next(s for s in got["stocks"] if s["symbol"] == best)["rank"] == 1
