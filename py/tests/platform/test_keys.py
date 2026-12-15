"""The Jobs make the store keys the Worker reads: the shared vector (contract/src/keys/vector.json) is the TypeScript test's too."""
import json
from pathlib import Path

import pytest

from stockpilot.platform import screens as publish

VECTOR = json.loads((Path(__file__).resolve().parents[3] / "contract" / "src" / "keys" / "vector.json").read_text())["cases"]

MAKE = {
    "screen": publish.screen_key,
    "runPointer": lambda: publish.RUN_POINTER,
    "overlay": publish.overlay_key,
    "analyseOverlay": lambda symbol: publish.overlay_key(publish.analyse_overlay_name(symbol)),
    "callsOverlay": lambda: publish.overlay_key(publish.CALLS_OVERLAY),
    "newsMonthOverlay": lambda month: publish.overlay_key(publish.news_month_overlay_name(month)),
    "newsDaysOverlay": lambda: publish.overlay_key(publish.NEWS_DAYS_OVERLAY),
    "newsLatestOverlay": lambda: publish.overlay_key(publish.NEWS_LATEST_OVERLAY),
    "stockScreen": publish.stock_screen_name,
}


@pytest.mark.parametrize("case", VECTOR, ids=lambda c: f"{c['key']}{c['args']}")
def test_job_makes_the_key_the_worker_reads(case):
    assert MAKE[case["key"]](*case["args"]) == case["expect"]
