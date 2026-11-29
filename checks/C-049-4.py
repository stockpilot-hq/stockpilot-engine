"""C-049-1 (data half): the list sections build from the screen dataset, each row with reasons in both languages."""
import json
import re

from stockpilot.jobs.lists import build
from stockpilot.jobs.lists import templates as T

AT = "2026-11-28T10:00:00+05:30"


def screen(n=40):
    rows = []
    for i in range(n):
        rows.append({"symbol": f"S{i:02d}", "exchange": "NSE", "industry": "A", "quality": 0.9 if i < 3 else 0.5, "value": 0.5,
                     "momentum": 0.05 if i >= n - 3 else 0.5, "risk": 0.5, "score": 1 - i / n, "rank": i + 1})
    rows.append({"symbol": "OUT", "exchange": "NSE", "industry": "", "quality": None, "value": None, "momentum": None,
                 "risk": None, "score": None, "rank": None, "excluded": "no industry"})
    return rows


def test_sections_and_reasons():
    calls = [{"symbol": "S05", "exchange": "NSE", "verdict": "Buy", "chance": 0.6}, {"symbol": "S06", "exchange": "NSE", "verdict": "Hold", "chance": 0.45}]
    rows = build(screen(), calls, [{"symbol": "S09", "move_pct": -4.2}], AT)
    by = {}
    for r in rows:
        by.setdefault(r["list"], []).append(r)
    assert [r["symbol"] for r in by["top10"]] == [f"S{i:02d}" for i in range(10)]
    assert [r["symbol"] for r in by["just_missed"]][:2] == ["S10", "S11"] and len(by["just_missed"]) == 10
    assert [r["symbol"] for r in by["has_view"]] == ["S05"]
    assert [r["symbol"] for r in by["falling"]] == ["S37", "S38", "S39"]
    assert by["busy_today"][0]["symbol"] == "S09"
    for r in rows:
        assert r["id"] == f"{r['list']}:{r['symbol']}" and r["updated_at"] == AT
        reasons = json.loads(r["reasons_json"])
        assert reasons and all(re.search("[ঀ-৿]", x["bn"]) for x in reasons)
    assert "quality_top" in {x["key"] for x in json.loads(by["top10"][0]["reasons_json"])}


def test_a_symbol_on_both_exchanges_takes_one_place():
    rows = screen()
    for i, rank in ((1, 3), (38, 39)):     # S01 and S38 again, on the other exchange, ranked lower
        rows.insert(rank, {**rows[i], "exchange": "BSE"})
    for rank, r in enumerate((r for r in rows if r["rank"]), 1):
        r["rank"] = rank
    calls = [{"symbol": "S05", "exchange": e, "verdict": "Buy", "chance": 0.6} for e in ("NSE", "BSE")]
    out = build(rows, calls, [], AT)
    ids = [r["id"] for r in out]
    assert len(ids) == len(set(ids))
    top = [r for r in out if r["list"] == "top10"]
    assert [r["symbol"] for r in top] == [f"S{i:02d}" for i in range(10)]
    assert [r["position"] for r in top] == list(range(1, 11))


def test_has_view_is_short_and_only_ranked_stocks():
    calls = [{"symbol": f"S{i:02d}", "exchange": "NSE", "verdict": "Buy", "chance": 0.6} for i in range(40)]
    calls.append({"symbol": "OUT", "exchange": "NSE", "verdict": "Buy", "chance": 0.9})
    view = [r["symbol"] for r in build(screen(), calls, [], AT) if r["list"] == "has_view"]
    assert view == [f"S{i:02d}" for i in range(20)]


def test_every_template_has_bengali_with_the_same_placeholders():
    for key, t in T.TEMPLATES.items():
        assert re.search("[ঀ-৿]", t["bn"]), key
        assert T.fields(t["en"]) == T.fields(t["bn"]), key
