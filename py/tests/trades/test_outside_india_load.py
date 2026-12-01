"""#305: the one-time loader of outside-India holdings. Reads a file, refuses one inside the repo, sends it signed. Made-up figures."""
import json
from pathlib import Path

import pytest

from stockpilot.io import Door
from stockpilot.trades import outside_india_load as load

LOT = {"as_of": "2026-06-30", "symbol": "TSTCO", "isin": "TEST000000001", "acquired_on": "2024-03-15", "quantity": 4.0,
       "cost_basis_inr": 20000.0, "cost_per_share_inr": 5000.0, "value_inr": 28000.0, "gain_inr": 8000.0,
       "sale_available": None, "grant_date": None, "term": "long"}
HOLDING = {"as_of": "2026-06-30", "symbol": "TSTCO", "isin": "TEST000000001", "quantity": 4.0, "cost_basis_inr": 20000.0,
           "value_inr": 28000.0, "price_usd": 84.0}
NOT_THE_REPO = Path("/nonexistent-repo")


def door():
    calls = []

    def transport(method, url, headers, body):
        calls.append((method, url, headers, json.loads(body)))
        payload = calls[-1][3]
        return 200, {"ok": True, "holdings": len(payload["holdings"]), "lots": len(payload["lots"]), "lots_written": len(payload["lots"])}

    return Door("https://x.example", "k", transport=transport), calls


def write(tmp_path: Path, data) -> Path:
    p = tmp_path / "outside.json"
    p.write_text(json.dumps(data))
    return p


def test_sends_the_file_signed_and_reports_the_counts(tmp_path):
    d, calls = door()
    done = load.run(write(tmp_path, {"holdings": [HOLDING], "lots": [LOT]}), d, repo=NOT_THE_REPO)
    assert done == {"ok": True, "holdings": 1, "lots": 1, "lots_written": 1}
    method, url, headers, body = calls[0]
    assert (method, url) == ("POST", "https://x.example/api/holdings/outside-india")
    assert headers["x-signature"] and body == {"holdings": [HOLDING], "lots": [LOT]}


def test_refuses_a_path_inside_the_repo_and_sends_nothing(tmp_path):
    d, calls = door()
    repo = tmp_path / "repo"
    repo.mkdir()
    inside = repo / "outside.json"
    inside.write_text(json.dumps({"holdings": [HOLDING], "lots": []}))
    with pytest.raises(load.InsideRepo):
        load.run(inside, d, repo=repo)
    link = tmp_path / "link.json"  # a link from outside into the repo is still inside
    link.symlink_to(inside)
    with pytest.raises(load.InsideRepo):
        load.run(link, d, repo=repo)
    assert calls == []


def test_a_row_that_breaks_the_contract_stops_before_anything_is_sent(tmp_path):
    d, calls = door()
    bad = {"holdings": [], "lots": [{**LOT, "acquired_on": "15 March"}]}
    with pytest.raises(Exception):  # noqa: B017 - the contract's own error type is the io layer's business
        load.run(write(tmp_path, bad), d, repo=NOT_THE_REPO)
    assert calls == []
