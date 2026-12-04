"""rank: the method framework (ADR 0016) with the momentum Family, ranking the stocks the exchange traded at least 1 crore of on the
newest day. Seams: the framework's rules as tables of numbers, and the Job through the platform's `run` on the real recordings
(30 stocks, 394 trading days to 3 Dec 2026). No network."""
import io
import json
import re

import numpy as np
import pyarrow.parquet as pq
import pytest

from stockpilot.jobs import rank
from stockpilot.jobs.rank import framework
from stockpilot.jobs.stock_call import method
from stockpilot.platform import Job
from stockpilot.platform.publish import ModelReader, publish_screen_payloads, publish_stock_sections

DAY = "2026-12-03"
nan = float("nan")


# -- the framework: rank-normalised within sector, equal votes, a liquidity gate

def test_a_score_is_a_percentile_inside_its_own_sector():
    x = np.arange(10.0)
    sector = ["A"] * 5 + ["B"] * 5
    assert framework.rank_in_sector(x, sector, min_size=5).tolist() == [0, 0.25, 0.5, 0.75, 1] * 2


def test_a_sector_too_small_to_rank_inside_is_ranked_against_every_stock():
    x = np.arange(8.0)
    sector = ["A"] * 6 + ["B"] * 2
    got = framework.rank_in_sector(x, sector, min_size=5)
    assert got[:6].tolist() == [0, 0.2, 0.4, 0.6, 0.8, 1.0]
    assert got[6:].tolist() == pytest.approx([6 / 7, 1.0])  # the whole universe's percentile
    assert framework.rank_in_sector(x, [""] * 8, min_size=5).tolist() == pytest.approx([i / 7 for i in range(8)])


def test_a_stock_with_no_number_has_no_percentile_and_does_not_count_in_its_sector():
    x = np.array([1.0, nan, 3.0, 2.0, 5.0, 4.0])
    got = framework.rank_in_sector(x, ["A"] * 6, min_size=5)
    assert np.isnan(got[1]) and got[[0, 3, 2, 5, 4]].tolist() == [0, 0.25, 0.5, 0.75, 1.0]


def test_methods_in_a_family_weigh_the_same_and_families_vote_equally():
    a = framework.Family("a", (framework.Method("one", lambda i: i["x"]), framework.Method("two", lambda i: -i["x"])))
    b = framework.Family("b", (framework.Method("three", lambda i: i["y"]),))
    inputs = {"x": np.array([1.0, 2.0, 3.0]), "y": np.array([30.0, 10.0, 20.0])}
    sector = [""] * 3
    assert framework.family_score(a, inputs, sector, min_size=1).tolist() == [0.5, 0.5, 0.5]  # opposite methods cancel
    assert framework.vote([framework.family_score(f, inputs, sector, min_size=1) for f in (a, b)]).tolist() == [0.75, 0.25, 0.5]


def test_a_stock_one_method_cannot_score_is_not_scored_by_the_family():
    f = framework.Family("f", (framework.Method("one", lambda i: i["x"]), framework.Method("two", lambda i: i["y"])))
    got = framework.family_score(f, {"x": np.array([1.0, 2.0, 3.0]), "y": np.array([1.0, nan, 3.0])}, [""] * 3, min_size=1)
    assert np.isnan(got[1]) and got[0] < got[2]


def test_ranks_run_from_one_best_first_and_a_tie_goes_to_the_earlier_symbol():
    score = np.array([0.2, 0.9, 0.9, nan, 0.5])
    assert framework.ranks_of(score, ["A", "B", "C", "D", "E"]).tolist() == [4, 1, 2, 0, 3]  # 0: not ranked
    assert framework.ranks_of(score, ["A", "C", "B", "D", "E"]).tolist() == [4, 2, 1, 0, 3]


