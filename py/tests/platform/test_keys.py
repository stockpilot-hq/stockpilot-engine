"""The Jobs make the store keys the Worker reads: the shared vector (contract/src/keys/vector.json) is the TypeScript test's too."""
import json
from pathlib import Path

import pytest

from stockpilot.platform import publish

VECTOR = json.loads((Path(__file__).resolve().parents[3] / "contract" / "src" / "keys" / "vector.json").read_text())["cases"]

MAKE = {
    "screen": publish.screen_key,
    "runPointer": lambda: publish.RUN_POINTER,
    "overlay": publish.overlay_key,
    "analyseOverlay": lambda symbol: publish.overlay_key(publish.analyse_overlay_name(symbol)),
    "stockScreen": publish.stock_screen_name,
    "stockPart": publish.stock_part_key,
}


@pytest.mark.parametrize("case", VECTOR, ids=lambda c: f"{c['key']}{c['args']}")
def test_job_makes_the_key_the_worker_reads(case):
    assert MAKE[case["key"]](*case["args"]) == case["expect"]
