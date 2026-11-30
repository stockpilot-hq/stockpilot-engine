"""The release-pause workflow (#271): dispatch only, a required reason, and the script refuses a blank one."""
import os
import subprocess
import sys
from pathlib import Path

import yaml

WF = Path(__file__).resolve().parents[3] / ".github/workflows/release-pause.yml"


def _doc():
    return yaml.safe_load(WF.read_text())


def _script():
    run = _doc()["jobs"]["pause"]["steps"][0]["run"]
    return run.split("<<'PY'\n", 1)[1].rsplit("PY", 1)[0]


def test_dispatch_only_with_on_off_and_a_required_reason():
    on = _doc()[True]
    assert set(on) == {"workflow_dispatch"}
    inputs = on["workflow_dispatch"]["inputs"]
    assert inputs["state"]["options"] == ["on", "off"]
    assert inputs["reason"]["required"] is True


def _run(state, reason):
    env = {**os.environ, "STATE": state, "REASON": reason, "ACTOR": "x", "INGEST_HMAC_KEY": "k", "STOCKPILOT_API_URL": "http://127.0.0.1:9"}
    return subprocess.run([sys.executable, "-I", "-c", _script()], env=env, capture_output=True, text=True)


def test_an_empty_or_short_reason_is_refused_before_any_request():
    for reason in ("", "   ", "no"):
        r = _run("off", reason)
        assert r.returncode != 0
        assert "reason" in r.stderr.lower()
        assert "HTTP" not in r.stdout


def test_a_good_reason_reaches_the_request_step():
    r = _run("off", "fixed forward, checks green")
    assert r.returncode != 0  # nothing listens on the port, so the App is never reached
    assert "reason" not in r.stderr.lower()