def test_a_stock_under_the_liquidity_floor_or_without_history_is_not_ranked():
    n = 7
    inputs = {"mom12": np.arange(n, dtype=float), "mom6": np.arange(n, dtype=float), "near": np.arange(n, dtype=float),
              "liq": np.array([2e7, 2e7, 9_999_999.0, 1e7, 2e7, nan, 2e7]), "jump": np.full(n, 0.05)}
    inputs["mom12"][4] = nan
    scored = rank.score_stocks(inputs, [""] * n, rank.FAMILIES)
    assert np.isnan(scored[[2, 4, 5]]).all() and np.isfinite(scored[[0, 1, 3, 6]]).all()  # exactly one crore passes


def test_a_stock_with_a_one_day_fall_of_over_35_percent_in_its_year_is_not_ranked_it_is_an_uncorrected_split():
    n = 4
    inputs = {k: np.arange(n, dtype=float) for k in ("mom12", "mom6", "near")} | {"liq": np.full(n, 2e7), "jump": np.array([0.05, -np.log(0.65) - 0.001, -np.log(0.65) + 0.001, 0.6])}
    assert np.isfinite(rank.score_stocks(inputs, [""] * n, rank.FAMILIES)).tolist() == [True, True, False, False]


# -- the Job on the real recordings

def prices(store):
    return pq.read_table(io.BytesIO(store.get("model", "prices_raw.parquet"))).to_pylist()


@pytest.fixture(scope="module")
def built(real_run):
    store, reports = real_run
    assert reports["rank"].ok, reports["rank"].error
    body = rank.PAYLOADS[0].build([], ModelReader(store))
    return store, body, rank.STOCK_SECTIONS[0].build(ModelReader(store))


def adjusted(store, symbol):
    """The recorded closes with the exchange's own ex-date corrections taken out, oldest first."""
    mine = sorted((r for r in prices(store) if r["symbol"] == symbol and r["series"] == "EQ"), key=lambda r: r["date"])
    out = [mine[0]["close"]]
    for r in mine[1:]:
        out.append(out[-1] * r["close"] / r["prev_close"])
    return out


def rows_of(body):
    t = body["table"]
    return [dict(zip(t, v)) for v in zip(*t.values())]


def test_the_rank_is_the_same_on_every_run_over_the_recordings(built):
    store, body, _ = built
    assert rank.PAYLOADS[0].build([], ModelReader(store)) == body
    assert body["as_of"] == DAY and body["universe"] == 30 and 20 <= body["ranked"] <= 30


def test_the_recorded_day_s_ranking_is_pinned_and_a_stock_with_an_uncorrected_split_is_left_out(built):
    _, body, _ = built
    symbols = body["table"]["symbol"]
    assert symbols[:3] == ["INDHOTEL", "HAL", "COFORGE"] and symbols[-1] == "TRENT" and body["ranked"] == 29
    assert "KOTAKBANK" not in symbols  # its 14 Jan 2026 split is in the exchange's file with an uncorrected previous close


def test_the_table_lists_every_ranked_stock_best_first_with_its_figures(built):
    store, body, per_stock = built
    rows = rows_of(body)
    assert len(rows) == body["ranked"] == len(per_stock) and len({r["symbol"] for r in rows}) == len(rows)
    assert [per_stock[r["symbol"]]["rank"] for r in rows] == list(range(1, len(rows) + 1))
    assert rows[0]["close"] > 0 and all(r["name"] and -1 <= r["sector"] < len(body["sectors"]) for r in rows)
    day = {r["symbol"]: r for r in prices(store) if r["series"] == "EQ" and r["date"].isoformat() == DAY}
    for r in rows:
        assert r["close"] == day[r["symbol"]]["close"]
        assert r["day"] == pytest.approx((r["close"] / day[r["symbol"]]["prev_close"] - 1) * 100, abs=0.01)


def test_momentum_figures_are_the_six_and_twelve_month_rise_skipping_the_last_month_and_the_gap_to_the_year_high(built):
    store, body, _ = built
    by = {r["symbol"]: r for r in rows_of(body)}
    for sym in ("RELIANCE", "TCS"):
        c = adjusted(store, sym)
        assert by[sym]["m12"] == pytest.approx((c[-22] / c[-253] - 1) * 100, abs=0.051)
        assert by[sym]["m6"] == pytest.approx((c[-22] / c[-127] - 1) * 100, abs=0.051)
        assert by[sym]["gap"] == pytest.approx((1 - c[-1] / max(c[-252:])) * 100, abs=0.051)


def test_the_best_stock_is_the_one_the_three_momentum_methods_agree_on(built):
    store, body, per_stock = built
    top = rows_of(body)[0]["symbol"]
    by = {r["symbol"]: r for r in rows_of(body)}
    pct = lambda key: {s: (np.argsort(np.argsort([by[x][key] for x in by])) / (len(by) - 1))[i] for i, s in enumerate(by)}  # noqa: E731
    m12, m6, gap = pct("m12"), pct("m6"), {s: v for s, v in zip(by, 1 - np.argsort(np.argsort([by[x]["gap"] for x in by])) / (len(by) - 1))}
    mean = {s: (m12[s] + m6[s] + gap[s]) / 3 for s in by}
    # whole-universe percentiles: the recordings' sectors are too small to rank inside, so this is the framework's fallback
    assert max(mean, key=mean.get) == top
    assert per_stock[top]["score"] == pytest.approx(mean[top], abs=0.001)


def test_the_ideas_list_is_the_top_of_the_table_with_one_plain_sentence_each(built):
    _, body, _ = built
    top = body["top"]
    assert 1 <= len(top) <= rank.TOP and [t["symbol"] for t in top] == body["table"]["symbol"][: len(top)]
    for t in top:
        why = t["why"]
        assert re.search("[ঀ-৿]", why["bn"]) and why["en"].endswith(".") and why["en"].count(".") == 1
        assert set(re.findall(r"\d+(?:\.\d+)?", why["bn"])) <= set(re.findall(r"\d+(?:\.\d+)?", why["en"])), why


def test_the_payload_envelope_and_a_part_for_every_ranked_stock_reach_the_sink(real_run, built):
    store, _, per_stock = built

    class Sink:
        def __init__(self):
            self.sent, self.parts = [], {}

        def publish(self, key, envelope):
            self.sent.append((key, envelope))

        def publish_stock(self, as_of, parts):
            self.as_of, self.parts = as_of, parts

    sink = Sink()
    job = Job.from_module("rank", rank)
    assert publish_screen_payloads(store, job, [], sink, lambda: "2026-12-04T07:40:00+05:30") in (0, 1)
    assert publish_stock_sections(store, job, sink) == len(per_stock) == len(sink.parts) and sink.as_of == DAY
    env = sink.parts[f"{next(iter(per_stock)).lower()}.rank"]
    assert (env["key"], env["section"], env["as_of"]) == ("stock", "rank", DAY) and len(env["hash"]) == 64
    payload = json.loads(store.get("model", "payload_ideas.json"))
    assert payload["sections"]["ranking"]["body"]["ranked"] == len(per_stock)


def test_a_full_market_still_fits_one_part_under_200_kb(built):
    _, body, _ = built
    dump = lambda x: len(json.dumps(x, ensure_ascii=False, separators=(",", ":")))  # noqa: E731
    assert dump(body["table"]) / body["ranked"] * 2000 + dump(body["top"]) < 200_000  # 2,000 ranked stocks: about every stock above the floor


def test_the_job_names_what_it_reads_and_runs_after_it(real_run):
    assert rank.AFTER == ("prices_nse", "master") and rank.SOURCES == []
    assert [p.key for p in rank.PAYLOADS] == ["ideas"] and [s.section for s in rank.STOCK_SECTIONS] == ["rank"]
    assert method.rank01(np.array([3.0, 1.0, 2.0])).tolist() == [1.0, 0.0, 0.5]  # the percentile the framework builds on
